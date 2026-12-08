import { test, expect } from './fixtures/auth';

/*
 * 8 Dec 2026, the user: "Reject and Rework separate popups; in that popup a
 * dropdown to select which component, in case 2 components run that time;
 * the reason list at the bottom shows the component name too".
 */
const machines = [{ id: 81, machine_serial_no: 'VMC - 19 - F' }];
const shifts = [{ id: 5, shift_name: 'Morning', shift_code: 'A', start_time: '08:00', end_time: '16:00' }];
const ok = (data: any) => ({ status: 'success', success: true, data });
const components = [
  { id: 31, name: 'Gear housing', part_number: '45-221', operation_number: '20', ran: true },
  { id: 32, name: 'Shaft', part_number: 'SH-7', operation_number: '10', ran: true },
  { id: 40, name: 'Cover', part_number: 'CV-2', operation_number: null, ran: false }
];

async function open(page: any, opts: { components?: any[]; lines?: any[] } = {}) {
  let lines: any[] = opts.lines ?? [
    { kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: 31, component_name: 'Gear housing' },
    { kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null, component_name: null }
  ];
  const saves: any[] = [];
  const names = new Map((opts.components ?? components).map((c: any) => [c.id, c.name]));
  const total = (kind: string) => lines.filter(l => l.kind === kind).reduce((n, l) => n + l.qty, 0);
  await page.route('**/api/**', (r: any) => r.fulfill({ json: ok([]) }));
  await page.route('**/api/master/machines*', (r: any) => r.fulfill({ json: ok(machines) }));
  await page.route('**/api/master/shifts*', (r: any) => r.fulfill({ json: ok(shifts) }));
  await page.route('**/api/quality*', (r: any) => r.fulfill({ json: ok({
    machine: { machine_serial_no: machines[0].machine_serial_no },
    production: { produced: 20, reject: total('REJECT'), rework: total('REWORK'),
                  accepted: 20 - total('REJECT') - total('REWORK'), quality_percent: 80 },
    quality_lines: lines, reason_suggestions: { rejection: [], rework: [] },
    components: opts.components ?? components, oee: {}, hourly: []
  }) }));
  await page.route('**/api/quality/entry', async (r: any) => {
    const body = r.request().postDataJSON();
    saves.push(body);
    // the API names each line's component as it saves it
    lines = body.lines.map((l: any) => ({ ...l, component_name: names.get(l.component_id) ?? null }));
    await r.fulfill({ json: { success: true } });
  });
  await page.goto('/quality');
  await expect(page.getByTestId('quality-reasons').locator('tbody tr')).toHaveCount(lines.length);
  return saves;
}

test('two components ran: each rejected line says which, and the reasons list names it', async ({ authedPage: page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const saves = await open(page);

  // the reasons list: the component of each line, its part number and operation under it
  const table = page.getByTestId('quality-reasons');
  await expect(table.getByRole('columnheader')).toHaveText(['Type', 'Component', 'Quantity', 'Reason']);
  const first = table.locator('tbody tr').first();
  await expect(first).toContainText('Gear housing');
  await expect(first).toContainText('Part 45-221 · Op 20');
  await expect(table.locator('tbody tr').nth(1)).toContainText('Not specified');

  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rejected parts' });
  await expect(d.getByTestId('qe-ran')).toHaveText(/2 components ran in this shift: choose which one each line's parts are from\./);
  const comp = (n: number) => d.getByLabel(`Component, line ${n}`, { exact: true });
  // the components that ran first, then the machine's others
  await expect(comp(1).locator('optgroup')).toHaveCount(2);
  await expect(comp(1).locator('optgroup').first()).toHaveAttribute('label', 'Ran in this shift');
  await expect(comp(1).locator('optgroup').first().locator('option'))
    .toHaveText(['Gear housing · 45-221 · Op 20', 'Shaft · SH-7 · Op 10']);
  await expect(comp(1).locator('optgroup').nth(1)).toHaveAttribute('label', 'Other components of this machine');
  await expect(comp(1).locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20');
  // the Rework is not in this dialog
  await expect(d.getByLabel(/^Rework/)).toHaveCount(0);

  // a new line starts on the component of the line above; this one was the shaft
  await d.getByRole('button', { name: 'Add a reject reason' }).click();
  await expect(comp(2).locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20');
  await comp(2).selectOption({ label: 'Shaft · SH-7 · Op 10' });
  await d.getByLabel('Rejected parts, line 2', { exact: true }).fill('1');
  await d.getByLabel('Rejection reason, line 2', { exact: true }).fill('Not fit');

  // two ran: a line with no component is stopped, and the dropdown is where to fix it
  await d.getByRole('button', { name: 'Add a reject reason' }).click();
  await comp(3).selectOption({ label: 'Choose a component' });
  await d.getByLabel('Rejected parts, line 3', { exact: true }).fill('1');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Choose which component these parts are from.')).toBeVisible();
  await expect(comp(3)).toBeFocused();
  await expect(comp(3)).toHaveAttribute('aria-invalid', 'true');
  expect(saves).toEqual([]);
  await d.screenshot({ path: info.outputPath('reject-dialog.png') });

  await comp(3).selectOption({ label: 'Cover · CV-2' });
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REJECT', reject_qty: 4, rework_qty: 1, lines: [
    { kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: 31 },
    { kind: 'REJECT', qty: 1, reason: 'Not fit', component_id: 32 },
    { kind: 'REJECT', qty: 1, reason: null, component_id: 40 },
    // the rework goes as it was saved
    { kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null }
  ] });
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(table.locator('tbody tr').nth(1)).toContainText('Shaft');
  await expect(table.locator('tbody tr').nth(1)).toContainText('Part SH-7 · Op 10');
  await expect(table.locator('tbody tr').nth(2)).toContainText('Cover');
  await page.getByRole('heading', { name: 'Rejection / Rework Reasons' }).scrollIntoViewIfNeeded();
  await table.screenshot({ path: info.outputPath('reasons-list.png') });
});

test('one component ran: a line is for it unless changed, and "Not specified" is allowed', async ({ authedPage: page }) => {
  const saves = await open(page, { components: [components[0], components[2]], lines: [] });
  await page.getByRole('button', { name: 'Edit rework quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rework parts' });
  await expect(d.getByTestId('qe-ran')).toHaveCount(0);
  const comp = d.getByLabel('Component, line 1', { exact: true });
  await expect(comp.locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20');
  await expect(comp.locator('option').first()).toHaveText('Not specified');
  await d.getByLabel('Rework parts, line 1', { exact: true }).fill('2');
  await d.getByLabel('Rework reason, line 1', { exact: true }).fill('Burr');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REWORK', lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr', component_id: 31 }] });
});

test('a machine with no components keeps the dialog and the list as they were', async ({ authedPage: page }) => {
  await open(page, { components: [], lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: null, component_name: null }] });
  await expect(page.getByTestId('quality-reasons').getByRole('columnheader')).toHaveText(['Type', 'Quantity', 'Reason']);
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rejected parts' });
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toHaveValue('2');
  await expect(d.getByLabel(/^Component/)).toHaveCount(0);
});

test('on a phone the component takes its own row, and nothing scrolls sideways', async ({ authedPage: page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rejected parts' });
  const comp = await d.getByLabel('Component, line 1', { exact: true }).boundingBox();
  const qty = await d.getByLabel('Rejected parts, line 1', { exact: true }).boundingBox();
  const reason = await d.getByLabel('Rejection reason, line 1', { exact: true }).boundingBox();
  // the dropdown above, the parts and the reason side by side under it
  expect(comp!.y + comp!.height).toBeLessThanOrEqual(qty!.y + 1);
  expect(Math.abs(qty!.y - reason!.y)).toBeLessThan(2);
  expect(comp!.width).toBeGreaterThan(qty!.width + reason!.width);
  const body = d.locator('.ui-dialog-body');
  expect(await body.evaluate((el: HTMLElement) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await d.screenshot({ path: info.outputPath('reject-dialog-phone.png') });
});
