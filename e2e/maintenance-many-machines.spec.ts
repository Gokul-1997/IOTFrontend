import { test, expect } from './fixtures/auth';

/*
 * Maintenance → Create ticket on several machines (3 Dec 2026, the user: "in
 * maintenance also I need to select multiple machines"). One request makes
 * the same ticket on each machine; the toast says how many; a machine left
 * out is said under the field; the server's refusal stays in the dialog.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const MACHINES = [
  { id: 1, machine_serial_no: 'VMC-1' }, { id: 2, machine_serial_no: 'VMC-2' }, { id: 3, machine_serial_no: 'VMC-3' }
];

async function open(page: any, reply: (body: any) => { status: number; body: any } = body =>
  ({ status: 201, body: { success: true, data: body.machine_ids.map((m: number, i: number) => ({ id: 70 + i, machine_id: m })) } })) {
  const posts: any[] = [];
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/master/machines**', (r: any) => r.fulfill(json({ success: true, data: MACHINES })));
  await page.route('**/api/tickets/assignees', (r: any) => r.fulfill(json({ success: true, data: [{ id: 3, username: 'ravi' }] })));
  await page.route(/\/api\/tickets(\?.*)?$/, (r: any) => {
    if (r.request().method() !== 'POST') return r.fulfill(json({ success: true, data: [], meta: { total: 0 } }));
    const body = r.request().postDataJSON();
    posts.push(body);
    const answer = reply(body);
    return r.fulfill(json(answer.body, answer.status));
  });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/maintenance');
  await page.getByRole('button', { name: '+ Create ticket' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create maintenance ticket' });
  await expect(dialog).toBeVisible();
  return { dialog, posts };
}

const pick = async (page: any, dialog: any, names: string[]) => {
  await dialog.getByLabel('Machines').click();
  const list = page.getByRole('dialog', { name: 'Choose machines' });
  for (const name of names) await list.getByRole('checkbox', { name }).check();
  await page.keyboard.press('Escape');
};

test('two machines: one request, the same ticket on each, and the toast says so', async ({ authedPage: page }) => {
  const { dialog, posts } = await open(page);
  await expect(dialog.getByText('One ticket per machine.')).toBeVisible();
  await pick(page, dialog, ['VMC-1', 'VMC-3']);
  await expect(dialog.getByLabel('Machines')).toHaveAccessibleDescription(/Selected: VMC-1, VMC-3/);
  await dialog.getByLabel('Title').fill('  Coolant change ');
  await dialog.getByLabel('Assign to').selectOption({ label: 'ravi' });
  await dialog.getByRole('button', { name: 'Create ticket' }).click();

  await expect(page.getByText('2 tickets created, one per machine')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(posts).toEqual([expect.objectContaining({ machine_ids: [1, 3], title: 'Coolant change', assigned_to: 3, issue_type: 'BREAKDOWN', priority: 'MEDIUM' })]);
  expect(posts[0].machine_id).toBeUndefined();
});

test('one machine still says "Ticket created"', async ({ authedPage: page }) => {
  const { dialog } = await open(page);
  await pick(page, dialog, ['VMC-2']);
  await dialog.getByLabel('Title').fill('Spindle noise');
  await dialog.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.getByText('Ticket created', { exact: true })).toBeVisible();
});

test('no machine chosen: said under the field, and nothing is sent', async ({ authedPage: page }) => {
  const { dialog, posts } = await open(page);
  await dialog.getByLabel('Title').fill('Coolant change');
  await dialog.getByRole('button', { name: 'Create ticket' }).click();
  await expect(dialog.getByText('Choose the machines.')).toBeVisible();
  await expect(dialog.getByLabel('Machines')).toHaveAttribute('aria-invalid', 'true');
  expect(posts).toHaveLength(0);
});

test('a refusal from the server stays in the dialog, in its words, with what was typed', async ({ authedPage: page }) => {
  const { dialog } = await open(page, () => ({ status: 404, body: { status: 'error', message: 'Machine not found' } }));
  await pick(page, dialog, ['VMC-1', 'VMC-2']);
  await dialog.getByLabel('Title').fill('Coolant change');
  await dialog.getByRole('button', { name: 'Create ticket' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Machine not found' })).toBeVisible();
  await expect(dialog.getByLabel('Title')).toHaveValue('Coolant change');
});
