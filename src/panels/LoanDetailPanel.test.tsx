import type { Loan } from '@alp/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { StyleSheet } from 'react-native';

import { useLoanMenu } from '@/features/loanActions';
import type { LoanNavigation } from '@/features/navigation';
import i18n from '@/i18n';
import { useAppStore } from '@/store/appStore';
import { mockMeasureInWindow, offerLoan, refLoan, renderPanel, seed, testSettings } from '@/test-utils/panelHarness';
import { PanelHost } from '@/ui/layout/PanelHost';

import { LoanDetailPanel } from './LoanDetailPanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const onOpenSchedule = jest.fn();
const onOpenSpecials = jest.fn();
const nav = {
  createLoan: jest.fn(),
  editLoan: jest.fn(),
  afterSave: jest.fn(),
  afterDelete: jest.fn(),
} as unknown as LoanNavigation;

beforeEach(async () => {
  jest.clearAllMocks();
  mockMeasureInWindow();
  await seed();
});

/** Detail panel with the real ⋮ menu (§6.5) inside a pane header. */
function WithMenu({ loanId }: { loanId: string }) {
  const loan = useAppStore((s) => s.loans.find((l) => l.id === loanId));
  const menu = useLoanMenu(loan, nav);
  return <LoanDetailPanel loanId={loanId} menu={menu} onOpenSchedule={onOpenSchedule} onOpenSpecials={onOpenSpecials} />;
}

const renderDetail = (loanId = 'g8') =>
  renderPanel(
    <PanelHost variant="pane">
      <WithMenu loanId={loanId} />
    </PanelHost>,
  );

/** Without a PanelHost, whose own Pane would measure the window instead. */
const renderBare = (width: number) => renderPanel(<LoanDetailPanel loanId="g8" menu={[]} onOpenSchedule={onOpenSchedule} onOpenSpecials={onOpenSpecials} />, { width });

const status = (id: string) => useAppStore.getState().loans.find((l) => l.id === id)?.status;

/** Opens the header ⋮ menu, picks an item and answers the confirm dialog. */
async function menuConfirm(key: string, answer: 'confirm-ok' | 'confirm-cancel', title?: RegExp) {
  await fireEvent.press(screen.getByTestId('header-menu'));
  const pending = fireEvent.press(screen.getByTestId(`menu-${key}`));
  const dialog = await screen.findByTestId('confirm-dialog');
  if (title) expect(dialog).toHaveTextContent(title);
  await fireEvent.press(screen.getByTestId(answer));
  await pending;
}

describe('active loan (§6.5)', () => {
  it('declares title, status badge and the menu', async () => {
    await renderDetail();
    expect(screen.getByTestId('header-title')).toHaveTextContent('DummyBank 10y');
    expect(screen.getByLabelText('Active')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('header-menu'));
    const labels = { newLoan: 'New loan…', edit: 'Edit', duplicate: 'Duplicate', revert: 'Revert to offer', close: 'Mark as closed', rebaseline: 'Re-baseline', delete: 'Delete' };
    for (const [key, label] of Object.entries(labels)) expect(screen.getByTestId(`menu-${key}`)).toHaveTextContent(label);
    expect(screen.queryByTestId('menu-activate')).toBeNull();
    expect(screen.queryByTestId('menu-reopen')).toBeNull();
    await fireEvent.press(screen.getByTestId('menu-edit'));
    expect(nav.editLoan).toHaveBeenCalledWith('g8');
    expect(screen.queryByTestId('menu-edit')).toBeNull();
  });

  it('shows this month, fixed-rate end, payoff and the plan delta', async () => {
    await renderDetail();
    const month = within(screen.getByTestId('this-month'));
    expect(month.getByText('This month · 10/01/2026')).toBeTruthy();
    expect(month.getByLabelText('Payment €1,690.28')).toBeTruthy();
    expect(month.getByLabelText('├ Interest €570.21')).toBeTruthy();
    expect(month.getByLabelText('└ Principal €1,120.07')).toBeTruthy();
    expect(month.getByLabelText('Special €1,100.00')).toBeTruthy();
    expect(month.getByLabelText('Balance after €219,939.51')).toBeTruthy();

    const fixed = within(screen.getByTestId('fixed-end'));
    expect(fixed.getByText('End of fixed-rate period · 06/2034')).toBeTruthy();
    expect(fixed.getByLabelText('Remaining balance €0.00')).toBeTruthy();
    expect(fixed.getByText('Projected to be paid off before the end: 03/2034')).toBeTruthy();

    const payoff = within(screen.getByTestId('payoff'));
    // Still ahead: a projection that relies on the planned special repayments.
    expect(payoff.getByText('Projected payoff')).toBeTruthy();
    expect(payoff.getByLabelText('Projected payoff date 03/2034')).toBeTruthy();
    expect(payoff.getByTestId('assumes-special')).toHaveTextContent('Assumes every special repayment is made as planned.');
    expect(payoff.getByLabelText('Payments 117')).toBeTruthy();

    const delta = within(screen.getByTestId('vs-plan'));
    expect(delta.getByLabelText('Payoff 03/2034 → 03/2034  ±0')).toBeTruthy();
    expect(delta.getByLabelText('Interest +€75.95')).toBeTruthy();
    expect(screen.getByLabelText('Monthly payment €1,690.28')).toBeTruthy();
    expect(screen.getByLabelText('Avg. monthly outlay €2,790.28')).toBeTruthy();
    // Paid off within the fixed-rate period: no estimate note.
    expect(screen.queryByText(/^\* Estimate/)).toBeNull();
  });

  it('the balance chart comes first, above the banners and cards', async () => {
    await renderDetail();
    const order = screen
      .getByTestId('loan-detail')
      .queryAll((n) => typeof n.type === 'string' && (n.props.accessibilityLabel?.startsWith('Balance:') || ['unconfirmed-chip', 'this-month', 'fixed-end', 'payoff'].includes(n.props.testID)))
      .map((n) => n.props.testID ?? 'chart');
    expect(order.filter((x, i) => order.indexOf(x) === i)).toEqual(['chart', 'unconfirmed-chip', 'this-month', 'fixed-end', 'payoff']);
  });

  // Regression: without deviations the identical plan line hid the current one.
  it('an active loan on plan has no "original plan" line', async () => {
    await seed([{ ...refLoan(), specialOverrides: [] }]);
    await renderDetail();
    expect(screen.queryByText('Original plan')).toBeNull();
    expect(screen.getByText('Actual, then as planned')).toBeTruthy();
  });

  // Regression: offers had no "today" marker, so an existing loan entered as an offer seemed to start today.
  it.each(['g8', 'b'])('the chart of %s marks today', async (id) => {
    await renderDetail(id);
    const chartTexts = screen.container.queryAll((n) => n.type === 'RNSVGTSpan').map((n) => String(n.props.content ?? ''));
    expect(chartTexts).toContain('today');
    // …and starts at the payout month.
    expect(chartTexts).toContain('06/2024');
  });

  it('German: the "this month" card uses German dates and amounts', async () => {
    await i18n.changeLanguage('de');
    try {
      await renderDetail();
      const month = within(screen.getByTestId('this-month'));
      expect(month.getByText('Dieser Monat · 01.10.2026')).toBeTruthy();
      expect(month.getByLabelText('Rate 1.690,28 €')).toBeTruthy();
      expect(month.getByLabelText('├ Zinsen 570,21 €')).toBeTruthy();
      expect(month.getByLabelText('└ Tilgung 1.120,07 €')).toBeTruthy();
      expect(month.getByLabelText('Sondertilgung 1.100,00 €')).toBeTruthy();
      expect(month.getByLabelText('Restschuld danach 219.939,51 €')).toBeTruthy();
    } finally {
      await act(() => i18n.changeLanguage('en'));
    }
  });

  it('chart legend: current and original plan, with the today marker', async () => {
    await renderDetail();
    expect(screen.getByLabelText('Balance: €280,000.00 → 03/2034')).toBeTruthy();
    expect(screen.getByText('Actual, then as planned')).toBeTruthy();
    expect(screen.getByText('Original plan')).toBeTruthy();
    expect(screen.queryByText('Without special repayments')).toBeNull();
  });

  it('copies this month to the clipboard and shows "Copied" for 2 s', async () => {
    jest.useFakeTimers();
    try {
      await renderDetail();
      await fireEvent.press(screen.getByTestId('copy-month'));
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
        '10/01/2026\nPayment: €1,690.28\nInterest: €570.21\nPrincipal: €1,120.07\nSpecial: €1,100.00\nBalance after: €219,939.51',
      );
      expect(screen.getByTestId('copy-month')).toHaveTextContent(/Copied/);
      await act(async () => jest.advanceTimersByTime(2000));
      expect(screen.getByTestId('copy-month')).toHaveTextContent(/Copy$/);
    } finally {
      jest.useRealTimers();
    }
  });

  it('the unconfirmed chip and the button open the special repayments; the schedule opens at the top', async () => {
    await renderDetail();
    expect(screen.getByText('28 special repayments to confirm ›')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('unconfirmed-chip'));
    expect(onOpenSpecials).toHaveBeenLastCalledWith('g8');
    await fireEvent.press(screen.getByTestId('open-specials'));
    expect(onOpenSpecials).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByTestId('open-schedule'));
    expect(onOpenSchedule).toHaveBeenLastCalledWith('g8');
  });

  it('the chart of an active loan shows the actual course with recorded corrections as dots (§6.15)', async () => {
    const loan = refLoan();
    loan.specialOverrides.push({ id: 'o2', date: '2026-08-01', kind: 'asPlanned', confirmed: true });
    await seed([loan]);
    await renderDetail();
    expect(screen.getByText('Actual, then as planned')).toBeTruthy();
    expect(screen.getByText('Recorded')).toBeTruthy();
    // Only deviations are marked; a confirmation "as planned" changes nothing.
    expect(screen.getByTestId('mark-Actual, then as planned-2026-11-01')).toBeTruthy();
    expect(screen.queryByTestId('mark-Actual, then as planned-2026-08-01')).toBeNull();
  });

  it('offers have no special repayments button and no actual line', async () => {
    await renderDetail('b');
    expect(screen.queryByTestId('open-specials')).toBeNull();
    expect(screen.queryByText('Actual, then as planned')).toBeNull();
  });

  it('a single unconfirmed special repayment uses the singular', async () => {
    await seed([refLoan()], testSettings(), '2024-07-15');
    await renderDetail();
    expect(screen.getByText('1 special repayment to confirm ›')).toBeTruthy();
    expect(screen.getByText('This month · 07/01/2024')).toBeTruthy();
  });

  it('before the first payment shows the first payment card and no chip', async () => {
    await seed([refLoan()], testSettings(), '2024-06-20');
    await renderDetail();
    expect(screen.getByText('First payment · 07/01/2024')).toBeTruthy();
    expect(screen.queryByTestId('unconfirmed-chip')).toBeNull();
  });

  it('a later plan delta shows years and months', async () => {
    // Plan without special repayments: the current plan pays off years earlier.
    const loan = refLoan();
    loan.baseline = { ...loan.baseline!, specialRules: [] };
    await seed([loan]);
    await renderDetail();
    const delta = within(screen.getByTestId('vs-plan'));
    expect(delta.getByLabelText('Payoff 07/2042 → 03/2034 −8 years 4 mo.')).toBeTruthy();
    // Bank B (G3) pays €85,101.79 interest and owes €143,659.68 at the fixed-rate end; G8 €44,252.19 and €0.
    expect(delta.getByLabelText('Interest −€40,849.60')).toBeTruthy();
    expect(delta.getByLabelText('Balance at fixed-rate end −€143,659.68')).toBeTruthy();
  });

  // Regression: read "−1 years 0 mo.".
  it('a whole-year delta reads "1 year" without "0 mo."', async () => {
    const loan = refLoan();
    // Plan without specials paying off at 03/2035, 12 months after the current 03/2034.
    loan.baseline = { ...loan.baseline!, params: { ...loan.baseline!.params, payment: { mode: 'term', termMonths: 129 } }, specialRules: [] };
    await seed([loan]);
    await renderDetail();
    const delta = within(screen.getByTestId('vs-plan'));
    expect(delta.getByLabelText('Payoff 03/2035 → 03/2034 −1 year')).toBeTruthy();
  });

  it('a plan delta in the wrong direction is shown with a plus sign', async () => {
    const loan = refLoan();
    loan.baseline = { ...loan.baseline!, specialRules: [{ id: 'r1', frequency: 'monthly', amount: '1500.00', start: '2024-07-01' }] };
    await seed([loan]);
    await renderDetail();
    const delta = within(screen.getByTestId('vs-plan'));
    expect(delta.getByLabelText('Payoff 10/2032 → 03/2034 +1 year 5 mo.')).toBeTruthy();
    expect(delta.getByLabelText('Interest +€6,592.49')).toBeTruthy();
    expect(delta.getByLabelText('Balance at fixed-rate end ±€0.00')).toBeTruthy();
  });

  it('after the payoff date offers "Mark as closed" (§5.11)', async () => {
    await seed([refLoan(), offerLoan()], testSettings(), '2034-06-15');
    await renderDetail();
    expect(screen.getByText('This loan was paid off on 03/01/2034.')).toBeTruthy();
    expect(screen.getByText('Paid off 03/2034')).toBeTruthy();
    expect(screen.queryByTestId('this-month')).toBeNull();
    // In the past the payoff is a fact.
    const payoff = within(screen.getByTestId('payoff'));
    expect(payoff.getByText('Payoff')).toBeTruthy();
    expect(payoff.getByLabelText('Payoff date 03/2034')).toBeTruthy();
    expect(payoff.queryByTestId('assumes-special')).toBeNull();
    expect(within(screen.getByTestId('fixed-end')).getByText('Paid off before end: 03/2034')).toBeTruthy();

    let pending = fireEvent.press(screen.getByText('Mark as closed'));
    await screen.findByTestId('confirm-dialog');
    await fireEvent.press(screen.getByTestId('confirm-cancel'));
    await pending;
    expect(status('g8')).toBe('active');

    pending = fireEvent.press(screen.getByText('Mark as closed'));
    expect(await screen.findByTestId('confirm-dialog')).toHaveTextContent(/Mark as closed\?/);
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await pending;
    await waitFor(() => expect(status('g8')).toBe('closed'));
    expect(screen.getByLabelText('Closed')).toBeTruthy();
    expect(screen.queryByText(/This loan was paid off/)).toBeNull();
  });

  it('lifecycle menu: revert to offer, re-baseline, close', async () => {
    await renderDetail();
    await menuConfirm('rebaseline', 'confirm-ok', /Re-baseline\?/);
    await waitFor(() => expect(useAppStore.getState().loans.find((l) => l.id === 'g8')!.baseline!.createdAt).not.toBe('2024-06-10T07:30:00Z'));

    await menuConfirm('revert', 'confirm-cancel', /Revert to offer\?/);
    expect(status('g8')).toBe('active');
    await menuConfirm('revert', 'confirm-ok');
    await waitFor(() => expect(status('g8')).toBe('offer'));
    expect(screen.queryByTestId('vs-plan')).toBeNull();
  });

  it('lifecycle menu: close and reopen', async () => {
    await renderDetail();
    await menuConfirm('close', 'confirm-ok', /Mark as closed\?/);
    await waitFor(() => expect(status('g8')).toBe('closed'));
    // Closed: no "this month" card, no chip, but still compared with the plan.
    expect(screen.queryByTestId('this-month')).toBeNull();
    expect(screen.queryByTestId('unconfirmed-chip')).toBeNull();
    expect(screen.getByTestId('vs-plan')).toBeTruthy();
    await menuConfirm('reopen', 'confirm-ok', /Reopen loan\?/);
    await waitFor(() => expect(status('g8')).toBe('active'));
  });

  it('menu: delete, duplicate, new loan', async () => {
    await renderDetail();
    await fireEvent.press(screen.getByTestId('header-menu'));
    await fireEvent.press(screen.getByTestId('menu-newLoan'));
    expect(nav.createLoan).toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('header-menu'));
    await fireEvent.press(screen.getByTestId('menu-duplicate'));
    await waitFor(() => expect(nav.afterSave).toHaveBeenCalledWith(expect.any(String), true));
    expect(useAppStore.getState().loans.map((l) => l.name)).toContain('DummyBank 10y (copy)');

    await menuConfirm('delete', 'confirm-ok', /Delete “DummyBank 10y”\?/);
    await waitFor(() => expect(nav.afterDelete).toHaveBeenCalled());
    expect(useAppStore.getState().loans.find((l) => l.id === 'g8')).toBeUndefined();
    expect(screen.getByText('Loan not found.')).toBeTruthy();
  });
});

describe('offer (§6.5)', () => {
  it('hides this month and the plan delta, compares with "without special repayments"', async () => {
    const withRule: Loan = { ...offerLoan(), specialRules: [{ id: 'r', frequency: 'monthly', amount: '500.00', start: '2024-07-01' }] };
    await seed([withRule]);
    await renderDetail('b');
    expect(screen.getByLabelText('Offer')).toBeTruthy();
    expect(screen.queryByTestId('this-month')).toBeNull();
    expect(screen.queryByTestId('vs-plan')).toBeNull();
    expect(screen.queryByTestId('unconfirmed-chip')).toBeNull();
    expect(screen.getByText('Without special repayments')).toBeTruthy();
    expect(screen.queryByText('Original plan')).toBeNull();
  });

  // Regression: without special repayments the identical comparison line hid the current one.
  it('an offer without special repayments has no comparison line', async () => {
    await renderDetail('b');
    expect(screen.queryByText('Without special repayments')).toBeNull();
    // Nothing to assume about special repayments.
    expect(screen.queryByTestId('assumes-special')).toBeNull();
    expect(within(screen.getByTestId('payoff')).getByText('Projected payoff')).toBeTruthy();
  });

  it('marks estimates after the fixed-rate period', async () => {
    await renderDetail('b');
    const payoff = within(screen.getByTestId('payoff'));
    // Golden test G3 (§5.7).
    expect(payoff.getByLabelText('Projected payoff date 07/2042*')).toBeTruthy();
    expect(payoff.getByLabelText('Payments 217*')).toBeTruthy();
    expect(payoff.getByLabelText('Total interest €85,101.79*')).toBeTruthy();
    expect(screen.getByText('* Estimate after the fixed-rate period, assuming 3.08% interest.')).toBeTruthy();
    expect(within(screen.getByTestId('fixed-end')).queryByText(/paid off before/i)).toBeNull();
  });

  it('activating asks first and freezes the plan', async () => {
    await renderDetail('b');
    await fireEvent.press(screen.getByTestId('header-menu'));
    expect(screen.queryByTestId('menu-revert')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Close'));
    await menuConfirm('activate', 'confirm-ok', /Mark as active\?/);
    await waitFor(() => expect(status('b')).toBe('active'));
    expect(useAppStore.getState().loans.find((l) => l.id === 'b')!.baseline).toBeTruthy();
    expect(screen.getByTestId('vs-plan')).toBeTruthy();
  });
});

describe('layout', () => {
  const cardRowStyle = () => StyleSheet.flatten(screen.getByTestId('fixed-end').parent!.parent!.props.style);

  it('places fixed-rate end and payoff side by side from 720 px', async () => {
    await renderBare(1000);
    expect(cardRowStyle()).toMatchObject({ flexDirection: 'row' });
  });

  it('stacks them below 720 px', async () => {
    await renderBare(719);
    expect(cardRowStyle()).toMatchObject({ flexDirection: 'column' });
  });

  it('unknown loan shows "Loan not found."', async () => {
    await renderDetail('nope');
    expect(screen.getByText('Loan not found.')).toBeTruthy();
    expect(screen.getByTestId('header-title')).toHaveTextContent('');
  });
});
