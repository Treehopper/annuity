import { hasErrors, validateLoan, type Loan } from '../src';
import { loan, monthly1100 } from './fixtures';

const keys = (l: Parameters<typeof validateLoan>[0]) => validateLoan(l).map((i) => i.messageKey);

describe('validation (§5.6)', () => {
  it('accepts the reference loan', () => {
    expect(keys(loan({}, { rules: [monthly1100] }))).toEqual([]);
  });
  it('ranges', () => {
    expect(keys(loan({ nominalRate: '0.21' }))).toContain('err.rate.range');
    expect(keys(loan({ nominalRate: '0.030851' }))).toContain('err.rate.range'); // 4 decimals in percent
    expect(keys(loan({ fixedRateMonths: 6 }))).toContain('err.fixed.range');
    expect(keys(loan({ payment: { mode: 'term', termMonths: 601 } }))).toContain('err.term.range');
    expect(keys(loan({ payment: { mode: 'initialRepayment', initialRepaymentRate: '0.001' } }))).toContain('err.repayment.range');
    expect(keys(loan({ firstPaymentDate: '2024-06-01' }))).toContain('err.firstPayment.range');
    expect(keys(loan({ firstPaymentDate: '2025-07-01' }))).toContain('err.firstPayment.range');
  });
  it('fixed amount must exceed first-month interest', () => {
    expect(keys(loan({ payment: { mode: 'fixedAmount', amount: '718.67' } }))).toContain('err.payment.belowInterest');
    expect(keys(loan({ payment: { mode: 'fixedAmount', amount: '1500.00' } }))).toEqual([]);
  });
  it('helper', () => {
    expect(
      keys(loan({ financingHelper: { purchasePrice: '100000.00', incidentalCosts: '0.00', equity: '100000.00' } })),
    ).toContain('err.helper.equityTooHigh');
  });
  it('overrides', () => {
    const l = loan({}, {
      overrides: [
        { id: 'a', date: '2025-01-01', kind: 'changed', confirmed: false },
        { id: 'b', date: '2025-01-01', kind: 'skipped', confirmed: false },
        { id: 'c', date: '2099-01-01', kind: 'skipped', confirmed: false },
      ],
    });
    expect(keys(l)).toEqual(expect.arrayContaining(['err.override.amount', 'err.override.duplicate']));
  });
  it('orphaned overrides are warnings', () => {
    const issues = validateLoan(loan({}, { overrides: [{ id: 'c', date: '2099-01-01', kind: 'skipped', confirmed: false }] }));
    expect(issues).toEqual([expect.objectContaining({ messageKey: 'warn.override.orphaned', severity: 'warning' })]);
  });
  it('follow-up payment must cover interest', () => {
    const l = loan({ fixedRateMonths: 60 });
    l.followUp = { rate: '0.2', payment: { mode: 'keepPayment' }, keepSpecialRules: true };
    expect(keys(l)).toContain('err.followUp.belowInterest');
  });
  it('notification prefs', () => {
    const l = loan();
    l.notifications = { monthlyBreakdown: true, specialReminderDaysBefore: 31, fixedRateEndMonthsBefore: [12, 12] };
    expect(keys(l)).toEqual(['err.notify.days', 'err.notify.months']);
  });
});

describe('validation boundaries and remaining rules (§5.6)', () => {
  const ok = (l: Parameters<typeof validateLoan>[0]) => expect(validateLoan(l).filter((i) => i.severity === 'error')).toEqual([]);

  it('name and notes length', () => {
    expect(keys(loan({}, { name: 'x'.repeat(81) }))).toEqual(['err.name.length']);
    ok(loan({}, { name: `  ${'x'.repeat(80)}  ` }));
    expect(keys(loan({}, { notes: 'n'.repeat(2001) }))).toEqual(['err.note.length']);
    ok(loan({}, { notes: 'n'.repeat(2000) }));
  });

  it('principal: canonical money within 1,000 … 10,000,000', () => {
    expect(keys(loan({ principal: '1000' }))).toContain('err.principal.range');
    expect(keys(loan({ principal: '999.99' }))).toContain('err.principal.range');
    expect(keys(loan({ principal: '10000000.01' }))).toContain('err.principal.range');
    ok(loan({ principal: '1000.00' }));
    ok(loan({ principal: '10000000.00' }));
  });

  it('nominal rate: 0 … 20 %, canonical', () => {
    expect(keys(loan({ nominalRate: '3.08%' }))).toContain('err.rate.range');
    expect(keys(loan({ nominalRate: '-0.01' }))).toContain('err.rate.range');
    ok(loan({ nominalRate: '0' }));
    ok(loan({ nominalRate: '0.2' }));
    ok(loan({ nominalRate: '0.03085' })); // 3.085 % has 3 decimals
  });

  it('fixed-rate period: integer 12 … 480', () => {
    expect(keys(loan({ fixedRateMonths: 12.5 }))).toContain('err.fixed.range');
    expect(keys(loan({ fixedRateMonths: 481 }))).toContain('err.fixed.range');
    ok(loan({ fixedRateMonths: 12 }));
    ok(loan({ fixedRateMonths: 480 }));
  });

  it('payout and first payment dates', () => {
    expect(keys(loan({ payoutDate: '' }))).toEqual(['err.payout.required']);
    expect(keys(loan({ payoutDate: '2024-02-30' }))).toEqual(['err.payout.required']);
    expect(keys(loan({ payoutDate: '', firstPaymentDate: 'x' }))).toEqual(['err.payout.required', 'err.firstPayment.range']);
    expect(keys(loan({ firstPaymentDate: '2024-07-32' }))).toEqual(['err.firstPayment.range']);
    ok(loan({ firstPaymentDate: '2024-06-15' })); // = payout
    ok(loan({ firstPaymentDate: '2025-06-15' })); // = payout + 12 months
  });

  it('initial repayment rate: 0.5 … 30 %', () => {
    const ir = (t: string) => loan({ payment: { mode: 'initialRepayment', initialRepaymentRate: t } });
    ok(ir('0.005'));
    ok(ir('0.3'));
    expect(keys(ir('0.31'))).toEqual(['err.repayment.range']);
    expect(keys(ir('2%'))).toEqual(['err.repayment.range']);
  });

  it('term: integer 12 … 600', () => {
    expect(keys(loan({ payment: { mode: 'term', termMonths: 11 } }))).toEqual(['err.term.range']);
    expect(keys(loan({ payment: { mode: 'term', termMonths: 100.5 } }))).toEqual(['err.term.range']);
    ok(loan({ payment: { mode: 'term', termMonths: 12 } }));
  });

  it('fixed amount: canonical money, strictly above the first interest', () => {
    expect(keys(loan({ payment: { mode: 'fixedAmount', amount: '1500' } }))).toEqual(['err.payment.belowInterest']);
    const issue = validateLoan(loan({ payment: { mode: 'fixedAmount', amount: '718.67' } }))[0];
    expect(issue).toEqual({ path: 'params.payment.amount', messageKey: 'err.payment.belowInterest', params: { interest: '718.67' }, severity: 'error' });
    ok(loan({ payment: { mode: 'fixedAmount', amount: '718.68' } }));
    // Not compared when the principal itself is invalid: only the principal error is reported.
    expect(keys(loan({ principal: '1.00', payment: { mode: 'fixedAmount', amount: '0.01' } }))).toEqual(['err.principal.range']);
  });

  it('financing helper fields must be non-negative money', () => {
    const helper = (purchasePrice: string, incidentalCosts: string, equity: string) =>
      keys(loan({ financingHelper: { purchasePrice, incidentalCosts, equity } }));
    expect(helper('300000.00', '-1.00', '0.00')).toEqual(['err.helper.negative']);
    expect(helper('300000', '0.00', '0.00')).toEqual(['err.helper.negative']);
    expect(helper('300000.00', '20000.00', '40000.00')).toEqual([]);
  });

  it('special rules', () => {
    const r = (x: Partial<typeof monthly1100>) => keys(loan({}, { rules: [{ ...monthly1100, ...x }] }));
    expect(r({ amount: '0.00' })).toEqual(['err.special.amount']);
    expect(r({ amount: '1100' })).toEqual(['err.special.amount']);
    expect(r({ frequency: 'yearly' })).toEqual(['err.special.month']);
    expect(r({ frequency: 'yearly', month: 13 })).toEqual(['err.special.month']);
    expect(r({ frequency: 'yearly', month: 0 })).toEqual(['err.special.month']);
    expect(r({ frequency: 'yearly', month: 12 })).toEqual([]);
    expect(r({ start: '2024-13-01' })).toEqual(['err.special.endBeforeStart']);
    expect(r({ end: '2024-06-30' })).toEqual(['err.special.endBeforeStart']);
    expect(r({ end: 'never' })).toEqual(['err.special.endBeforeStart']);
    expect(r({ end: '2024-07-01' })).toEqual([]);
    expect(r({ end: '' })).toEqual([]);
    expect(validateLoan(loan({}, { rules: [monthly1100, { ...monthly1100, amount: '0.00' }] }))[0]!.path).toBe('specialRules.1.amount');
  });

  it('overrides: amount presence per kind, note length', () => {
    const o = (x: Record<string, unknown>) =>
      keys(loan({}, { overrides: [{ id: 'o', date: '2025-01-01', confirmed: false, kind: 'skipped', ...x }] }));
    expect(o({ kind: 'additional', amount: '0.00' })).toEqual(['err.override.amount']);
    expect(o({ kind: 'additional', amount: '100.00' })).toEqual([]);
    expect(o({ kind: 'asPlanned', amount: '100.00' })).toEqual(['err.override.amount']);
    expect(o({ kind: 'skipped', amount: '100.00' })).toEqual(['err.override.amount']);
    expect(o({ note: 'n'.repeat(2001) })).toEqual(['err.note.length']);
    expect(o({ note: 'n'.repeat(2000) })).toEqual([]);
  });

  it('follow-up rate and repayment rate', () => {
    const f = (followUp: Loan['followUp']) => keys(loan({ fixedRateMonths: 60 }, { followUp }));
    expect(f({ rate: '0.21', payment: { mode: 'keepPayment' }, keepSpecialRules: true })).toEqual(['err.followUp.rate']);
    expect(f({ rate: 'x', payment: { mode: 'keepPayment' }, keepSpecialRules: true })).toEqual(['err.followUp.rate']);
    expect(f({ rate: '0.04', payment: { mode: 'repaymentRate', rate: '0.004' }, keepSpecialRules: true })).toEqual(['err.followUp.repayment']);
    expect(f({ rate: '0.04', payment: { mode: 'repaymentRate', rate: '0.31' }, keepSpecialRules: true })).toEqual(['err.followUp.repayment']);
    expect(f({ rate: '0.04', payment: { mode: 'repaymentRate', rate: '0.02' }, keepSpecialRules: true })).toEqual([]);
  });

  it('follow-up payment check is skipped when the loan is paid off within the fixed period', () => {
    // G8: paid off before the 120-month fixed-rate end, so a 20 % follow-up rate is irrelevant.
    expect(keys(loan({}, { rules: [monthly1100], followUp: { rate: '0.2', payment: { mode: 'keepPayment' }, keepSpecialRules: true } }))).toEqual([]);
  });

  it('warns when the payoff exceeds 600 months', () => {
    const issues = validateLoan(loan({ principal: '100000.00', nominalRate: '0.06', fixedRateMonths: 480, payment: { mode: 'fixedAmount', amount: '500.01' } }));
    expect(issues).toEqual([{ path: 'schedule', messageKey: 'warn.schedule.tooLong', params: undefined, severity: 'warning' }]);
  });

  it('notification prefs: days optional; at most 3 distinct months 1 … 36', () => {
    const n = (p: Loan['notifications']) => keys(loan({}, { notifications: p }));
    expect(n({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [] })).toEqual([]);
    expect(n({ monthlyBreakdown: false, specialReminderDaysBefore: 0, fixedRateEndMonthsBefore: [] })).toEqual(['err.notify.days']);
    expect(n({ monthlyBreakdown: false, specialReminderDaysBefore: 1.5, fixedRateEndMonthsBefore: [] })).toEqual(['err.notify.days']);
    expect(n({ monthlyBreakdown: false, specialReminderDaysBefore: 30, fixedRateEndMonthsBefore: [1, 12, 36] })).toEqual([]);
    expect(n({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [1, 2, 3, 4] })).toEqual(['err.notify.months']);
    expect(n({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [0] })).toEqual(['err.notify.months']);
    expect(n({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [37] })).toEqual(['err.notify.months']);
    expect(n({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [1.5] })).toEqual(['err.notify.months']);
  });

  it('hasErrors ignores warnings', () => {
    expect(hasErrors([{ path: 'x', messageKey: 'warn.x', severity: 'warning' }])).toBe(false);
    expect(hasErrors([{ path: 'x', messageKey: 'err.x', severity: 'error' }])).toBe(true);
  });
});
