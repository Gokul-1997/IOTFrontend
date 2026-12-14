import { test, expect } from './fixtures/auth';

/*
 * S&T: Companies → Delete permanently (1 Dec 2026, the user: "super admin
 * company delete not working — why?"). The server refused with "Something
 * went wrong on the server"; now it deletes everything the company owns, or
 * says why it will not — a licence, an S&T account, another company's
 * records pointing at it — with nothing deleted.
 */
const NAME = 'Precision Auto Components Pvt Ltd';
const LICENCE = 'This company has an on-premise licence. Revoke the licence before deleting the company.';
const companies = [
  { id: 4, company_code: 'SANDT', company_name: 'S AND T', contact_email: 'ops@sandt.com', is_active: true,
    plan_id: 1, plan_name: 'Gold', tier: 3, max_users: 50, max_plants: 5, max_machines: 100 },
  { id: 5, company_code: 'PACPL', company_name: NAME, contact_email: 'admin@pacpl.com', is_active: false,
    plan_id: 2, plan_name: 'Silver', tier: 2, max_users: 10, max_plants: 2, max_machines: 20 }
];
const json = (body: any, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function openDelete(page: any, reply: { status: number; body: any }) {
  let list = [...companies];
  const deletes: string[] = [];
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/companies', (r: any) => r.fulfill(json(list)));
  await page.route('**/api/plans', (r: any) => r.fulfill(json([{ id: 1, plan_name: 'Gold', tier: 3, max_users: 50, max_plants: 5, max_machines: 100, is_active: true }])));
  await page.route('**/api/companies/*/permanent', (r: any) => {
    deletes.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
    if (reply.status === 200) list = list.filter(c => c.id !== 5);
    return r.fulfill(json(reply.body, reply.status));
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin/companies');
  const row = page.getByRole('row', { name: new RegExp(NAME) });
  await row.locator(`summary[aria-label="More actions for ${NAME}"]`).click();
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: `Permanently delete "${NAME}"?` });
  await expect(dialog).toBeVisible();
  return { row, dialog, deletes };
}

test('Delete permanently: says what goes, deletes it, names it, and the list no longer shows it', async ({ sntSuperPage: page }) => {
  const { row, dialog, deletes } = await openDelete(page, { status: 200, body: { message: 'Company permanently deleted' } });
  await expect(dialog.locator('li')).toHaveText(['All users in this company', 'All roles and permissions', 'All machines, shifts and operators',
    'All of its data: production, energy, alarms, maintenance, programs and machine photos']);
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();

  await expect(page.getByText(`${NAME} permanently deleted`)).toBeVisible();
  expect(deletes).toEqual(['DELETE /api/companies/5/permanent']);
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('row', { name: /S AND T/ })).toBeVisible();
});

test('when the server will not delete it, the reason is shown and the company stays', async ({ sntSuperPage: page }) => {
  const { row, dialog, deletes } = await openDelete(page,
    { status: 409, body: { status: 'error', code: 'COMPANY_DELETE_REFUSED', message: LICENCE } });
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();

  await expect(page.locator('.toast-error', { hasText: LICENCE })).toBeVisible();
  await expect(page.locator('.toast-error')).toHaveCount(1);                       // that one, and no other
  expect(deletes).toHaveLength(1);
  await expect(row).toBeVisible();
  await expect(row.locator(`summary[aria-label="More actions for ${NAME}"]`)).toBeEnabled();   // not left loading
});

test('Cancel deletes nothing', async ({ sntSuperPage: page }) => {
  const { row, dialog, deletes } = await openDelete(page, { status: 200, body: {} });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(deletes).toEqual([]);
  await expect(row).toBeVisible();
});
