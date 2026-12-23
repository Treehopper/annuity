import type { Loan } from '@alp/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { getCore } from '@/composition';
import { useAppStore } from '@/store/appStore';
import { offerLoan, refLoan, renderPanel, seed, testSettings } from '@/test-utils/panelHarness';

import { SpecialsPanel } from './SpecialsPanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

beforeEach(async () => {
  await seed();
});

const renderSpecials = (opts: { loanId?: string; date?: string } = {}) => renderPanel(<SpecialsPanel loanId={opts.loanId ?? 'g8'} date={opts.date} />);
const g8 = () => useAppStore.getState().loans.find((l) => l.id === 'g8')!;
const sheet = () => within(screen.getByTestId('correction-sheet'));

/** The reference loan with every past special repayment confirmed, so nothing is left to confirm. */
function confirmedLoan(): Loan {
  const loan = refLoan();
  for (let m = 0; m < 28; m++) {
    const d = new Date(Date.UTC(2024, 6 + m, 1)).toISOString().slice(0, 10);
    loan.specialOverrides.push({ id: `c${m}`, date: d, kind: 'asPlanned', confirmed: true });
  }
  return loan;
}

describe('SpecialsPanel (§6.7)', () => {
  it('lists unconfirmed past specials, recorded corrections and their effect', async () => {
    await renderSpecials();
    expect(screen.getAllByTestId(/^to-confirm-/)).toHaveLength(28);
    expect(within(screen.getByTestId('to-confirm-2026-10-01')).getByText(/10\/2026/)).toBeTruthy();
    const o = within(screen.getByTestId('override-2026-11-01'));
    expect(o.getByText(/€800.00 instead of €1,100.00/)).toBeTruthy();
    expect(o.getByText('planned change')).toBeTruthy();
    // Golden test G8: +75.95 € interest compared to the plan, same payoff month.
    const effect = within(screen.getByTestId('effect'));
    expect(effect.getByText('03/2034 → 03/2034  ±0')).toBeTruthy();
    expect(effect.getByText('+€75.95')).toBeTruthy();
  });

  it('confirms one past special as planned, or all after a confirmation', async () => {
    await renderSpecials();
    await fireEvent.press(screen.getByTestId('confirm-2024-07-01'));
    await waitFor(() => expect(screen.getAllByTestId(/^to-confirm-/)).toHaveLength(27));
    expect(g8().specialOverrides).toContainEqual(expect.objectContaining({ date: '2024-07-01', kind: 'asPlanned', confirmed: true }));

    let pending = fireEvent.press(screen.getByTestId('confirm-all'));
    expect(await screen.findByTestId('confirm-dialog')).toHaveTextContent(/Confirm 27 special repayments as planned\?/);
    await fireEvent.press(screen.getByTestId('confirm-cancel'));
    await pending;
    expect(screen.getAllByTestId(/^to-confirm-/)).toHaveLength(27);

    pending = fireEvent.press(screen.getByTestId('confirm-all'));
    await screen.findByTestId('confirm-dialog');
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await pending;
    await waitFor(() => expect(screen.queryByTestId('to-confirm')).toBeNull());
    expect((await getCore().loans.get('g8'))!.specialOverrides.filter((o) => o.confirmed)).toHaveLength(28);
  });

  it('records an actual special repayment: snaps to the payment date and previews the effect', async () => {
    await seed([confirmedLoan()]);
    await renderSpecials();
    expect(screen.queryByTestId('to-confirm')).toBeNull();
    expect(screen.getByTestId('confirmed-count')).toHaveTextContent('28 confirmed as planned');
    await fireEvent.press(screen.getByTestId('add-special'));
    // New entries default to the next payment date without a correction (11/2026 has one) and are not booked yet.
    expect(sheet().getByText('Special repayment 12/2026')).toBeTruthy();
    expect(sheet().getByLabelText('Already booked (actual)').props.value).toBe(false);
    await fireEvent.changeText(sheet().getByTestId('correction-date'), '10/15/2026');
    await fireEvent(sheet().getByTestId('correction-date'), 'blur');
    expect(sheet().getByText('Special repayment 10/2026')).toBeTruthy();
    expect(sheet().getByTestId('correction-planned')).toHaveTextContent('Planned: €1,100.00');
    // 10/2026 was confirmed as planned: the entry takes it over instead of duplicating it.
    expect(sheet().getByTestId('kind-asPlanned').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('correction-delete')).toBeTruthy();

    await fireEvent.press(sheet().getByTestId('kind-additional'));
    expect(sheet().getByLabelText('Already booked (actual)').props.value).toBe(true);
    expect(sheet().getByText('Additional amount')).toBeTruthy();
    expect(screen.getByTestId('correction-save').props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.changeText(sheet().getByTestId('correction-amount'), 'abc');
    expect(sheet().getByText('Enter an amount greater than 0.')).toBeTruthy();
    await fireEvent.changeText(sheet().getByTestId('correction-amount'), '5000');
    expect(within(sheet().getByTestId('correction-effect')).getByText(/03\/2034 → /)).toBeTruthy();
    await fireEvent.changeText(sheet().getByTestId('correction-note'), ' Bonus ');
    await fireEvent.press(screen.getByTestId('correction-save'));
    await waitFor(() => expect(screen.queryByTestId('correction-sheet')).toBeNull());

    expect(g8().specialOverrides).toContainEqual(expect.objectContaining({ id: 'c27', date: '2026-10-01', kind: 'additional', amount: '5000.00', confirmed: true, note: 'Bonus' }));
    expect(g8().specialOverrides).toHaveLength(29);
    const o = within(screen.getByTestId('override-2026-10-01'));
    expect(o.getByText(/\+€5,000.00 additional/)).toBeTruthy();
    expect(o.getByText('Already booked (actual) · Bonus')).toBeTruthy();
  });

  it('a month without a payment date cannot be saved; a recorded month is taken over', async () => {
    await renderSpecials();
    await fireEvent.press(screen.getByTestId('add-special'));
    expect(sheet().queryByTestId('correction-delete')).toBeNull();
    await fireEvent.changeText(sheet().getByTestId('correction-date'), '01/01/2040');
    await fireEvent(sheet().getByTestId('correction-date'), 'blur');
    expect(sheet().getByText('No payment date in this month')).toBeTruthy();
    expect(screen.getByTestId('correction-save').props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.changeText(sheet().getByTestId('correction-date'), '11/01/2026');
    await fireEvent(sheet().getByTestId('correction-date'), 'blur');
    expect(sheet().getByTestId('correction-amount').props.value).toBe('800.00');
    expect(sheet().getByLabelText('Already booked (actual)').props.value).toBe(false);
    await fireEvent.press(sheet().getByLabelText('Close'));
    expect(screen.queryByTestId('correction-sheet')).toBeNull();
  });

  it('edits and deletes an existing correction (date deep link)', async () => {
    await renderSpecials({ date: '2026-11-01' });
    expect(sheet().getByText('Special repayment 11/2026')).toBeTruthy();
    expect(sheet().queryByTestId('correction-date')).toBeNull();
    expect(sheet().getByTestId('correction-amount').props.value).toBe('800.00');
    await fireEvent.press(sheet().getByTestId('kind-skipped'));
    expect(sheet().queryByTestId('correction-amount')).toBeNull();
    await fireEvent.press(screen.getByTestId('correction-save'));
    await waitFor(() => expect(screen.queryByTestId('correction-sheet')).toBeNull());
    expect(g8().specialOverrides).toEqual([expect.objectContaining({ id: 'o1', date: '2026-11-01', kind: 'skipped', confirmed: false })]);
    expect(within(screen.getByTestId('override-2026-11-01')).getByText(/skipped \(planned €1,100.00\)/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('override-2026-11-01'));
    await fireEvent.press(sheet().getByTestId('kind-asPlanned'));
    // "As planned" is always booked: no toggle.
    expect(sheet().queryByLabelText('Already booked (actual)')).toBeNull();
    await fireEvent.press(screen.getByTestId('correction-delete'));
    await waitFor(() => expect(screen.queryByTestId('correction-sheet')).toBeNull());
    expect(g8().specialOverrides).toEqual([]);
    expect(screen.getByText('Nothing recorded yet.')).toBeTruthy();
    expect(screen.queryByTestId('effect')).toBeNull();
  });

  it('a rejected save shows the reason', async () => {
    await renderSpecials({ date: '2026-12-01' });
    const spy = jest.spyOn(useAppStore.getState(), 'setOverride').mockResolvedValue({ ok: false, issues: [{ path: '', messageKey: 'err.lifecycle.invalid', severity: 'error' }] });
    await fireEvent.press(sheet().getByTestId('kind-asPlanned'));
    await fireEvent.press(screen.getByTestId('correction-save'));
    expect(await sheet().findByText(/not possible|invalid/i)).toBeTruthy();
    spy.mockRestore();
  });

  it('warns about entries that no longer match a payment date', async () => {
    const loan = refLoan();
    loan.specialOverrides.push({ id: 'x', date: '2040-01-01', kind: 'additional', amount: '100.00', confirmed: false });
    await seed([loan]);
    await renderSpecials();
    expect(screen.getByText('1 entry no longer matches a payment date.')).toBeTruthy();
    expect(within(screen.getByTestId('override-2040-01-01')).getByText('No payment date in this month')).toBeTruthy();
  });

  it('offers and missing loans have no corrections', async () => {
    await seed([offerLoan()], testSettings());
    await renderSpecials({ loanId: 'b' });
    expect(screen.getByText(/once the loan is marked as active/)).toBeTruthy();
    await renderSpecials({ loanId: 'nope' });
    expect(screen.getByText('Loan not found.')).toBeTruthy();
  });
});
