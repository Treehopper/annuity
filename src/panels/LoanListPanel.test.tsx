import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { getCore } from '@/composition';
import { useAppStore } from '@/store/appStore';
import { mockMeasureInWindow, offerLoan, refLoan, renderPanel, seed, testSettings } from '@/test-utils/panelHarness';
import { PanelHost } from '@/ui/layout/PanelHost';

import { LoanListPanel } from './LoanListPanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const onSelectLoan = jest.fn();
const onCreateLoan = jest.fn();
const onDuplicated = jest.fn();
const onDeleted = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  mockMeasureInWindow();
  await seed();
});

const renderList = (selectedId?: string, width = 360) =>
  renderPanel(
    <PanelHost>
      <LoanListPanel selectedId={selectedId} onSelectLoan={onSelectLoan} onCreateLoan={onCreateLoan} onDuplicated={onDuplicated} onDeleted={onDeleted} />
    </PanelHost>,
    { width },
  );

const cardOrder = () => screen.getAllByTestId(/^loan-card-/).map((e) => (e.props.testID as string).replace('loan-card-', ''));
const card = (name: string) => within(screen.getByTestId(`loan-card-${name}`));

describe('LoanListPanel (§6.2)', () => {
  it('empty state offers to create the first loan', async () => {
    await seed([]);
    await renderList();
    expect(screen.getByTestId('empty-state')).toBeTruthy();
    expect(screen.getByText('¤', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('Plan your first loan')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('create-first-loan'));
    expect(onCreateLoan).toHaveBeenCalledTimes(1);
  });

  it('declares the title and a primary "New loan" action', async () => {
    await renderList();
    expect(screen.getByTestId('header-title')).toHaveTextContent('Loans');
    await fireEvent.press(screen.getByTestId('new-loan'));
    expect(onCreateLoan).toHaveBeenCalledTimes(1);
  });

  it('cards show the mockup figures', async () => {
    await renderList();
    const g8 = card('DummyBank 10y');
    expect(g8.getByText('Active')).toBeTruthy();
    expect(g8.getByText('3.08%')).toBeTruthy();
    expect(g8.getByText('Payment €1,690.28 + €1,100.00')).toBeTruthy();
    expect(g8.getByText('Fixed-rate end 06/2034:')).toBeTruthy();
    expect(g8.getByText(/€0 ✓/)).toBeTruthy();
    expect(g8.getByText('Projected payoff 03/2034')).toBeTruthy();
    expect(g8.getByText('117 mo.')).toBeTruthy();

    const b = card('Bank B 10y');
    expect(b.getByText('Offer')).toBeTruthy();
    expect(b.getByText('Payment €1,690.28')).toBeTruthy();
    // 18-year term: balance left at the fixed-rate end, payoff is an estimate.
    expect(b.queryByText(/✓/)).toBeNull();
    // Golden test G3 (§5.7).
    expect(b.getByText('€143,660')).toBeTruthy();
    expect(b.getByText('Projected payoff 07/2042 (est.)')).toBeTruthy();
    expect(b.getByText('217 mo.')).toBeTruthy();
  });

  it('tapping a card selects it; the selected card is outlined', async () => {
    await renderList('b');
    await fireEvent.press(screen.getByTestId('loan-card-DummyBank 10y'));
    expect(onSelectLoan).toHaveBeenCalledWith('g8');
    const style = (name: string): ViewStyle => {
      const inner = screen.getByTestId(`loan-card-${name}`).children[0];
      return StyleSheet.flatten(typeof inner === 'object' ? (inner.props.style as StyleProp<ViewStyle>) : undefined) ?? {};
    };
    expect(style('Bank B 10y')).toMatchObject({ borderWidth: 2 });
    expect(style('DummyBank 10y').borderWidth).not.toBe(2);
  });

  // Regression: the ⋯ button was nested inside the card button (unreachable for screen readers).
  it('the card menu is not nested inside the card button', async () => {
    await renderList();
    const card = screen.getByTestId('loan-card-DummyBank 10y');
    expect(within(card).queryByTestId('card-menu-DummyBank 10y')).toBeNull();
    expect(screen.getByTestId('card-menu-DummyBank 10y')).toBeTruthy();
  });

  it('sorts by earliest payoff and toggles the direction (persisted)', async () => {
    await renderList();
    expect(screen.getByTestId('sort-button')).toHaveTextContent('Sort:Earliest payoff ▾');
    expect(cardOrder()).toEqual(['DummyBank 10y', 'Bank B 10y']);
    expect(screen.getByLabelText('Toggle sort direction (ascending)')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sort-direction'));
    await waitFor(() => expect(cardOrder()).toEqual(['Bank B 10y', 'DummyBank 10y']));
    expect(screen.getByLabelText('Toggle sort direction (descending)')).toBeTruthy();
    expect((await getCore().settings.get()).overviewSort).toEqual({ key: 'payoffDate', direction: 'desc' });
    await fireEvent.press(screen.getByTestId('sort-direction'));
    await waitFor(() => expect(useAppStore.getState().settings!.overviewSort.direction).toBe('asc'));
  });

  it('sort sheet lists the six keys and emphasizes the active one', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('sort-button'));
    const sheet = within(screen.getByTestId('sort-sheet'));
    for (const label of [
      'Lowest interest rate',
      'Earliest payoff',
      'Lowest total interest',
      'Lowest balance at fixed-rate end',
      'Lowest payment',
      'Lowest avg. monthly outlay',
    ])
      expect(sheet.getByText(label)).toBeTruthy();
    expect(screen.getByTestId('sort-payoffDate').props.accessibilityState).toEqual({ checked: true });

    await fireEvent.press(screen.getByTestId('sort-totalInterest'));
    await waitFor(() => expect(useAppStore.getState().settings!.overviewSort.key).toBe('totalInterest'));
    expect(screen.queryByTestId('sort-sheet')).toBeNull();
    expect(screen.getByTestId('sort-button')).toHaveTextContent('Sort:Lowest total interest ▾');
    expect(card('DummyBank 10y').getByText('Total interest €44,252.19')).toBeTruthy();
    expect(card('Bank B 10y').getByText('Total interest €85,101.79*')).toBeTruthy();
    // Less interest thanks to the special repayments.
    expect(cardOrder()).toEqual(['DummyBank 10y', 'Bank B 10y']);

    await fireEvent.press(screen.getByTestId('sort-button'));
    await fireEvent.press(screen.getByTestId('sort-monthlyOutlay'));
    await waitFor(() => expect(screen.getByTestId('sort-button')).toHaveTextContent(/Lowest avg. monthly outlay/));
    expect(card('DummyBank 10y').getByText('Avg. monthly outlay €2,790.28')).toBeTruthy();
    expect(cardOrder()).toEqual(['Bank B 10y', 'DummyBank 10y']);
  });

  it('closing the sort sheet keeps the sort', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('sort-button'));
    await fireEvent.press(within(screen.getByTestId('sort-sheet')).getByLabelText('Close'));
    expect(screen.queryByTestId('sort-sheet')).toBeNull();
    expect(useAppStore.getState().settings!.overviewSort.key).toBe('payoffDate');
  });

  it('filters by status', async () => {
    await seed([refLoan(), offerLoan(), { ...refLoan(), id: 'c', name: 'Old loan', status: 'closed' }], testSettings());
    await renderList();
    expect(cardOrder()).toHaveLength(3);
    expect(screen.getByTestId('filter-all').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('filter-offer'));
    await waitFor(() => expect(cardOrder()).toEqual(['Bank B 10y']));
    expect(screen.getByTestId('filter-offer').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('filter-closed'));
    await waitFor(() => expect(cardOrder()).toEqual(['Old loan']));
    await fireEvent.press(screen.getByTestId('filter-active'));
    await waitFor(() => expect(cardOrder()).toEqual(['DummyBank 10y']));
    expect((await getCore().settings.get()).overviewFilter).toBe('active');
  });

  it('shows a hint when no loan matches the filter', async () => {
    await seed([refLoan(), offerLoan()], testSettings({ overviewFilter: 'closed' }));
    await renderList();
    expect(screen.getByText('No loans match this filter.')).toBeTruthy();
  });

  it('card menu duplicates a loan', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('card-menu-Bank B 10y'));
    await fireEvent.press(screen.getByTestId('menu-duplicate'));
    await waitFor(() => expect(onDuplicated).toHaveBeenCalled());
    const id = onDuplicated.mock.calls[0][0] as string;
    expect(useAppStore.getState().loans.find((l) => l.id === id)).toMatchObject({ name: 'Bank B 10y (copy)', status: 'offer' });
    expect(screen.getByTestId('loan-card-Bank B 10y (copy)')).toBeTruthy();
  });

  it('card menu deletes after confirmation', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('card-menu-Bank B 10y'));
    expect(screen.getByTestId('menu-delete')).toBeTruthy();
    let pending = fireEvent.press(screen.getByTestId('menu-delete'));
    expect(await screen.findByTestId('confirm-dialog')).toHaveTextContent(/Delete “Bank B 10y”\?/);
    await fireEvent.press(screen.getByTestId('confirm-cancel'));
    await pending;
    expect(useAppStore.getState().loans).toHaveLength(2);
    expect(onDeleted).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('card-menu-Bank B 10y'));
    pending = fireEvent.press(screen.getByTestId('menu-delete'));
    await screen.findByTestId('confirm-dialog');
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await pending;
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().loans.map((l) => l.id)).toEqual(['g8']);
    expect(useAppStore.getState().lastDeleted?.id).toBe('b');
    expect(await getCore().loans.get('b')).toBeUndefined();
    expect(screen.queryByTestId('loan-card-Bank B 10y')).toBeNull();
  });

  it('tapping outside an open card menu closes it', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('card-menu-DummyBank 10y'));
    expect(screen.getByTestId('menu-duplicate')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Close'));
    expect(screen.queryByTestId('menu-duplicate')).toBeNull();
  });
});
