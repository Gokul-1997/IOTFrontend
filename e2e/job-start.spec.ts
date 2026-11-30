import { test, expect, seedAuth } from './fixtures/auth';

/*
 * Start New Job, every case (1 Dec 2026, the user: "machine selected but no
 * component created — no error, just the dropdown saying 'Select a
 * component'. Not professional. Why was this case not tested?").
 *   - the machines loading, not loading (and again), none yet, none free;
 *   - a machine with no components: marked in the list, said in words, Start
 *     off, and the way to add one — Add Component opens with the machine
 *     ticked, and saving it comes back to Start New Job on that machine;
 *   - its components not loading (and again); one component chosen already;
 *     two told apart by number and operation.
 */
const json = (body: any, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const FREE = [
  { id: 7, machine_serial_no: 'VMC - 2 - F', components: 0 },
  { id: 8, machine_serial_no: 'VMC - 3 - F', components: 2 },
  { id: 9, machine_serial_no: 'HMC - 7 - F', components: 1 }
];
const COMPONENTS: Record<number, any[]> = {
  8: [{ id: 81, machine_id: 8, part_name: 'Flange Housing', part_number: 'PN-4471', operation_number: 'OP-10', target: 250 },
      { id: 82, machine_id: 8, part_name: 'Flange Housing', part_number: 'PN-4471', operation_number: 'OP-20', target: 180 }],
  9: [{ id: 91, machine_id: 9, part_name: 'Gear Cover', part_number: 'GC-12', operation_number: '', target: 90 }]
};

async function open(page: any, { machines = { status: 'success', data: FREE, meta: { machines_total: 4, machines_busy: 1 } } as any,
                                 user = {} as any, components = structuredClone(COMPONENTS) as Record<number, any[]>, failComponents = false } = {}) {
  await seedAuth(page, user);
  const sent: any = { start: [], components: [] };
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/jobs/current**', (r: any) => r.fulfill(json({ success: true, data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } })));
  await page.route('**/api/jobs/available-machines', (r: any) => r.fulfill(typeof machines === 'function' ? machines() : json(machines)));
  await page.route('**/api/jobs/start', (r: any) => { sent.start.push(r.request().postDataJSON()); return r.fulfill(json({ status: 'success', data: { id: 1 } })); });
  await page.route(/\/api\/components(\?.*)?$/, (r: any) => {
    const req = r.request();
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      sent.components.push(body);
      components[7] = [{ id: 71, machine_id: 7, part_name: body.part_name, part_number: body.part_number, operation_number: body.operation_number, target: body.target }];
      return r.fulfill(json({ status: 'success', data: body.machine_ids.map((m: number, i: number) => ({ id: 70 + i, machine_id: m })) }));
    }
    const machine = Number(new URL(req.url()).searchParams.get('machine_id'));
    if (machine && failComponents) return r.fulfill(json({ message: 'Server Error' }, 500));
    return r.fulfill(json({ status: 'success', data: machine ? components[machine] || [] : [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } }));
  });
  await page.route('**/api/master/machines*', (r: any) => r.fulfill(json({ success: true, data: FREE.map(({ id, machine_serial_no }) => ({ id, machine_serial_no })) })));
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/job');
  await page.getByRole('button', { name: 'Create Job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start New Job' });
  await expect(dialog).toBeVisible();
  return { dialog, sent };
}
const machine = (d: any) => d.getByLabel('Machine', { exact: false }).first();
const startButton = (d: any) => d.getByRole('button', { name: /Start job/ });

test('a machine with no components: marked in the list, said in words, Start off — and the way to add one', async ({ authedPage: page }) => {
  const { dialog } = await open(page);
  await expect(dialog.locator('#jobMachine option')).toHaveText(['Select a machine', 'VMC - 2 - F — no components', 'VMC - 3 - F', 'HMC - 7 - F']);
  await dialog.locator('#jobMachine').selectOption({ label: 'VMC - 2 - F — no components' });

  const note = dialog.locator('#jobNoComponents');
  await expect(note).toContainText('VMC - 2 - F has no components yet.');
  await expect(note).toContainText('A job runs one of the machine’s components — add one for it first.');
  await expect(dialog.locator('#jobComponent')).toBeDisabled();
  await expect(dialog.locator('#jobComponent option').first()).toHaveText('No components yet');
  await expect(dialog.locator('#jobComponent')).toHaveAttribute('aria-describedby', 'jobNoComponents');
  await expect(startButton(dialog)).toBeDisabled();
  await expect(note.getByRole('link', { name: 'Add a component for VMC - 2 - F' })).toBeVisible();
});

test('adding the component from there comes back to Start New Job on that machine, with it chosen', async ({ authedPage: page }) => {
  const { dialog, sent } = await open(page);
  await dialog.locator('#jobMachine').selectOption({ label: 'VMC - 2 - F — no components' });
  await dialog.getByRole('link', { name: 'Add a component for VMC - 2 - F' }).click();

  // Components: Add Component open, the machine ticked
  await expect(page).toHaveURL(/\/component$/);                                  // read once, not left in the address
  const add = page.getByRole('dialog', { name: 'Add Component' });
  await expect(add).toBeVisible();
  await expect(add.getByLabel('Machines').locator('.ms-chip:visible')).toHaveText(['VMC - 2 - F']);
  await add.getByLabel('Part name').fill('Bearing Cap');
  await add.getByLabel('Part number').fill('BC-7');
  await add.getByLabel('Cycle time').fill('000200');
  await add.getByRole('spinbutton', { name: 'Target' }).fill('120');
  await add.getByRole('button', { name: 'Add component' }).click();
  expect(sent.components[0]).toMatchObject({ machine_ids: [7], part_name: 'Bearing Cap' });

  // back on Jobs: Start New Job on VMC - 2 - F, its one component chosen
  await expect(page).toHaveURL(/\/job$/);
  const again = page.getByRole('dialog', { name: 'Start New Job' });
  await expect(again.locator('#jobMachine')).toHaveValue(/7/);
  await expect(again.locator('#jobComponent option:checked')).toHaveText('Bearing Cap · BC-7 — target 120');
  await expect(again.locator('#jobNoComponents')).toHaveCount(0);
  await startButton(again).click();
  await expect(again).toHaveCount(0);
  expect(sent.start[0]).toMatchObject({ machine_id: 7, component_id: 71 });
});

test('a person who may not add components is told whom to ask, with no link', async ({ page }) => {
  const grants = ['page:job:view', 'page:job:create', 'page:component:view'];
  const { dialog } = await open(page, { user: { roles: ['SUPERVISOR'], user_type: 'SUPERVISOR', permissions: grants, company_permissions: grants } });
  await dialog.locator('#jobMachine').selectOption({ label: 'VMC - 2 - F — no components' });
  await expect(dialog.locator('#jobNoComponents')).toContainText('Ask your admin to add one in Master → Components.');
  await expect(dialog.locator('#jobNoComponents').getByRole('link')).toHaveCount(0);
});

test('one component is chosen already; two of one part are told apart by number and operation', async ({ authedPage: page }) => {
  const { dialog, sent } = await open(page);
  await dialog.locator('#jobMachine').selectOption({ label: 'HMC - 7 - F' });
  await expect(dialog.locator('#jobComponent option:checked')).toHaveText('Gear Cover · GC-12 — target 90');
  await expect(startButton(dialog)).toBeEnabled();

  await dialog.locator('#jobMachine').selectOption({ label: 'VMC - 3 - F' });
  await expect(dialog.locator('#jobComponent option')).toHaveText(['Select a component',
    'Flange Housing · PN-4471 · OP-10 — target 250', 'Flange Housing · PN-4471 · OP-20 — target 180']);
  await startButton(dialog).click();
  await expect(dialog.getByRole('alert')).toHaveText('Please select a component.');
  await dialog.locator('#jobComponent').selectOption({ label: 'Flange Housing · PN-4471 · OP-20 — target 180' });
  await startButton(dialog).click();
  await expect(dialog).toHaveCount(0);
  expect(sent.start[0]).toMatchObject({ machine_id: 8, component_id: 82 });
});

test('no machines yet, or none free: said, and why', async ({ authedPage: page }) => {
  let { dialog } = await open(page, { machines: { status: 'success', data: [], meta: { machines_total: 0, machines_busy: 0 } } });
  await expect(dialog.getByRole('status')).toContainText('There are no machines yet. A job runs on a machine — add one first.');
  await expect(dialog.getByRole('link', { name: 'Add a machine' })).toHaveAttribute('href', '/machines');
  await expect(startButton(dialog)).toBeDisabled();

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  ({ dialog } = await open(page, { machines: { status: 'success', data: [], meta: { machines_total: 3, machines_busy: 3 } } }));
  await expect(dialog.getByRole('status')).toContainText('No machine is free. All 3 machines have a job running. Stop one before starting another.');
  await expect(dialog.locator('#jobMachine')).toBeDisabled();
});

test('machines or components that do not load say so, and can be asked for again', async ({ authedPage: page }) => {
  let calls = 0;
  const { dialog } = await open(page, { failComponents: true,
    machines: () => (++calls === 1 ? json({ message: 'Server Error' }, 500) : json({ status: 'success', data: FREE, meta: { machines_total: 3, machines_busy: 0 } })) });
  await expect(dialog.getByRole('alert')).toContainText('Could not load the machines.');
  await expect(startButton(dialog)).toBeDisabled();
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.locator('#jobMachine option')).toHaveCount(4);

  await dialog.locator('#jobMachine').selectOption({ label: 'VMC - 3 - F' });
  await expect(dialog.locator('#jobComponentsError')).toContainText('Could not load this machine’s components.');
  await expect(dialog.locator('#jobComponent')).toBeDisabled();
  await expect(startButton(dialog)).toBeDisabled();
  await expect(dialog.locator('#jobNoComponents')).toHaveCount(0);       // not "no components": they did not load
});

test('while the machines load, the list says so and Start waits', async ({ authedPage: page }) => {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  await seedAuth(page);
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/jobs/available-machines', async (r: any) => { await gate; return r.fulfill(json({ status: 'success', data: FREE, meta: { machines_total: 3, machines_busy: 0 } })); });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/job');
  await page.getByRole('button', { name: 'Create Job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start New Job' });
  await expect(dialog.locator('#jobMachine option').first()).toHaveText('Loading machines…');
  await expect(dialog.getByRole('status')).toHaveCount(0);                  // not "no machine is free" while it loads
  await expect(startButton(dialog)).toBeDisabled();
  release();
  await expect(dialog.locator('#jobMachine option').first()).toHaveText('Select a machine');
});
