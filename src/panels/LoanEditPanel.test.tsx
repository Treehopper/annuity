import type { Loan } from '@alp/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { formFromLoan, useDraftStore } from '@/features/loanForm';
import { useAppStore } from '@/store/appStore';
import { getCore } from '@/composition';
import { offerLoan, refLoan, renderPanel, seed } from '@/test-utils/panelHarness';
import { PanelHost } from '@/ui/layout/PanelHost';

import { LoanEditPanel } from './LoanEditPanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const onSaved = jest.fn();
const onCancel = jest.fn();

beforeEach(async () => {
  onSaved.mockReset();
  onCancel.mockReset();
  await seed();
});

/** Renders the panel inside a fake header that shows the declared chrome actions. */
async function renderEdit(loanId?: string, width = 360) {
  const r = await renderPanel(
    <PanelHost>
      <LoanEditPanel loanId={loanId} onSaved={onSaved} onCancel={onCancel} />
    </PanelHost>,
    { width },
  );
  await screen.findByTestId('field-principal');
  return r;
}

const field = (id: string) => screen.getByTestId(id);
const value = (id: string) => field(id).props.value as string;
const type = (id: string, text: string) => fireEvent.changeText(field(id), text);
const blur = (id: string) => fireEvent(field(id), 'blur');
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
/** Presses a control whose handler waits for the confirm dialog; resolves once the dialog shows. */
const pressAndConfirm = async (id: string, answer: 'confirm-ok' | 'confirm-cancel', expectTitle?: RegExp) => {
  const pending = press(id);
  const dialog = await screen.findByTestId('confirm-dialog');
  if (expectTitle) expect(dialog).toHaveTextContent(expectTitle);
  await press(answer);
  await pending;
  expect(screen.queryByTestId('confirm-dialog')).toBeNull();
};
const selected = (id: string) => screen.getByTestId(id).props.accessibilityState;

describe('new loan (§6.3)', () => {
  it('shows a loading text until the template arrives', async () => {
    let resolve!: (l: Loan) => void;
    const template = jest.spyOn(getCore().loans, 'template').mockReturnValue(new Promise((r) => (resolve = r)));
    await renderPanel(<LoanEditPanel onSaved={onSaved} onCancel={onCancel} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByTestId('field-principal')).toBeNull();
    await act(async () => resolve(offerLoan()));
    expect(screen.getByTestId('field-principal')).toBeTruthy();
    template.mockRestore();
  });

  it('starts from the template: 300,000 €, 3.5 %, 10 years fixed, payment by amount 1,375 €', async () => {
    await renderEdit();
    expect(screen.getByTestId('header-title')).toHaveTextContent('New loan');
    expect(value('field-principal')).toBe('300,000.00');
    expect(value('field-rate')).toBe('3.5');
    expect(selected('fixed-120')).toEqual({ selected: true });
    expect(selected('payment-mode-fixedAmount')).toEqual({ checked: true });
    expect(value('field-amount')).toBe('1,375.00');
    expect(screen.getByTestId('payment-result')).toHaveTextContent('€1,375.00');
    expect(screen.getByText('≙ initial repayment 2.00%')).toBeTruthy();
    expect(screen.getByText(/≙ term \d+ y \d+ mo\. without special repayments/)).toBeTruthy();
    // Planned dates: payout on the 1st of next month, first payment a month later (§5.11).
    expect(value('field-payout')).toBe('11/01/2026');
    expect(value('field-first-payment')).toBe('12/01/2026');
    expect(screen.getByTestId('preview-bar')).toHaveTextContent('Projected payoff 11/2055* · Fixed-rate end €228,284 · Interest €177,593*');
  });

  it('name follows the lender until edited', async () => {
    await renderEdit();
    await type('field-lender', 'ACME Bank');
    expect(value('field-name')).toBe('ACME Bank');
    await type('field-name', 'My offer');
    await type('field-lender', 'ACME Bank AG');
    expect(value('field-name')).toBe('My offer');
  });

  it('shows the name error only after a save attempt, then saves once fixed', async () => {
    await renderEdit();
    expect(screen.queryByText('Please enter a name.')).toBeNull();
    // The preview ignores the missing name.
    expect(screen.queryByText('Complete the highlighted fields to see the projection.')).toBeNull();
    await press('edit-save');
    expect(screen.getByText('Please enter a name.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();

    await type('field-name', '  Bank C 5y  ');
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.any(String), true));
    const id = onSaved.mock.calls[0][0] as string;
    const saved = useAppStore.getState().loans.find((l) => l.id === id)!;
    expect(saved).toMatchObject({ name: 'Bank C 5y', status: 'offer', params: { principal: '300000.00', nominalRate: '0.035' } });
    expect(await getCore().loans.get(id)).toBeTruthy();
    expect(useDraftStore.getState().drafts.new).toBeUndefined();
  });

  it('validates the loan amount (§5.6) and blocks saving', async () => {
    await renderEdit();
    await type('field-name', 'X');
    await type('field-principal', '500');
    expect(screen.getByText('Between 1,000 € and 10,000,000 €.')).toBeTruthy();
    expect(screen.getByText('Complete the highlighted fields to see the projection.')).toBeTruthy();
    await press('edit-save');
    expect(onSaved).not.toHaveBeenCalled();

    await type('field-principal', 'abc');
    expect(screen.getByText('Please enter a number.')).toBeTruthy();
    // Blur leaves unparsable text as typed.
    await blur('field-principal');
    expect(value('field-principal')).toBe('abc');
  });

  it('formats the loan amount on blur', async () => {
    await renderEdit();
    await type('field-principal', '250000');
    await blur('field-principal');
    expect(value('field-principal')).toBe('250,000.00');
  });

  it('the follow-up rate follows the nominal rate while equal', async () => {
    await renderEdit();
    expect(value('field-followup-rate')).toBe('3.5');
    await type('field-rate', '3.2');
    expect(value('field-followup-rate')).toBe('3.2');
    await type('field-followup-rate', '5');
    await type('field-rate', '3.3');
    expect(value('field-followup-rate')).toBe('5');
    await type('field-rate', '25');
    expect(screen.getByText('Between 0 % and 20 %, at most 3 decimals.')).toBeTruthy();
  });

  it('fixed-rate presets and custom months', async () => {
    await renderEdit();
    await press('fixed-60');
    expect(selected('fixed-60')).toEqual({ selected: true });
    expect(selected('fixed-120')).toEqual({ selected: false });
    expect(screen.queryByTestId('field-fixed-months')).toBeNull();
    await press('fixed-custom');
    expect(value('field-fixed-months')).toBe('60');
    await type('field-fixed-months', '1a00');
    expect(value('field-fixed-months')).toBe('100');
    await type('field-fixed-months', '6');
    expect(screen.getByText('Between 12 and 480 months.')).toBeTruthy();
    // Regression: an empty field counted as 0 months and got the range error.
    await type('field-fixed-months', '');
    expect(screen.getByText('Please enter a number.')).toBeTruthy();
    expect(screen.queryByText('Between 12 and 480 months.')).toBeNull();
  });


  it('switches payment modes with matching fields and hints', async () => {
    await renderEdit();
    await press('payment-mode-term');
    expect(value('field-term')).toBe('25');
    expect(screen.queryByTestId('field-amount')).toBeNull();
    expect(screen.getByText(/≙ initial repayment/)).toBeTruthy();
    expect(screen.queryByText(/≙ term/)).toBeNull();
    await type('field-term', '');
    expect(screen.getByText('Please enter a number.')).toBeTruthy();
    expect(screen.queryByTestId('payment-result')).toBeNull();
    await type('field-term', '0.5');
    expect(screen.getByText('Between 1 and 50 years.')).toBeTruthy();
    await type('field-term', '18');
    expect(screen.getByTestId('payment-result')).toBeTruthy();

    await press('payment-mode-initialRepayment');
    expect(value('field-initial-repayment')).toBe('2');
    expect(screen.queryByText(/≙ initial repayment/)).toBeNull();
    expect(screen.getByText(/≙ term/)).toBeTruthy();
    // 300,000 € × (3.5 % + 2 %) / 12
    expect(screen.getByTestId('payment-result')).toHaveTextContent('€1,375.00');
    await type('field-initial-repayment', '0.1');
    expect(screen.getByText('Between 0.5 % and 30 %.')).toBeTruthy();

    await press('payment-mode-fixedAmount');
    await type('field-amount', '500');
    expect(screen.getByText("The payment must exceed the first month's interest.")).toBeTruthy();
  });

  it('first payment follows the payout date until set', async () => {
    await renderEdit();
    await type('field-payout', '01/15/2027');
    await blur('field-payout');
    expect(value('field-payout')).toBe('01/15/2027');
    expect(value('field-first-payment')).toBe('02/01/2027');

    await type('field-first-payment', '03/01/2027');
    await blur('field-first-payment');
    await type('field-payout', '02/10/2027');
    await blur('field-payout');
    expect(value('field-first-payment')).toBe('03/01/2027');

    await type('field-first-payment', '01/01/2027');
    await blur('field-first-payment');
    expect(screen.getByText('On or after the payout date, at most 12 months later.')).toBeTruthy();
  });

  it('adds, edits and removes special repayment rules', async () => {
    await renderEdit();
    await press('add-rule');
    const rule = within(screen.getByTestId('rule-0'));
    // Yearly in January, from the first payment to the fixed-rate end (§6.3).
    expect(selected('rule-0-frequency-yearly')).toEqual({ checked: true });
    expect(rule.getByText('Month')).toBeTruthy();
    expect(rule.getByDisplayValue('12/01/2026')).toBeTruthy();
    expect(rule.getByDisplayValue('11/01/2036')).toBeTruthy();
    // Empty amount is not a number yet.
    expect(rule.getByText('Please enter a number.')).toBeTruthy();
    await type('rule-0-amount', '0');
    expect(rule.getByText('Amount must be greater than 0.')).toBeTruthy();
    await type('rule-0-amount', '5000');
    expect(rule.queryByText('Amount must be greater than 0.')).toBeNull();

    // Pick a month.
    await fireEvent.press(rule.getByText('Jun'));
    expect(useDraftStore.getState().drafts.new!.rules[0]!.month).toBe(6);

    // The end follows the fixed-rate end while untouched.
    await press('fixed-60');
    expect(rule.getByDisplayValue('11/01/2031')).toBeTruthy();

    // Setting the end detaches it.
    const until = () => rule.getByLabelText('Until');
    await fireEvent.changeText(until(), '06/01/2030');
    await fireEvent(until(), 'blur');
    await press('fixed-180');
    expect(until().props.value).toBe('06/01/2030');

    // End before start.
    await fireEvent.changeText(until(), '01/01/2026');
    await fireEvent(until(), 'blur');
    expect(rule.getByText('End must not be before start.')).toBeTruthy();

    // Invalid text reverts to the stored date.
    await fireEvent.changeText(until(), '13/45/2026');
    await fireEvent(until(), 'blur');
    expect(until().props.value).toBe('01/01/2026');

    // Clearing the optional end makes it open-ended.
    await fireEvent.changeText(until(), '');
    await fireEvent(until(), 'blur');
    expect(until().props.value).toBe('');
    expect(rule.getByText('open')).toBeTruthy();
    expect(useDraftStore.getState().drafts.new!.rules[0]!.end).toBeUndefined();

    // Clearing the required start is ignored.
    await fireEvent.changeText(rule.getByLabelText('From'), '');
    await fireEvent(rule.getByLabelText('From'), 'blur');
    expect(rule.getByLabelText('From').props.value).toBe('12/01/2026');

    await press('rule-0-frequency-monthly');
    expect(rule.queryByText('Month')).toBeNull();

    await press('add-rule');
    expect(screen.getByTestId('rule-1')).toBeTruthy();
    await fireEvent.press(within(screen.getByTestId('rule-0')).getByLabelText('Remove rule'));
    expect(screen.queryByTestId('rule-1')).toBeNull();
    expect(useDraftStore.getState().drafts.new!.rules).toHaveLength(1);
  });

  it('follow-up assumption: repayment rate mode and special rules toggle', async () => {
    await renderEdit();
    await press('followup-mode-repaymentRate');
    const repay = screen.getAllByLabelText('Repayment rate').find((e) => e.props.value !== undefined)!;
    expect(repay.props.value).toBe('2');
    await fireEvent.changeText(repay, '40');
    // Shown once, under the field.
    expect(screen.getAllByText('Between 0.5 % and 30 %.')).toHaveLength(1);
    await fireEvent.changeText(repay, '3');
    await type('field-followup-rate', '30');
    expect(screen.getByText('Between 0 % and 20 %.')).toBeTruthy();

    const toggle = screen.getByLabelText('Continue special repayment rules');
    expect(toggle.props.value).toBe(true);
    await fireEvent(toggle, 'valueChange', false);
    expect(screen.getByLabelText('Continue special repayment rules').props.value).toBe(false);

    await press('rounding-spreadsheet');
    expect(selected('rounding-spreadsheet')).toEqual({ checked: true });
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'call back');
    expect(useDraftStore.getState().drafts.new).toMatchObject({ followUpMode: 'repaymentRate', followUpRepayment: '3', keepSpecialRules: false, rounding: 'spreadsheet', notes: 'call back' });
  });

  it('financing helper derives the loan amount (§6.4)', async () => {
    await renderEdit();
    await press('open-helper');
    expect(screen.getByTestId('helper-sheet')).toBeTruthy();
    expect(screen.getByTestId('helper-result')).toHaveTextContent('€0.00');
    expect(screen.getByTestId('helper-apply').props.accessibilityState).toEqual({ disabled: true });

    await type('helper-price', '320000');
    await type('helper-costs', '20,000');
    await type('helper-equity', '400000');
    expect(screen.getByText('Equity must be less than price plus costs.')).toBeTruthy();
    await type('helper-equity', '-5');
    expect(screen.getByText('Values must not be negative.')).toBeTruthy();
    expect(screen.getByTestId('helper-result')).toHaveTextContent('–');
    await type('helper-equity', 'x');
    expect(screen.getByText('Values must not be negative.')).toBeTruthy();
    await type('helper-equity', '60000');
    expect(screen.getByTestId('helper-result')).toHaveTextContent('€280,000.00');
    await press('helper-apply');
    expect(screen.queryByTestId('helper-sheet')).toBeNull();
    expect(value('field-principal')).toBe('280,000.00');

    // Reopening starts from the stored helper values, formatted on apply.
    await press('open-helper');
    expect(value('helper-price')).toBe('320,000.00');
    await fireEvent.press(within(screen.getByTestId('helper-sheet')).getByLabelText('Close'));
    expect(screen.queryByTestId('helper-sheet')).toBeNull();
  });

  it('financing helper: blank fields count as 0 and the loan saves (§6.4)', async () => {
    await renderEdit();
    await type('field-name', 'Helper');
    await press('open-helper');
    await type('helper-price', '320000');
    await type('helper-costs', '20000');
    await press('helper-apply');
    expect(value('field-principal')).toBe('340,000.00');
    expect(useDraftStore.getState().drafts.new!.helper).toEqual({ purchasePrice: '320,000.00', incidentalCosts: '20,000.00', equity: '0.00' });

    // Reopening: Apply stays possible.
    await press('open-helper');
    expect(screen.getByTestId('helper-apply').props.accessibilityState).toEqual({ disabled: false });
    await fireEvent.press(within(screen.getByTestId('helper-sheet')).getByLabelText('Close'));

    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const saved = useAppStore.getState().loans.find((l) => l.id === onSaved.mock.calls[0][0])!;
    expect(saved.params).toMatchObject({ principal: '340000.00', financingHelper: { purchasePrice: '320000.00', incidentalCosts: '20000.00', equity: '0.00' } });
  });

  it('financing helper ignores errors in other fields', async () => {
    await renderEdit();
    await type('field-amount', '');
    expect(screen.getByText('Please enter a number.')).toBeTruthy();
    await press('open-helper');
    await type('helper-price', '300000');
    await type('helper-equity', '50000');
    expect(screen.getByTestId('helper-result')).toHaveTextContent('€250,000.00');
    expect(screen.queryByText('Values must not be negative.')).toBeNull();
    expect(screen.getByTestId('helper-apply').props.accessibilityState).toEqual({ disabled: false });
    // Formatted on blur; unparsable text stays as typed.
    await blur('helper-price');
    expect(value('helper-price')).toBe('300,000.00');
    await type('helper-costs', 'x');
    await blur('helper-costs');
    expect(value('helper-costs')).toBe('x');
    await type('helper-costs', '1000,5');
    await blur('helper-costs');
    expect(value('helper-costs')).toBe('1,000.50');
    await blur('helper-equity');
    expect(value('helper-equity')).toBe('50,000.00');
  });

  it('shows an unparsable stored helper value under the loan amount', async () => {
    const draft = formFromLoan({ ...offerLoan(), params: { ...offerLoan().params, financingHelper: { purchasePrice: '300000.00', incidentalCosts: '0.00', equity: '20000.00' } } }, 'en');
    useDraftStore.getState().set('b', { ...draft, helper: { ...draft.helper!, equity: 'x' } });
    await renderEdit('b');
    expect(screen.getByText('Please enter a number.')).toBeTruthy();
  });

  it('formats payment and rule amounts on blur (§6.3)', async () => {
    await renderEdit();
    await type('field-amount', '1500');
    await blur('field-amount');
    expect(value('field-amount')).toBe('1,500.00');
    await type('field-amount', '15x');
    await blur('field-amount');
    expect(value('field-amount')).toBe('15x');
    await press('add-rule');
    await type('rule-0-amount', '5000');
    await blur('rule-0-amount');
    expect(value('rule-0-amount')).toBe('5,000.00');
    // Already formatted: blur changes nothing.
    await blur('rule-0-amount');
    expect(value('rule-0-amount')).toBe('5,000.00');
  });

  it('keeps the draft across a remount (§4.12 rule 9)', async () => {
    const r = await renderEdit();
    await type('field-lender', 'Draft Bank');
    await r.unmount();
    await renderEdit();
    expect(value('field-lender')).toBe('Draft Bank');
  });
});


describe('cancel', () => {
  it('without changes cancels right away', async () => {
    await renderEdit('b');
    await press('edit-cancel');
    expect(onCancel).toHaveBeenCalled();
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
  });

  it('with changes asks first; "Cancel" keeps editing, "Discard" drops the draft', async () => {
    await renderEdit('b');
    await type('field-name', 'Renamed');
    await pressAndConfirm('edit-cancel', 'confirm-cancel', /Discard changes\?/);
    expect(onCancel).not.toHaveBeenCalled();
    expect(value('field-name')).toBe('Renamed');

    await pressAndConfirm('edit-cancel', 'confirm-ok');
    expect(onCancel).toHaveBeenCalled();
    expect(useDraftStore.getState().drafts.b).toBeUndefined();
  });

  it('a draft edited before a remount still asks before discarding', async () => {
    const r = await renderEdit('b');
    await type('field-name', 'Renamed');
    await r.unmount();
    await renderEdit('b');
    expect(value('field-name')).toBe('Renamed');
    await pressAndConfirm('edit-cancel', 'confirm-ok', /Discard changes\?/);
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('existing loans', () => {
  it('edits an offer and saves in place', async () => {
    await renderEdit('b', 1000);
    expect(screen.getByTestId('header-title')).toHaveTextContent('Edit loan');
    expect(selected('payment-mode-term')).toEqual({ checked: true });
    expect(value('field-term')).toBe('18');
    await type('field-rate', '3.32');
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('b', false));
    expect(useAppStore.getState().loans.find((l) => l.id === 'b')!.params.nominalRate).toBe('0.0332');
  });

  it('active loan: contract data locked, other sections editable', async () => {
    await renderEdit('g8');
    expect(field('field-principal').props.editable).toBe(false);
    expect(field('field-rate').props.editable).toBe(false);
    expect(field('field-term').props.editable).toBe(false);
    expect(field('field-payout').props.editable).toBe(false);
    expect(screen.getByLabelText('Derive from price & equity').props.accessibilityState).toMatchObject({ disabled: true });
    // Locked presets and modes ignore taps.
    await press('fixed-60');
    expect(selected('fixed-120')).toEqual({ selected: true });
    await press('payment-mode-fixedAmount');
    expect(selected('payment-mode-term')).toEqual({ checked: true });
    await press('rounding-spreadsheet');
    expect(selected('rounding-bank')).toEqual({ checked: true });
    // Special repayments stay editable.
    expect(field('rule-0-amount').props.editable).not.toBe(false);
    expect(screen.getByTestId('add-rule')).toBeTruthy();

    await type('field-name', 'DummyBank (renamed)');
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('g8', false));
    const saved = useAppStore.getState().loans.find((l) => l.id === 'g8')!;
    expect(saved.name).toBe('DummyBank (renamed)');
    expect(saved.baseline!.createdAt).toBe('2024-06-10T07:30:00Z');
  });

  it('active loan: unlocking contract data and saving re-baselines', async () => {
    await renderEdit('g8');
    await pressAndConfirm('unlock-contract', 'confirm-cancel', /Edit contract data\?/);
    expect(field('field-principal').props.editable).toBe(false);

    await pressAndConfirm('unlock-contract', 'confirm-ok');
    expect(screen.queryByText('Contract data is locked for active loans.')).toBeNull();
    expect(field('field-principal').props.editable).not.toBe(false);
    await type('field-principal', '270000');
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('g8', false));
    const saved = useAppStore.getState().loans.find((l) => l.id === 'g8')!;
    expect(saved.params.principal).toBe('270000.00');
    expect(saved.baseline!.params.principal).toBe('270000.00');
    expect(saved.status).toBe('active');
  });

  it('a save rejected by the core keeps the form open', async () => {
    const { store } = await seed();
    await renderEdit('b');
    // E.g. deleted in another tab meanwhile.
    await store.loans.delete('b');
    await press('edit-save');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-principal')).toBeTruthy();
    expect(screen.getByTestId('edit-save').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('shows save errors that are not tied to a field, until the next edit', async () => {
    const { store } = await seed();
    await renderEdit('b');
    await store.loans.delete('b');
    await press('edit-save');
    expect(screen.getByTestId('save-error')).toHaveTextContent('Loan not found.');
    await type('field-name', 'Renamed');
    expect(screen.queryByTestId('save-error')).toBeNull();
    await press('edit-save');
    expect(screen.getByTestId('save-error')).toHaveTextContent('Loan not found.');
  });

  it('a save that throws shows an error and allows retrying', async () => {
    await renderEdit('b');
    const update = jest.spyOn(getCore().loans, 'update').mockRejectedValueOnce(new Error('disk full'));
    await press('edit-save');
    expect(screen.getByTestId('save-error')).toHaveTextContent('Could not save. Please try again.');
    expect(screen.getByTestId('edit-save').props.accessibilityState).toMatchObject({ disabled: false });
    expect(onSaved).not.toHaveBeenCalled();
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('b', false));
    update.mockRestore();
  });

  it('saving a draft that outlived other changes keeps them (§4.12 rule 9)', async () => {
    const r = await renderEdit('g8');
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'x');
    await r.unmount();
    // Meanwhile, elsewhere: a payment confirmed as planned and notifications changed.
    const confirmed = await act(() => useAppStore.getState().confirmAsPlanned('g8', '2026-10-01'));
    expect(confirmed.ok).toBe(true);
    const afterConfirm = useAppStore.getState().loans.find((l) => l.id === 'g8')!;
    expect(afterConfirm.specialOverrides).toHaveLength(2);
    await act(() => useAppStore.getState().saveLoan({ ...afterConfirm, notifications: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [3] } }));

    await renderEdit('g8');
    await type('field-name', 'Renamed');
    await press('edit-save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('g8', false));
    const saved = await getCore().loans.get('g8');
    expect(saved).toMatchObject({ name: 'Renamed', notes: 'x', notifications: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [3] } });
    expect(saved!.specialOverrides).toEqual(afterConfirm.specialOverrides);
  });

  it('shows the follow-up payment error under the mode switch', async () => {
    // Keeping a payment of 1,000 € at a 20 % follow-up rate doesn't cover the interest.
    await seed([{ ...offerLoan(), params: { ...offerLoan().params, payment: { mode: 'fixedAmount', amount: '1000.00' }, nominalRate: '0.01' }, followUp: { rate: '0.2', payment: { mode: 'keepPayment' }, keepSpecialRules: true } }]);
    await renderEdit('b');
    expect(screen.getAllByText('The follow-up payment does not cover the interest.')).toHaveLength(1);
  });

  it('closed loan: read-only except name, lender and notes', async () => {
    await seed([{ ...refLoan(), status: 'closed' }, offerLoan()]);
    await renderEdit('g8');
    expect(screen.queryByTestId('unlock-contract')).toBeNull();
    expect(screen.queryByTestId('add-rule')).toBeNull();
    expect(field('field-principal').props.editable).toBe(false);
    expect(field('rule-0-amount').props.editable).toBe(false);
    expect(field('field-followup-rate').props.editable).toBe(false);
    expect(screen.getByLabelText('Remove rule').props.accessibilityState).toMatchObject({ disabled: true });
    await press('rule-0-frequency-yearly');
    expect(selected('rule-0-frequency-monthly')).toEqual({ checked: true });
    await press('followup-mode-repaymentRate');
    expect(selected('followup-mode-keepPayment')).toEqual({ checked: true });
    const toggle = screen.getByLabelText('Continue special repayment rules');
    await fireEvent(toggle, 'valueChange', false);
    expect(screen.getByLabelText('Continue special repayment rules').props.value).toBe(true);
    expect(field('field-name').props.editable).not.toBe(false);
    expect(field('field-lender').props.editable).not.toBe(false);
  });

  it('closed loan: locked yearly rule month picker ignores taps', async () => {
    const closed = { ...refLoan(), status: 'closed' as const, specialRules: [{ id: 'r1', frequency: 'yearly' as const, month: 3, amount: '5000.00', start: '2024-07-01' }] };
    await seed([closed]);
    await renderEdit('g8');
    await fireEvent.press(screen.getByText('Jun'));
    expect(useDraftStore.getState().drafts.g8!.rules[0]!.month).toBe(3);
  });
});
