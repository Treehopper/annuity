import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { useAppStore } from '@/store/appStore';
import { offerLoan, refLoan, renderPanel, seed } from '@/test-utils/panelHarness';

import { SchedulePanel, type Granularity } from './SchedulePanel';
import type { Projection } from '@/features/projections';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

/** FlashList stand-in: renders every item and records scrollToIndex calls. */
const mockScrollToIndex = jest.fn();
jest.mock('@shopify/flash-list', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    FlashList: forwardRef(
      (
        props: { data: unknown[]; renderItem(i: { item: unknown; index: number }): unknown; keyExtractor(i: unknown, n: number): string; getItemType(i: unknown): string; ListFooterComponent: unknown },
        ref: unknown,
      ) => {
        useImperativeHandle(ref, () => ({ scrollToIndex: mockScrollToIndex }));
        return (
          <View testID="flash-list">
            {props.data.map((item, index) => (
              <View key={props.keyExtractor(item, index)} testID={`item-${props.getItemType(item)}`}>
                {props.renderItem({ item, index }) as never}
              </View>
            ))}
            {props.ListFooterComponent as never}
          </View>
        );
      },
    ),
  };
});

const onChangeView = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  await seed();
});

const renderSchedule = (opts: { loanId?: string; granularity?: Granularity; projection?: Projection; date?: string; width?: number } = {}) =>
  renderPanel(
    <SchedulePanel loanId={opts.loanId ?? 'g8'} granularity={opts.granularity ?? 'monthly'} projection={opts.projection ?? 'current'} date={opts.date} onChangeView={onChangeView} />,
    { width: opts.width ?? 360 },
  );

const row = (date: string) => within(screen.getByTestId(`row-${date}`));
const itemTypes = () => screen.getAllByTestId(/^item-/).map((e) => (e.props.testID as string).slice(5));

describe('SchedulePanel (§6.6)', () => {
  it('compact two-line rows below 560 px with status marks and the today marker', async () => {
    await renderSchedule({ width: 559 });
    expect(screen.queryByText('Opening')).toBeNull();
    expect(screen.getAllByTestId(/^row-/)).toHaveLength(117);
    // 28th payment (10/2026) is "today".
    expect(row('2026-10-01').getByText('▶ today')).toBeTruthy();
    expect(row('2026-10-01').getByText('1,690.28')).toBeTruthy();
    expect(row('2026-10-01').getByText('219,939.51')).toBeTruthy();
    expect(row('2026-10-01').getByText('1,100')).toBeTruthy();
    expect(screen.getByLabelText('Payment 28 · 10/01/2026, Balance €219,939.51')).toBeTruthy();
    // Past, not yet confirmed: ○. Corrected (override 800 €): ✎.
    expect(row('2026-09-01').getByText('○')).toBeTruthy();
    expect(row('2026-11-01').getByText('✎')).toBeTruthy();
    expect(row('2026-11-01').getByText('800')).toBeTruthy();
    expect(row('2026-12-01').queryByText(/[✓○✎]/)).toBeNull();
    expect(row('2026-09-01').queryByText('▶ today')).toBeNull();
  });

  it('paid off before the fixed-rate end: the divider says so', async () => {
    await renderSchedule();
    expect(itemTypes().at(-1)).toBe('divider');
    const divider = within(screen.getByTestId('fixed-end-divider'));
    expect(divider.getByText('Fixed-rate end 06/2034')).toBeTruthy();
    expect(divider.getByText('Paid off before fixed-rate end ✓')).toBeTruthy();
    expect(screen.getByText('✓ confirmed actual · ○ past, not yet confirmed · ✎ corrected · * estimate')).toBeTruthy();
  });

  it('full table from 560 px', async () => {
    await renderSchedule({ width: 560 });
    for (const h of ['No', 'Date', 'Opening', 'Payment', 'Interest', 'Principal', 'Special', 'Balance']) expect(screen.getByText(h)).toBeTruthy();
    expect(row('2026-10-01').getByText('28')).toBeTruthy();
    expect(row('2026-10-01').getByText('10/2026')).toBeTruthy();
    expect(row('2026-10-01').getByText('222,159.58')).toBeTruthy();
    expect(row('2026-10-01').getByText('1,100.00')).toBeTruthy();
    expect(row('2026-09-01').getByText('○')).toBeTruthy();
  });

  it('offer: divider after the last fixed-rate payment, follow-up rows are estimates, no today', async () => {
    await renderSchedule({ loanId: 'b', width: 1000 });
    const types = itemTypes();
    expect(types[120]).toBe('divider');
    expect(types.filter((t) => t === 'divider')).toHaveLength(1);
    expect(screen.getByText('Fixed-rate end 06/2034')).toBeTruthy();
    expect(screen.queryByText('Paid off before fixed-rate end ✓')).toBeNull();
    expect(row('2034-06-01').getByText('06/2034')).toBeTruthy();
    expect(row('2034-07-01').getByText('07/2034*')).toBeTruthy();
    expect(screen.queryByText('▶ today')).toBeNull();
    expect(screen.queryByTestId('jump-today')).toBeNull();
  });

  it('switches granularity and projection through onChangeView', async () => {
    await renderSchedule();
    expect(screen.getByTestId('granularity-monthly').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByTestId('granularity-yearly'));
    expect(onChangeView).toHaveBeenLastCalledWith({ granularity: 'yearly' });
    expect(screen.getByTestId('projection-current').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('projection-originalPlan'));
    expect(onChangeView).toHaveBeenLastCalledWith({ projection: 'originalPlan' });
    await fireEvent.press(screen.getByTestId('projection-withoutSpecial'));
    expect(onChangeView).toHaveBeenLastCalledWith({ projection: 'withoutSpecial' });
  });

  it('offers "Original plan" only with a baseline, and falls back to the current plan', async () => {
    await renderSchedule({ loanId: 'b', projection: 'originalPlan' });
    expect(screen.queryByTestId('projection-originalPlan')).toBeNull();
    expect(screen.getByTestId('projection-current').props.accessibilityState).toEqual({ selected: true });
  });

  it('"without special repayments" keeps past specials of active loans (G10)', async () => {
    await renderSchedule({ projection: 'withoutSpecial', width: 1000 });
    expect(screen.getByTestId('projection-withoutSpecial').props.accessibilityState).toEqual({ selected: true });
    // Specials kept through row 28 (2026-10), none afterwards; 187 payments, payoff 01/2040 (estimate).
    expect(row('2026-10-01').getByText('1,100.00')).toBeTruthy();
    expect(row('2026-11-01').queryByText('✎')).toBeNull();
    expect(row('2026-11-01').getByText('0.00')).toBeTruthy();
    expect(screen.getAllByTestId(/^row-/)).toHaveLength(187);
    expect(row('2040-01-01').getByText('01/2040*')).toBeTruthy();
    expect(screen.getByTestId('fixed-end-divider')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('row-2026-09-01'));
    expect(screen.queryByTestId('confirm-as-planned')).toBeNull();
  });

  it('"original plan" uses the baseline (no corrections)', async () => {
    await renderSchedule({ projection: 'originalPlan', width: 1000 });
    expect(row('2026-11-01').queryByText('✎')).toBeNull();
    expect(row('2026-11-01').getByText('1,100.00')).toBeTruthy();
  });

  it('yearly: one row per year; the fixed-rate end year is split', async () => {
    await renderSchedule({ loanId: 'b', granularity: 'yearly', width: 360 });
    expect(screen.queryByText('Payments')).toBeNull();
    expect(screen.getByTestId('year-2024-full')).toBeTruthy();
    const before = within(screen.getByTestId('year-2034-fixed'));
    expect(before.getByText('Fixed rate')).toBeTruthy();
    const after = within(screen.getByTestId('year-2034-followUp'));
    expect(after.getByText('Follow-up (estimate)')).toBeTruthy();
    expect(after.getByText('2034*')).toBeTruthy();
    const types = itemTypes();
    const fixedIdx = screen.getAllByTestId(/^item-/).findIndex((e) => within(e).queryByTestId('year-2034-fixed'));
    expect(types[fixedIdx + 1]).toBe('divider');
    // Narrow: whole euros.
    expect(within(screen.getByTestId('year-2025-full')).queryByText(/\.\d\d$/)).toBeNull();
  });

  // Regression: a fixed period ending in December splits no year, and the divider was missing.
  it('yearly: divider between years when the fixed-rate period ends in December', async () => {
    const o = offerLoan();
    await seed([{ ...o, params: { ...o.params, payoutDate: '2024-12-15', firstPaymentDate: '2025-01-01', fixedRateMonths: 60 } }]);
    await renderSchedule({ loanId: o.id, granularity: 'yearly' });
    expect(screen.getByTestId('year-2029-full')).toBeTruthy();
    const items = screen.getAllByTestId(/^item-/);
    const idx = items.findIndex((e) => within(e).queryByTestId('year-2029-full'));
    expect(itemTypes()[idx + 1]).toBe('divider');
    expect(within(items[idx + 1]!).getByText('Fixed-rate end 12/2029')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('jump-fixed'));
    expect(mockScrollToIndex).toHaveBeenLastCalledWith(expect.objectContaining({ index: idx + 1 }));
  });

  it('yearly wide shows the payments column and cents', async () => {
    await renderSchedule({ granularity: 'yearly', width: 1000 });
    expect(screen.getByText('Payments')).toBeTruthy();
    const y2025 = within(screen.getByTestId('year-2025-full'));
    expect(y2025.getByText('12')).toBeTruthy();
    expect(y2025.getByText('13,200.00')).toBeTruthy();
    // g8 is paid off before the fixed-rate end: no split year, closing divider only.
    expect(screen.queryByTestId('year-2034-followUp')).toBeNull();
    expect(screen.getByText('Paid off before fixed-rate end ✓')).toBeTruthy();
  });

  it('jump buttons scroll to today, the fixed-rate end and the payoff', async () => {
    await renderSchedule();
    await fireEvent.press(screen.getByTestId('jump-today'));
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 27, animated: true, viewPosition: 0.3 });
    await fireEvent.press(screen.getByTestId('jump-payoff'));
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 116, animated: true, viewPosition: 0.3 });
    await fireEvent.press(screen.getByTestId('jump-fixed'));
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 117, animated: true, viewPosition: 0.3 });
  });

  it('yearly jump to today scrolls to the current year', async () => {
    await renderSchedule({ granularity: 'yearly' });
    await fireEvent.press(screen.getByTestId('jump-today'));
    // 2024, 2025, 2026
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 2, animated: true, viewPosition: 0.3 });
  });

  it('jump to the fixed-rate end of an offer hits the divider', async () => {
    await renderSchedule({ loanId: 'b' });
    await fireEvent.press(screen.getByTestId('jump-fixed'));
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 120, animated: true, viewPosition: 0.3 });
  });

  it('jumps to the date from the URL once rendered', async () => {
    jest.useFakeTimers();
    try {
      await renderSchedule({ date: '2026-11-20' });
      expect(mockScrollToIndex).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(50));
      expect(mockScrollToIndex).toHaveBeenCalledWith({ index: 28, animated: false, viewPosition: 0.3 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('yearly: the date from the URL scrolls to that year', async () => {
    jest.useFakeTimers();
    try {
      await renderSchedule({ loanId: 'b', granularity: 'yearly', date: '2030-05-01' });
      await act(async () => jest.advanceTimersByTime(50));
      // 2024 … 2030, no divider before the fixed-rate end in 2034.
      const idx = screen.getAllByTestId(/^item-/).findIndex((e) => within(e).queryByTestId('year-2030-full'));
      expect(idx).toBe(6);
      expect(mockScrollToIndex).toHaveBeenCalledTimes(1);
      expect(mockScrollToIndex).toHaveBeenCalledWith({ index: 6, animated: false, viewPosition: 0.3 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('a date outside the schedule does not scroll', async () => {
    jest.useFakeTimers();
    try {
      await renderSchedule({ date: '2040-01-01' });
      await act(async () => jest.advanceTimersByTime(100));
      expect(mockScrollToIndex).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('row detail of an unconfirmed special offers "Confirm as planned"', async () => {
    await renderSchedule();
    await fireEvent.press(screen.getByTestId('row-2026-09-01'));
    const sheet = within(screen.getByTestId('row-detail'));
    expect(sheet.getByText('Payment 27 · 09/01/2026')).toBeTruthy();
    expect(sheet.getByLabelText('Opening €224,373.97')).toBeTruthy();
    expect(sheet.getByLabelText('Balance €222,159.58')).toBeTruthy();
    expect(sheet.getByLabelText('Special status not yet confirmed')).toBeTruthy();
    expect(sheet.getByLabelText('Phase Fixed rate')).toBeTruthy();
    expect(sheet.getByLabelText('Actual Yes')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('confirm-as-planned'));
    await waitFor(() => expect(screen.queryByTestId('row-detail')).toBeNull());
    const loan = useAppStore.getState().loans.find((l) => l.id === 'g8')!;
    expect(loan.specialOverrides).toContainEqual(expect.objectContaining({ date: '2026-09-01', kind: 'asPlanned', confirmed: true }));
    expect(row('2026-09-01').getByText('✓')).toBeTruthy();
  });

  it('row detail of a confirmed row has no confirm action and can be closed', async () => {
    const loan = refLoan();
    loan.specialOverrides.push({ id: 'o2', date: '2026-08-01', kind: 'asPlanned', confirmed: true });
    await seed([loan]);
    await renderSchedule();
    expect(row('2026-08-01').getByText('✓')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('row-2026-08-01'));
    expect(within(screen.getByTestId('row-detail')).getByLabelText('Special status confirmed')).toBeTruthy();
    expect(within(screen.getByTestId('row-detail')).getByLabelText('Actual Yes')).toBeTruthy();
    expect(screen.queryByTestId('confirm-as-planned')).toBeNull();
    await fireEvent.press(within(screen.getByTestId('row-detail')).getByLabelText('Close'));
    expect(screen.queryByTestId('row-detail')).toBeNull();
  });

  it('row detail: "Correct" closes the sheet and opens the correction for the row', async () => {
    const onCorrect = jest.fn();
    await renderPanel(<SchedulePanel loanId="g8" granularity="monthly" projection="current" onChangeView={onChangeView} onCorrect={onCorrect} />);
    await fireEvent.press(await screen.findByTestId('row-2034-03-01'));
    // No special in the final payment, but an additional one can still be recorded.
    expect(screen.queryByTestId('confirm-as-planned')).toBeNull();
    await fireEvent.press(screen.getByTestId('correct-row'));
    expect(onCorrect).toHaveBeenCalledWith('2034-03-01');
    expect(screen.queryByTestId('row-detail')).toBeNull();
  });

  it('row detail: no confirm action for offers or other projections', async () => {
    await renderSchedule({ projection: 'originalPlan' });
    await fireEvent.press(screen.getByTestId('row-2026-09-01'));
    expect(screen.queryByTestId('confirm-as-planned')).toBeNull();
  });

  it('row detail: a future planned special of an active loan can be confirmed', async () => {
    await renderSchedule();
    await fireEvent.press(screen.getByTestId('row-2026-12-01'));
    expect(within(screen.getByTestId('row-detail')).getByLabelText('Special status planned')).toBeTruthy();
    expect(within(screen.getByTestId('row-detail')).getByLabelText('Actual No')).toBeTruthy();
    expect(screen.getByTestId('confirm-as-planned')).toBeTruthy();
  });

  it('row detail of an offer without specials', async () => {
    await renderSchedule({ loanId: 'b' });
    await fireEvent.press(screen.getByTestId('row-2040-01-01'));
    const sheet = within(screen.getByTestId('row-detail'));
    expect(sheet.getByLabelText('Phase Follow-up (estimate)')).toBeTruthy();
    expect(sheet.getByLabelText('Special status –')).toBeTruthy();
    expect(screen.queryByTestId('confirm-as-planned')).toBeNull();
  });

  it('unknown loan', async () => {
    await renderSchedule({ loanId: 'nope' });
    expect(screen.getByText('Loan not found.')).toBeTruthy();
  });
});
