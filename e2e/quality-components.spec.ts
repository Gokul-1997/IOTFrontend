import { test, expect } from './fixtures/auth';

/*
 * 8 Dec 2026, the user: "Reject and Rework separate popups; in that popup a
 * dropdown to select which component, in case 2 components run that time;
 * the reason list at the bottom shows the component name too".
 *
 * 10 Dec 2026, the user: "for one component, only as many rejected and rework
 * parts as it made — equal or below — each with its reason; and any other
 * strong validation that is missing".
 */
const machines = [{ id: 81, machine_serial_no: 'VMC - 19 - F' }];
const shifts = [{ id: 5, shift_name: 'Morning', shift_code: 'A', start_time: '08:00', end_time: '16:00' }];
const ok = (data: any) => ({ status: 'success', success: true, data });
// the shift made 20: the gear housing's job 12, the shaft's 6, and 2 before any job was started
const components = [
  { id: 31, name: 'Gear housing', part_number: '45-221', operation_number: '20', ran: true, made: 12 },
  { id: 32, name: 'Shaft', part_number: 'SH-7', operation_number: '10', ran: true, made: 6 },
  { id: 40, name: 'Cover', part_number: 'CV-2', operation_number: null, ran: false, made: null }
];
const shiftMade = { started: true, live: false, total: 20, without_job: 2 };

async function open(page: any, opts: { components?: any[]; lines?: any[]; made?: any; entry?: (body: any) => any } = {}) {
  let lines: any[] = opts.lines ?? [
    { kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: 31, component_name: 'Gear housing' },
    { kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null, component_name: null }
  ];
  let version = 1;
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
    components: opts.components ?? components, made: opts.made ?? shiftMade,
    versions: { REJECT: `${version}`.padStart(16, 'a'), REWORK: 'bbbbbbbbbbbbbbbb' }, oee: {}, hourly: []
  }) }));
  await page.route('**/api/quality/entry', async (r: any) => {
    const body = r.request().postDataJSON();
    saves.push(body);
    const answer = opts.entry?.(body);
    if (answer) {
      // someone else's lines, saved meanwhile
      if (answer.lines) { lines = answer.lines; version += 1; }
      return r.fulfill({ status: answer.status, json: answer.json });
    }
    // the API names each line's component as it saves it
    lines = body.lines.map((l: any) => ({ ...l, component_name: names.get(l.component_id) ?? null }));
    version += 1;
    await r.fulfill({ json: { success: true } });
  });
  await page.goto('/quality');
  await expect(page.getByTestId('quality-reasons').locator('tbody tr')).toHaveCount(lines.length || 1);
  return saves;
}

const rejected = (page: any) => page.getByRole('dialog', { name: 'Rejected parts' });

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
  const d = rejected(page);
  await expect(d.getByTestId('qe-ran')).toHaveText(/2 components ran in this shift: choose which one each line's parts are from\./);
  const comp = (n: number) => d.getByLabel(`Component, line ${n}`, { exact: true });
  // the components that ran first, with what each made, then the machine's others
  await expect(comp(1).locator('optgroup')).toHaveCount(2);
  await expect(comp(1).locator('optgroup').first()).toHaveAttribute('label', 'Ran in this shift');
  await expect(comp(1).locator('optgroup').first().locator('option'))
    .toHaveText(['Gear housing · 45-221 · Op 20 — 12 made', 'Shaft · SH-7 · Op 10 — 6 made']);
  await expect(comp(1).locator('optgroup').nth(1)).toHaveAttribute('label', 'No job in this shift — 2 parts made with no job');
  await expect(comp(1).locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20 — 12 made');
  // the Rework is not in this dialog
  await expect(d.getByLabel(/^Rework/)).toHaveCount(0);

  // what each made, and how many of them the lines take (the rework saved without a component counts in the shift alone)
  const made = d.getByTestId('qe-made');
  await expect(made.locator('caption')).toHaveText('Parts made in this shift');
  await expect(made.locator('tbody tr')).toHaveText([/Gear housing · 45-221 · Op 20\s*12\s*2\s*10/, /Shaft · SH-7 · Op 10\s*6\s*0\s*6/,
                                                     /Made with no job started\s*2\s*0\s*2/]);

  // a new line starts on the component of the line above; this one is for the shaft
  await d.getByRole('button', { name: 'Add a reject reason' }).click();
  await expect(comp(2).locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20 — 12 made');
  await comp(2).selectOption({ label: 'Shaft · SH-7 · Op 10 — 6 made' });
  await d.getByLabel('Rejected parts, line 2', { exact: true }).fill('1');
  await d.getByLabel('Rejection reason, line 2', { exact: true }).fill('Not fit');
  await expect(made.locator('tbody tr').nth(1)).toHaveText(/Shaft · SH-7 · Op 10\s*6\s*1\s*5/);

  // two ran: a line with no component is stopped, and the dropdown is where to fix it
  await d.getByRole('button', { name: 'Add a reject reason' }).click();
  await comp(3).selectOption({ label: 'Choose a component' });
  await d.getByLabel('Rejected parts, line 3', { exact: true }).fill('1');
  await d.getByLabel('Rejection reason, line 3', { exact: true }).fill('Scratch');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Choose which component these parts are from.')).toBeVisible();
  await expect(comp(3)).toBeFocused();
  await expect(comp(3)).toHaveAttribute('aria-invalid', 'true');
  expect(saves).toEqual([]);
  await d.screenshot({ path: info.outputPath('reject-dialog.png') });

  await comp(3).selectOption({ label: 'Cover · CV-2' });
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REJECT', reject_qty: 4, rework_qty: 1, version: 'aaaaaaaaaaaaaaa1', lines: [
    { kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: 31 },
    { kind: 'REJECT', qty: 1, reason: 'Not fit', component_id: 32 },
    { kind: 'REJECT', qty: 1, reason: 'Scratch', component_id: 40 },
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

test('a component takes no more rejected and rework parts than it made — as many is fine', async ({ authedPage: page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const saves = await open(page, { lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr', component_id: 32, component_name: 'Shaft' }] });
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  await d.getByLabel('Component, line 1', { exact: true }).selectOption({ label: 'Shaft · SH-7 · Op 10 — 6 made' });
  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('5');
  await d.getByLabel('Rejection reason, line 1', { exact: true }).fill('Hole oversize');
  // with the 2 rework saved for it: 7 of the 6 it made, red as it is typed
  const shaft = d.getByTestId('qe-made').locator('tbody tr').nth(1);
  await expect(shaft).toHaveText(/Shaft · SH-7 · Op 10\s*6\s*7\s*1 too many/);
  await expect(shaft).toHaveClass(/is-over/);
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Shaft: 7 rejected and rework parts, but only 6 were made in this shift.')).toBeVisible();
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toBeFocused();
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  expect(saves).toEqual([]);
  await d.screenshot({ path: info.outputPath('over-made.png') });

  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('4');
  await expect(shaft).toHaveText(/Shaft · SH-7 · Op 10\s*6\s*6\s*0/);
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0].lines[0]).toEqual({ kind: 'REJECT', qty: 4, reason: 'Hole oversize', component_id: 32 });
});

test('every line needs its reason, in words, and no line twice', async ({ authedPage: page }, info) => {
  const saves = await open(page, { lines: [] });
  await page.getByRole('button', { name: 'Edit rework quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rework parts' });
  const field = (label: string) => d.getByLabel(label, { exact: true });
  await field('Component, line 1').selectOption({ label: 'Gear housing · 45-221 · Op 20 — 12 made' });
  await field('Rework parts, line 1').fill('2');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Enter the reason for these parts.')).toBeVisible();
  await expect(field('Rework reason, line 1')).toBeFocused();
  await expect(field('Rework reason, line 1')).toHaveAttribute('aria-invalid', 'true');
  await d.screenshot({ path: info.outputPath('reason-required.png') });

  await field('Rework reason, line 1').fill('--');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Write the reason in words, e.g. “Hole oversize”.')).toBeVisible();

  await field('Rework reason, line 1').fill('Burr');
  await d.getByRole('button', { name: 'Add a rework reason' }).click();
  await field('Rework parts, line 2').fill('1');
  await field('Rework reason, line 2').fill('burr');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByText('Line 1 has the same reason for the same component: put these parts on that line.')).toBeVisible();
  await expect(field('Rework parts, line 2')).toBeFocused();
  expect(saves).toEqual([]);

  await d.getByRole('button', { name: 'Remove rework parts line 2' }).click();
  await field('Rework parts, line 1').fill('3');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REWORK', lines: [{ kind: 'REWORK', qty: 3, reason: 'Burr', component_id: 31 }] });
});

// a shift still to come: no job has run in it, so no component made anything
const notRun = components.map(c => ({ ...c, ran: false, made: null }));

test('a shift not started yet takes no parts and says why', async ({ authedPage: page }, info) => {
  await open(page, { lines: [], components: notRun, made: { started: false, live: false, total: 0, without_job: 0 } });
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  await expect(d.getByTestId('qe-none-made')).toHaveText('This shift has not started yet: rejected and rework parts can be recorded once it has made parts.');
  await expect(d.getByLabel(/^Rejected parts, line/)).toHaveCount(0);
  await expect(d.getByRole('button', { name: 'Add a reject reason' })).toHaveCount(0);
  await expect(d.getByRole('button', { name: 'Save counts' })).toHaveCount(0);
  await expect(d.getByTestId('qe-made')).toHaveCount(0);
  // no empty "Each reason…" section under the warning
  await expect(d.getByTestId('qe-REJECT')).toHaveCount(0);
  await d.screenshot({ path: info.outputPath('not-started.png') });
  await d.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(d).toHaveCount(0);
});

test('nothing made but lines saved before: they can still be removed', async ({ authedPage: page }) => {
  // the jobs were set up but the machine counted no part
  const saves = await open(page, { made: { started: true, live: false, total: 0, without_job: 0 },
    components: components.map(c => ({ ...c, made: c.ran ? 0 : null })),
    lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: null, component_name: null }] });
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  await expect(d.getByTestId('qe-none-made')).toContainText('No parts are recorded as made on this machine in this shift');
  await expect(d.getByRole('button', { name: 'Add a reject reason' })).toHaveCount(0);
  await expect(d.getByTestId('qe-made')).toHaveCount(0);
  await d.getByRole('button', { name: 'Remove rejected parts line 1' }).click();
  // the last line gone, focus goes on to Save rather than out of the dialog
  await expect(d.getByRole('button', { name: 'Save counts' })).toBeFocused();
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REJECT', reject_qty: 0, rework_qty: 0, lines: [] });
  await expect(page.getByTestId('quality-reasons')).toContainText('No rejected or rework parts recorded for this shift.');
});

test('someone else saved meanwhile: the save is refused, and "Load the latest" opens their lines', async ({ authedPage: page }, info) => {
  const theirs = [{ kind: 'REJECT', qty: 3, reason: 'Crack', component_id: 31, component_name: 'Gear housing' }];
  let refused = false;
  const saves = await open(page, { entry: () => {
    if (refused) return null;
    refused = true;
    return { status: 409, lines: theirs, json: { success: false, code: 'QUALITY_CHANGED',
      message: 'Someone else changed the rejected parts of this shift after you opened them. Load the latest, then make your change again.' } };
  } });
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('4');
  await d.getByRole('button', { name: 'Save counts' }).click();
  const error = d.getByTestId('qe-save-error');
  await expect(error).toContainText('Someone else changed the rejected parts of this shift after you opened them.');
  // the typed lines stay until the person chooses
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toHaveValue('4');
  await d.screenshot({ path: info.outputPath('changed-elsewhere.png') });
  await error.getByRole('button', { name: 'Load the latest' }).click();
  await expect(rejected(page).getByLabel('Rejected parts, line 1', { exact: true })).toHaveValue('3');
  await expect(rejected(page).getByLabel('Rejection reason, line 1', { exact: true })).toHaveValue('Crack');
  await expect(rejected(page).getByTestId('qe-save-error')).toHaveCount(0);
  await rejected(page).getByRole('button', { name: 'Save counts' }).click();
  await expect(rejected(page)).toHaveCount(0);
  // the second save is made over their lines, by their version
  expect(saves[1].version).toBe('aaaaaaaaaaaaaaa2');
});

test('closing with lines typed asks before dropping them', async ({ authedPage: page }) => {
  const saves = await open(page);
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  // untouched: closes at once
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('5');
  await page.keyboard.press('Escape');
  const ask = page.getByRole('alertdialog', { name: 'Discard the changes to rejected parts?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toHaveValue('5');

  await d.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('alertdialog', { name: 'Discard the changes to rejected parts?' }).getByRole('button', { name: 'Discard changes' }).click();
  await expect(d).toHaveCount(0);
  expect(saves).toEqual([]);
});

test('one component ran: a line is for it unless changed, and "Not specified" is allowed', async ({ authedPage: page }) => {
  const saves = await open(page, { components: [{ ...components[0], made: 18 }, components[2]], lines: [] });
  await page.getByRole('button', { name: 'Edit rework quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rework parts' });
  await expect(d.getByTestId('qe-ran')).toHaveCount(0);
  const comp = d.getByLabel('Component, line 1', { exact: true });
  await expect(comp.locator('option:checked')).toHaveText('Gear housing · 45-221 · Op 20 — 18 made');
  await expect(comp.locator('option').first()).toHaveText('Not specified');
  await d.getByLabel('Rework parts, line 1', { exact: true }).fill('2');
  await d.getByLabel('Rework reason, line 1', { exact: true }).fill('Burr');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ kind: 'REWORK', lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr', component_id: 31 }] });
});

test('a machine with no components keeps the dialog and the list as they were', async ({ authedPage: page }) => {
  await open(page, { components: [], made: { started: true, live: false, total: 20, without_job: 20 },
    lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole was big', component_id: null, component_name: null }] });
  await expect(page.getByTestId('quality-reasons').getByRole('columnheader')).toHaveText(['Type', 'Quantity', 'Reason']);
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  await expect(d.getByLabel('Rejected parts, line 1', { exact: true })).toHaveValue('2');
  await expect(d.getByLabel(/^Component/)).toHaveCount(0);
  // no job on record: the shift's total is the limit, said in the footer
  await expect(d.getByTestId('qe-made')).toHaveCount(0);
  await expect(d.getByTestId('qe-good-after')).toHaveText(/Good parts after this: 18 of 20/);
  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('20');
  await expect(d.getByTestId('qe-good-after')).toHaveText(/Good parts after this: 0 of 20/);
  await d.getByLabel('Rejected parts, line 1', { exact: true }).fill('21');
  await expect(d.getByTestId('qe-good-after')).toHaveText(/Rejected and rework are 1 more than the 20 made/);
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d.getByTestId('qe-limit')).toHaveText('Rejected and rework parts (21) are more than the 20 parts made in this shift. Check the quantities.');
});

test('on a phone the component takes its own row, and nothing scrolls sideways', async ({ authedPage: page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = rejected(page);
  const comp = await d.getByLabel('Component, line 1', { exact: true }).boundingBox();
  const qty = await d.getByLabel('Rejected parts, line 1', { exact: true }).boundingBox();
  const reason = await d.getByLabel('Rejection reason, line 1', { exact: true }).boundingBox();
  // the dropdown above, the parts and the reason side by side under it
  expect(comp!.y + comp!.height).toBeLessThanOrEqual(qty!.y + 1);
  expect(Math.abs(qty!.y - reason!.y)).toBeLessThan(2);
  expect(comp!.width).toBeGreaterThan(qty!.width + reason!.width);
  // the parts-made table fits the dialog
  await expect(d.getByTestId('qe-made')).toBeVisible();
  const body = d.locator('.ui-dialog-body');
  expect(await body.evaluate((el: HTMLElement) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await d.screenshot({ path: info.outputPath('reject-dialog-phone.png') });
});
