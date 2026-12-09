import { test, expect } from '@playwright/test';
const { inventory } = require('../tools/ui-audit/inventory.cjs');

test('every routed screen has an explicit entry in the complete UI audit', () => {
  const { screens, redirects } = inventory();
  expect(screens.length).toBeGreaterThan(40);
  expect(new Set(screens.map((screen: any) => screen.route)).size).toBe(screens.length);
  for (const screen of screens) {
    expect(screen.label).toBeTruthy();
    expect(['public', 'company', 'owner']).toContain(screen.role);
  }
  expect(redirects.some((row: any) => row.route === '/oee-reports')).toBe(true);
});
