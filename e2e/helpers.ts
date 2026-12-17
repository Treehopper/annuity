import { expect, test, type Page } from '@playwright/test';

/** Shared helpers for the app flows on the exported web build (README §7.1). */

/** Stack screens below the top one stay in the DOM; only consider what is visible. */
export const vis = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });
export const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });

/** Phone project: stacked screens; otherwise list and detail side by side (§4.12). */
export const isCompact = () => !!test.info().project.use.isMobile;

/** Today as in the mockups (§6.1) unless given, so date-dependent figures are stable. */
export async function start(page: Page, today = '2026-10-15') {
  await page.clock.setFixedTime(new Date(`${today}T10:00:00`));
  await page.goto('./');
  await page.getByTestId('accept-disclaimer').click();
  // Closes once the acceptance is stored; navigating earlier would lose it.
  await expect(page.getByTestId('disclaimer')).toHaveCount(0);
  await expect(page.getByTestId('empty-state')).toBeVisible();
}

export interface LoanInput {
  name: string;
  principal?: string;
  rate: string;
  mode?: 'term' | 'initialRepayment';
  value: string;
  special?: string;
  fixed?: '60' | '120';
}

export async function createLoan(page: Page, l: LoanInput) {
  await page.getByTestId('field-name').fill(l.name);
  await page.getByTestId('field-principal').fill(l.principal ?? '280000');
  await page.getByTestId('field-rate').fill(l.rate);
  await page.getByTestId(`fixed-${l.fixed ?? '120'}`).click();
  await page.getByTestId('field-payout').fill('2024-06-15');
  await page.getByTestId('field-first-payment').fill('2024-07-01');
  if (l.mode === 'term') {
    await page.getByTestId('payment-mode-term').click();
    await page.getByTestId('field-term').fill(l.value);
  } else {
    await page.getByTestId('payment-mode-initialRepayment').click();
    await page.getByTestId('field-initial-repayment').fill(l.value);
  }
  if (l.special) {
    await page.getByTestId('add-rule').click();
    await page.getByTestId('rule-0-frequency-monthly').click();
    await page.getByTestId('rule-0-amount').fill(l.special);
  }
  await page.getByTestId('edit-save').click();
}

export const dummyBank: LoanInput = { name: 'DummyBank 10y', rate: '3.08', mode: 'term', value: '18', special: '1100' };
export const bankB: LoanInput = { name: 'Bank B 10y', rate: '3.32', value: '8.6' };

/** Opens a ⋮ menu and waits until it is the only one (closing menus fade out). */
export async function openMenu(page: Page, testId: string) {
  await expect(page.getByRole('menu')).toHaveCount(0);
  await vis(page, testId).click();
  await expect(page.getByRole('menu')).toHaveCount(1);
}
