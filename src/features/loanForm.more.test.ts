import { defaultSettings, newLoanTemplate, validateLoan, type Loan } from '@alp/core';

import { applyFormPatch, formatMoneyText, formFixedRateEnd, formFromLoan, loanFromForm, newRuleForm, relocalizeForm, useDraftStore, type LoanForm } from './loanForm';

const template = () => newLoanTemplate({ id: 'x', today: '2026-11-02', now: '2026-11-02T00:00:00Z', settings: defaultSettings() });

/** Reference loan of the mockups (§6): term mode, monthly special, helper, follow-up by repayment rate. */
const g8 = (): Loan => ({
  ...template(),
  name: 'DummyBank 10y',
  lender: 'DummyBank',
  notes: 'Main loan',
  status: 'active',
  params: {
    principal: '280000.00',
    nominalRate: '0.0308',
    payoutDate: '2024-06-15',
    firstPaymentDate: '2024-07-01',
    fixedRateMonths: 120,
    payment: { mode: 'term', termMonths: 216 },
    rounding: 'bank',
    financingHelper: { purchasePrice: '320000.00', incidentalCosts: '30000.00', equity: '70000.00' },
  },
  specialRules: [
    { id: 'r1', frequency: 'monthly', amount: '1100.00', start: '2024-07-01' },
    { id: 'r2', frequency: 'yearly', month: 12, amount: '5000.00', start: '2024-12-01', end: '2034-06-01' },
  ],
  followUp: { rate: '0.04', payment: { mode: 'repaymentRate', rate: '0.025' }, keepSpecialRules: false },
});

describe('form round trip', () => {
  it.each(['de', 'en'] as const)('an unchanged form yields the same loan (%s)', (lang) => {
    const loan = g8();
    const form = formFromLoan(loan, lang);
    const { loan: back, parseErrors } = loanFromForm(form);
    expect(parseErrors).toEqual({});
    expect(back).toEqual(loan);
  });

  it('reads the form fields of the reference loan', () => {
    const form = formFromLoan(g8(), 'de');
    expect(form).toMatchObject({
      principal: '280.000,00',
      rate: '3,08',
      mode: 'term',
      termYears: '18',
      initialRepayment: '2',
      amount: '',
      fixedPreset: '120',
      followUpMode: 'repaymentRate',
      followUpRate: '4',
      followUpRepayment: '2,5',
      keepSpecialRules: false,
      helper: { purchasePrice: '320.000,00', incidentalCosts: '30.000,00', equity: '70.000,00' },
      firstPaymentTouched: false,
      contractUnlocked: false,
    });
    expect(form.rules.map((r) => [r.frequency, r.month, r.endFollowsFixed])).toEqual([
      ['monthly', 1, false],
      ['yearly', 12, true], // ends with the fixed-rate period (06/2034)
    ]);
  });

  it('initial repayment mode and a custom fixed period', () => {
    const base = g8();
    const loan: Loan = { ...base, params: { ...base.params, fixedRateMonths: 84, payment: { mode: 'initialRepayment', initialRepaymentRate: '0.025' } } };
    const form = formFromLoan(loan, 'en');
    expect(form).toMatchObject({ fixedPreset: 'custom', fixedMonths: '84', initialRepayment: '2.5', termYears: '25' });
    expect(loanFromForm(form).loan).toEqual(loan);
  });

  it('term years with a fraction map back to whole months', () => {
    const base = g8();
    const loan: Loan = { ...base, params: { ...base.params, payment: { mode: 'term', termMonths: 100 } } };
    const form = formFromLoan(loan, 'de');
    expect(form.termYears).toBe('8,333');
    expect(loanFromForm(form).loan?.params.payment).toEqual({ mode: 'term', termMonths: 100 });
    expect(loanFromForm({ ...form, termYears: '12,5' }).loan?.params.payment).toEqual({ mode: 'term', termMonths: 150 });
  });

  it('a first payment that differs from the default is marked as touched', () => {
    const base = g8();
    expect(formFromLoan({ ...base, params: { ...base.params, firstPaymentDate: '2024-08-01' } }, 'en').firstPaymentTouched).toBe(true);
  });

  it('empty lender and notes become undefined; name is trimmed', () => {
    const form = { ...formFromLoan(g8(), 'en'), name: '  Loan  ', lender: '  ', notes: '' };
    const loan = loanFromForm(form).loan!;
    expect(loan.name).toBe('Loan');
    expect(loan.lender).toBeUndefined();
    expect(loan.notes).toBeUndefined();
  });

  it('keep-payment follow-up has no rate', () => {
    const form = { ...formFromLoan(g8(), 'en'), followUpMode: 'keepPayment' as const };
    expect(loanFromForm(form).loan!.followUp.payment).toEqual({ mode: 'keepPayment' });
  });

  // §5.6 limits only the nominal rate to 3 decimals; other rates may have 4 in percent.
  it('keeps a follow-up rate with 4 decimals in percent unchanged (0.030855)', () => {
    const loan = g8();
    loan.followUp = { ...loan.followUp, rate: '0.030855', payment: { mode: 'repaymentRate', rate: '0.020155' } };
    const back = loanFromForm(formFromLoan(loan, 'en')).loan!;
    expect(back.followUp.rate).toBe('0.030855');
    expect(back.followUp.payment).toEqual({ mode: 'repaymentRate', rate: '0.020155' });
  });
});

describe('parse errors by validation path', () => {
  const base = () => formFromLoan(g8(), 'en');

  it.each<[Partial<LoanForm>, string]>([
    [{ principal: 'abc' }, 'params.principal'],
    [{ rate: '' }, 'params.nominalRate'],
    [{ fixedPreset: 'custom', fixedMonths: 'x' }, 'params.fixedRateMonths'],
    [{ mode: 'term', termYears: '' }, 'params.payment.termMonths'],
    [{ mode: 'term', termYears: 'zz' }, 'params.payment.termMonths'],
    [{ mode: 'initialRepayment', initialRepayment: '?' }, 'params.payment.initialRepaymentRate'],
    [{ mode: 'fixedAmount', amount: '' }, 'params.payment.amount'],
    [{ followUpRate: 'n/a' }, 'followUp.rate'],
    [{ followUpMode: 'repaymentRate', followUpRepayment: '-' }, 'followUp.payment.rate'],
  ])('%o → %s', (patch, path) => {
    const res = loanFromForm({ ...base(), ...patch });
    expect(res.loan).toBeUndefined();
    expect(res.parseErrors).toEqual({ [path]: 'err.number' });
  });

  it('helper and rule amounts', () => {
    const form = base();
    const res = loanFromForm({ ...form, helper: { ...form.helper!, equity: 'x' }, rules: [form.rules[0]!, { ...form.rules[1]!, amount: '' }] });
    expect(res.parseErrors).toEqual({ 'params.financingHelper': 'err.number', 'specialRules.1.amount': 'err.number' });
  });

  it('missing dates are left to validation', () => {
    const { loan } = loanFromForm({ ...base(), payoutDate: undefined, firstPaymentDate: undefined });
    expect(loan!.params.payoutDate).toBe('');
    expect(validateLoan(loan!).some((i) => i.path.startsWith('params.payoutDate') && i.severity === 'error')).toBe(true);
  });

  it('blank helper fields count as 0', () => {
    const form = base();
    const res = loanFromForm({ ...form, helper: { purchasePrice: '300000', incidentalCosts: ' ', equity: '' } });
    expect(res.parseErrors).toEqual({});
    expect(res.loan!.params.financingHelper).toEqual({ purchasePrice: '300000.00', incidentalCosts: '0.00', equity: '0.00' });
  });

  it('a removed helper is not saved', () => {
    expect(loanFromForm({ ...base(), helper: undefined }).loan!.params.financingHelper).toBeUndefined();
  });

  it('a monthly rule has no month and an open rule has no end', () => {
    const form = base();
    const rules = loanFromForm({ ...form, rules: [{ ...form.rules[1]!, frequency: 'monthly', end: undefined }] }).loan!.specialRules;
    expect(rules).toEqual([{ id: 'r2', frequency: 'monthly', amount: '5000.00', start: '2024-12-01' }]);
  });
});

describe('fixed-rate end of the form', () => {
  const form = () => formFromLoan(template(), 'en');
  it('is the last payment of the period', () => {
    expect(formFixedRateEnd(form())).toBe('2036-12-01');
    expect(formFixedRateEnd({ ...form(), fixedPreset: 'custom', fixedMonths: '1' })).toBe('2027-01-01');
  });
  it.each<Partial<LoanForm>>([
    { firstPaymentDate: undefined },
    { firstPaymentDate: '2027-13-01' },
    { fixedPreset: 'custom', fixedMonths: '0' },
    { fixedPreset: 'custom', fixedMonths: '12.5' },
  ])('is undefined while incomplete: %o', (patch) => {
    expect(formFixedRateEnd({ ...form(), ...patch })).toBeUndefined();
  });

  it('a new rule without a first payment has an empty start and no end', () => {
    expect(newRuleForm({ ...form(), firstPaymentDate: undefined }, 'r')).toMatchObject({ start: '', end: undefined });
  });

  it('a patch that leaves the fixed end unchanged keeps the rules array', () => {
    const f = form();
    const withRule = { ...f, rules: [newRuleForm(f, 'r')] };
    expect(applyFormPatch(withRule, { notes: 'x' }).rules).toBe(withRule.rules);
  });

  it('the derived name is limited to 80 characters', () => {
    expect(applyFormPatch(form(), { lender: 'L'.repeat(100) }).name).toHaveLength(80);
  });
});

describe('relocalize', () => {
  it('is a no-op for the same language', () => {
    const form = formFromLoan(g8(), 'en');
    expect(relocalizeForm(form, 'en')).toBe(form);
  });

  it('moves every number field, including helper, term years and rules', () => {
    const form = formFromLoan(g8(), 'de');
    const en = relocalizeForm({ ...form, termYears: '12,5' }, 'en');
    expect(en).toMatchObject({
      principal: '280,000.00',
      termYears: '12.5',
      followUpRepayment: '2.5',
      helper: { purchasePrice: '320,000.00', incidentalCosts: '30,000.00', equity: '70,000.00' },
    });
    expect(en.rules.map((r) => r.amount)).toEqual(['1,100.00', '5,000.00']);
    expect(loanFromForm(en).loan).toEqual(loanFromForm({ ...form, termYears: '12,5' }).loan);
  });

  it('leaves empty and unparsable fields as typed', () => {
    const form = { ...formFromLoan(template(), 'en'), amount: '', termYears: 'x', rate: '?', helper: undefined };
    expect(relocalizeForm(form, 'de')).toMatchObject({ amount: '', termYears: 'x', rate: '?', helper: undefined });
  });
});

describe('stale drafts (§4.12 rule 9)', () => {
  it('builds on the latest stored loan; only form-owned fields come from the form', () => {
    const loan = g8();
    const form = { ...formFromLoan(loan, 'en'), name: 'Renamed', notes: 'New note' };
    const latest: Loan = {
      ...loan,
      specialOverrides: [{ id: 'o1', date: '2026-11-01', kind: 'asPlanned', confirmed: true }],
      notifications: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [3] },
      updatedAt: '2026-11-03T00:00:00Z',
    };
    const built = loanFromForm(form, latest).loan!;
    expect(built).toEqual({ ...latest, name: 'Renamed', notes: 'New note' });
    // Without a newer loan, the draft's own base is used.
    expect(loanFromForm(form).loan).toEqual({ ...loan, name: 'Renamed', notes: 'New note' });
  });
});

describe('formatMoneyText', () => {
  it.each([
    ['250000', 'en', '250,000.00'],
    ['1000,5', 'en', '1,000.50'],
    ['1.000,5', 'de', '1.000,50'],
    ['12x', 'en', '12x'],
    ['', 'en', ''],
  ] as const)('%s (%s) → %s', (text, lang, out) => {
    expect(formatMoneyText(text, lang)).toBe(out);
  });
});

describe('draft store (§4.12 rule 9)', () => {
  it('keeps drafts per key', () => {
    const form = formFromLoan(template(), 'en');
    useDraftStore.getState().set('new', form);
    useDraftStore.getState().set('loan-a', { ...form, name: 'A' });
    expect(useDraftStore.getState().drafts.new).toBe(form);
    expect(useDraftStore.getState().drafts['loan-a']!.name).toBe('A');
    useDraftStore.getState().set('new', undefined);
    expect(useDraftStore.getState().drafts.new).toBeUndefined();
    expect(useDraftStore.getState().drafts['loan-a']).toBeDefined();
  });
});
