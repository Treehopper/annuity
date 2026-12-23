import { expect, test, type Page } from '@playwright/test';

import { bankB, createLoan, dummyBank, heading, isCompact, openMenu, start, vis } from './helpers';

/**
 * Further app flows on the exported web build (README §7.1): editing, duplicating, deleting,
 * the lifecycle (§5.11), the financing helper (§6.4), filters and the schedule (§6.6).
 */

const cards = (page: Page) => page.locator('[data-testid^="loan-card-"]').filter({ visible: true });

async function detailMenu(page: Page, key: string) {
  await openMenu(page, 'header-menu');
  await vis(page, `menu-${key}`).click();
}

/** Opens the detail's ⋮ menu, checks which lifecycle entries it offers and closes it again. */
async function expectMenu(page: Page, present: string[], absent: string[]) {
  await openMenu(page, 'header-menu');
  for (const k of present) await expect(vis(page, `menu-${k}`)).toBeVisible();
  for (const k of absent) await expect(vis(page, `menu-${k}`)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1); // the menu takes keys once its fade-in is done
  await page.keyboard.press('Escape');
  await expect(vis(page, `menu-${present[0]}`)).toHaveCount(0);
}

async function toOverview(page: Page, compact = isCompact()) {
  if (compact) await vis(page, 'header-back').click();
  await expect(cards(page).first()).toBeVisible();
}

async function twoLoans(page: Page, compact = isCompact()) {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await detailMenu(page, 'newLoan');
  await createLoan(page, bankB);
  await expect(heading(page, bankB.name)).toBeVisible();
  await toOverview(page, compact);
  await expect(cards(page)).toHaveCount(2);
}

test('edit a loan: changes are saved, cancel discards (A1, §6.3)', async ({ page }) => {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await expect(vis(page, 'payoff')).toContainText('€44,176.24');

  await detailMenu(page, 'edit');
  await expect(page.getByTestId('field-name')).toHaveValue(dummyBank.name);
  await page.getByTestId('field-name').fill('Renamed');
  await page.getByTestId('field-rate').fill('4');
  await page.getByTestId('edit-save').click();
  await expect(heading(page, 'Renamed')).toBeVisible();
  await expect(vis(page, 'payoff')).not.toContainText('€44,176.24');

  // Cancel leaves the loan untouched.
  await detailMenu(page, 'edit');
  await page.getByTestId('field-name').fill('Discarded');
  await page.getByTestId('edit-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Discard');
  await page.getByTestId('confirm-ok').click();
  await expect(heading(page, 'Renamed')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Renamed')).toBeVisible();
});

test('duplicate and delete with undo from the overview (A7, §6.2)', async ({ page }) => {
  await twoLoans(page);
  await openMenu(page, `card-menu-${bankB.name}`);
  await vis(page, 'menu-duplicate').click();
  // The copy opens (pushed in compact, in the detail pane otherwise).
  await expect(heading(page, `${bankB.name} (copy)`)).toBeVisible();
  await toOverview(page);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByTestId(`loan-card-${bankB.name} (copy)`).filter({ visible: true })).toBeVisible();

  await openMenu(page, `card-menu-${bankB.name} (copy)`);
  await vis(page, 'menu-delete').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText(`Delete “${bankB.name} (copy)”?`);
  await page.getByTestId('confirm-ok').click();
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByTestId('snackbar')).toContainText(`“${bankB.name} (copy)” deleted`);
  await page.getByTestId('snackbar-action').click();
  await expect(cards(page)).toHaveCount(3);

  // Cancelling the confirmation keeps the loan.
  await openMenu(page, `card-menu-${bankB.name}`);
  await vis(page, 'menu-delete').click();
  await page.getByTestId('confirm-cancel').click();
  await expect(cards(page)).toHaveCount(3);
});

test('deleting the only loan from its detail returns to the empty state (A8)', async ({ page }) => {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await detailMenu(page, 'delete');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('empty-state').filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('empty-state')).toBeVisible();
});

test('lifecycle: activate, close, reopen, revert; filters follow the status (C1, C9, §5.11)', async ({ page }) => {
  await twoLoans(page);
  await cards(page).filter({ hasText: dummyBank.name }).click();
  await detailMenu(page, 'activate');
  await expect(page.getByTestId('confirm-dialog')).toContainText('Mark as active?');
  await page.getByTestId('confirm-ok').click();
  await expect(vis(page, 'vs-plan')).toBeVisible();

  await toOverview(page);
  await page.getByTestId('filter-active').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveAttribute('data-testid', `loan-card-${dummyBank.name}`);
  await page.getByTestId('filter-offer').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveAttribute('data-testid', `loan-card-${bankB.name}`);
  await page.getByTestId('filter-closed').click();
  await expect(page.getByText('No loans match this filter.').filter({ visible: true })).toBeVisible();
  // The filter is remembered.
  await page.reload();
  await expect(page.getByText('No loans match this filter.').filter({ visible: true })).toBeVisible();
  await page.getByTestId('filter-all').click();

  await cards(page).filter({ hasText: dummyBank.name }).click();
  await expectMenu(page, ['revert', 'close', 'rebaseline'], ['activate', 'reopen']);
  await detailMenu(page, 'close');
  await page.getByTestId('confirm-ok').click();
  await expectMenu(page, ['reopen'], ['activate', 'revert', 'close']);
  await detailMenu(page, 'reopen');
  await page.getByTestId('confirm-ok').click();
  await expectMenu(page, ['revert', 'close'], ['activate', 'reopen']);
  await expect(vis(page, 'vs-plan')).toBeVisible();

  await detailMenu(page, 'revert');
  await page.getByTestId('confirm-ok').click();
  await expectMenu(page, ['activate'], ['revert', 'close', 'reopen']);
  await expect(vis(page, 'vs-plan')).toHaveCount(0);
});

test('financing helper derives the loan amount (A3, §6.4)', async ({ page }) => {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await page.getByTestId('open-helper').click();
  await page.getByTestId('helper-price').fill('320000');
  await page.getByTestId('helper-costs').fill('20000');
  await page.getByTestId('helper-equity').fill('60000');
  await expect(page.getByTestId('helper-result')).toContainText('€280,000.00');
  await page.getByTestId('helper-apply').click();
  await expect(page.getByTestId('field-principal')).toHaveValue('280,000.00');
});

test('schedule: projections, jumps and confirming a special repayment (B2, C3, C8, §6.6)', async ({ page }) => {
  await start(page); // today 2026-10-15 (§6.1) is a fixed schedule row
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await detailMenu(page, 'activate');
  await page.getByTestId('confirm-ok').click();
  await expect(vis(page, 'unconfirmed-chip')).toBeVisible();

  await vis(page, 'open-schedule').click();
  await expect(vis(page, 'schedule')).toBeVisible();
  await page.getByTestId('projection-withoutSpecial').click();
  await expect(page).toHaveURL(/projection=withoutSpecial/);
  await page.getByTestId('projection-originalPlan').click();
  await expect(page).toHaveURL(/projection=originalPlan/);
  await page.getByTestId('projection-current').click();

  await page.getByTestId('jump-fixed').click();
  await expect(page.getByTestId('fixed-end-divider')).toBeInViewport();
  await expect(page.getByTestId('fixed-end-divider')).toContainText('Paid off before fixed-rate end');
  await expect(page.getByTestId('row-2034-03-01')).toBeInViewport();

  // A past special repayment is unconfirmed until confirmed in the row detail.
  await page.getByTestId('jump-today').click();
  await expect(page.getByTestId('row-2026-10-01')).toBeInViewport();
  await page.getByTestId('row-2026-10-01').click();
  await expect(page.getByTestId('row-detail')).toContainText('not yet confirmed');
  await page.getByTestId('confirm-as-planned').click();
  await expect(page.getByTestId('row-detail')).toHaveCount(0);
  await page.getByTestId('row-2026-10-01').click();
  await expect(page.getByTestId('row-detail')).toContainText('confirmed');
  await expect(page.getByTestId('row-detail')).not.toContainText('not yet confirmed');
});

test('special repayments: confirm all, record an actual one, see it in the chart (C2, C8, §6.7, §6.8)', async ({ page }) => {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await detailMenu(page, 'activate');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('Actual, then as planned').filter({ visible: true })).toBeVisible();

  await vis(page, 'unconfirmed-chip').click();
  await expect(page).toHaveURL(/\/special$/);
  await vis(page, 'confirm-all').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Confirm 28 special repayments as planned?');
  await page.getByTestId('confirm-ok').click();
  await expect(vis(page, 'confirmed-count')).toHaveText('28 confirmed as planned');

  // 10/2026 actually got 5,000 € on top; the month was confirmed, so the entry takes it over.
  await vis(page, 'add-special').click();
  await page.getByTestId('correction-date').fill('2026-10-20');
  await expect(page.getByTestId('correction-sheet')).toContainText('Special repayment 10/2026');
  await page.getByTestId('kind-additional').click();
  await page.getByTestId('correction-amount').fill('5000');
  await expect(page.getByTestId('correction-effect')).toContainText('03/2034 → 12/2033');
  await page.getByTestId('correction-save').click();
  await expect(page.getByTestId('correction-sheet')).toHaveCount(0);
  await expect(vis(page, 'override-2026-10-01')).toContainText('+€5,000.00 additional');
  await expect(vis(page, 'effect')).toContainText('03/2034 → 12/2033');

  // Survives a reload; the detail chart marks the month.
  await page.reload();
  await expect(vis(page, 'override-2026-10-01')).toBeVisible();
  await page.goto(page.url().replace(/\/special$/, ''));
  await expect(vis(page, 'mark-Actual, then as planned-2026-10-01')).toBeVisible();
});

test('unknown routes and loan ids fall back to the start screen', async ({ page }) => {
  await start(page);
  await page.goto('./does/not/exist');
  await expect(page.getByTestId('empty-state')).toBeVisible();

  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await expect(heading(page, dummyBank.name)).toBeVisible();
  // "/" with a single loan is that loan's detail (§6.2).
  for (const path of ['./loan/unknown-id', './loan/unknown-id/edit', './loan/unknown-id/schedule']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/loan\/[0-9a-f-]{36}$/);
    await expect(heading(page, dummyBank.name)).toBeVisible();
  }
});

test('undo after deleting from the detail restores that loan (§6.2)', async ({ page }) => {
  await twoLoans(page);
  await cards(page).filter({ hasText: dummyBank.name }).click();
  await expect(heading(page, dummyBank.name)).toBeVisible();
  await detailMenu(page, 'delete');
  await page.getByTestId('confirm-ok').click();
  // One loan left: its detail is shown.
  await expect(heading(page, bankB.name)).toBeVisible();
  await page.getByTestId('snackbar-action').click();
  await expect(heading(page, dummyBank.name)).toBeVisible();
  await expect(vis(page, 'loan-detail')).toBeVisible();
});

test('a paid-off active loan suggests closing it (C9, §5.11)', async ({ page }) => {
  await start(page, '2034-06-15');
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await detailMenu(page, 'activate');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('This loan was paid off on 03/01/2034.')).toBeVisible();
  await expect(vis(page, 'this-month')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mark as closed' }).click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Mark as closed?');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('This loan was paid off on 03/01/2034.')).toHaveCount(0);
  await expectMenu(page, ['reopen'], ['activate', 'close']);
});

test('menus close with Escape', async ({ page }) => {
  await start(page);
  await page.getByTestId('create-first-loan').click();
  await createLoan(page, dummyBank);
  await openMenu(page, 'header-menu');
  await expect(page.getByRole('dialog')).toHaveCount(1); // active once the fade-in is done
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test.describe('two-pane', () => {
  test.skip(({ isMobile }) => isMobile, 'list and detail side by side only on wide screens');

  test('deleting another loan from the list keeps the selection (§6.2)', async ({ page }) => {
    await twoLoans(page);
    await detailMenu(page, 'newLoan');
    await createLoan(page, { ...bankB, name: 'Bank C' });
    await cards(page).filter({ hasText: dummyBank.name }).click();
    await expect(heading(page, dummyBank.name)).toBeVisible();
    const selected = page.url();
    await openMenu(page, 'card-menu-Bank C');
    await vis(page, 'menu-delete').click();
    await page.getByTestId('confirm-ok').click();
    await expect(cards(page)).toHaveCount(2);
    expect(page.url()).toBe(selected);
    await expect(heading(page, dummyBank.name)).toBeVisible();
  });

  test('back after a compact → wide resize goes to the loan being edited', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 800 });
    await twoLoans(page, true);
    await cards(page).filter({ hasText: dummyBank.name }).click();
    await vis(page, 'open-schedule').click();
    await expect(vis(page, 'schedule')).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 800 });
    await cards(page).filter({ hasText: bankB.name }).click();
    await expect(heading(page, bankB.name)).toBeVisible();
    await detailMenu(page, 'edit');
    await page.getByTestId('edit-cancel').click();
    await expect(heading(page, bankB.name)).toBeVisible();
    await expect(vis(page, 'loan-detail')).toBeVisible();
  });
});
