/** Calculation engine details beyond the golden tests (§5.2–§5.5, §5.10, §4.7, §3.2 B1). */
import {
  aggregateYearly,
  annuityDecimal,
  buildSchedule,
  compareLoans,
  computeAnnuity,
  computeKpis,
  equivalentInitialRepayment,
  fixedRateEndDate,
  MAX_ROWS,
  monthlyOutlay,
  sortValue,
  thisMonthOf,
  toRate,
  type Loan,
  type ScheduleRow,
  type SortKey,
  type SpecialRepaymentOverride,
  type SpecialRepaymentRule,
} from '../src';
import { baseSpecial, overridesByDate, resolveSpecial } from '../src/engine/specials';
import { rawRowsOf, scheduleInputFor } from '../src/engine/schedule';
import { loan, monthly1100, params } from './fixtures';

const rule = (r: Partial<SpecialRepaymentRule>): SpecialRepaymentRule => ({
  id: 'r',
  frequency: 'monthly',
  amount: '100.00',
  start: '2024-07-01',
  ...r,
});
const override = (o: Partial<SpecialRepaymentOverride> & Pick<SpecialRepaymentOverride, 'date' | 'kind'>): SpecialRepaymentOverride => ({
  id: `o-${o.date}`,
  confirmed: false,
  ...o,
});
const byDate = (s: ScheduleRow[], date: string) => s.find((r) => r.date === date) as ScheduleRow;

/** 12,000 € at 0 %, 12 months: A = 1,000.00 and no interest, so every number is easy to check by hand. */
const zeroRate = (p: Parameters<typeof loan>[0] = {}, extra: Parameters<typeof loan>[1] = {}) =>
  loan({ principal: '12000.00', nominalRate: '0', fixedRateMonths: 12, payment: { mode: 'term', termMonths: 12 }, ...p }, extra);

describe('annuity (§5.2)', () => {
  it('initialRepayment: P·(i+t)/12, rounded in both modes', () => {
    const p = params({ principal: '10000.00', nominalRate: '0.03', payment: { mode: 'initialRepayment', initialRepaymentRate: '0.02' } });
    expect(annuityDecimal(p).toString()).toBe('41.67');
    expect(annuityDecimal({ ...p, rounding: 'spreadsheet' }).toString()).toBe('41.67');
  });

  it('term with r = 0: P/N', () => {
    expect(computeAnnuity(params({ principal: '12000.00', nominalRate: '0', payment: { mode: 'term', termMonths: 12 } }))).toBe('1000.00');
  });

  it('term: rounded in bank mode, unrounded in spreadsheet mode', () => {
    const bank = annuityDecimal(params());
    const sheet = annuityDecimal(params({ rounding: 'spreadsheet' }));
    expect(bank.toString()).toBe('1690.28');
    expect(sheet.toString().startsWith('1690.2841')).toBe(true);
    expect(computeAnnuity(params({ rounding: 'spreadsheet' }))).toBe('1690.28');
  });

  it('fixedAmount: as entered', () => {
    expect(computeAnnuity(params({ payment: { mode: 'fixedAmount', amount: '1375.00' } }))).toBe('1375.00');
  });

  it('equivalent initial repayment t = 12·A/P − i', () => {
    expect(
      toRate(
        equivalentInitialRepayment(
          params({ principal: '12000.00', nominalRate: '0.03', payment: { mode: 'initialRepayment', initialRepaymentRate: '0.02' } }),
        ),
      ),
    ).toBe('0.02');
    expect(toRate(equivalentInitialRepayment(params({ principal: '12000.00', nominalRate: '0', payment: { mode: 'term', termMonths: 12 } })))).toBe('1');
    expect(equivalentInitialRepayment(params({ principal: '0.00' })).isZero()).toBe(true);
  });
});

describe('special repayment resolution (§5.5)', () => {
  it('base: rules active on d, end inclusive, open end, yearly by month', () => {
    const rules = [
      rule({ id: 'a', amount: '100.00', start: '2024-01-01', end: '2024-06-01' }),
      rule({ id: 'b', amount: '10.00', start: '2024-01-01', end: '' }),
      rule({ id: 'c', frequency: 'yearly', month: 12, amount: '500.00', start: '2024-01-01' }),
      rule({ id: 'd', amount: '1.00', start: '2025-01-01' }),
    ];
    expect(baseSpecial(rules, '2024-06-01').toString()).toBe('110');
    expect(baseSpecial(rules, '2024-07-01').toString()).toBe('10');
    expect(baseSpecial(rules, '2024-12-01').toString()).toBe('510');
    expect(baseSpecial(rules, '2025-01-01').toString()).toBe('11');
    expect(baseSpecial(rules, '2023-12-01').toString()).toBe('0');
  });

  it('override kinds', () => {
    const rules = [rule({ amount: '100.00' })];
    const d = '2024-08-01';
    const resolve = (o?: SpecialRepaymentOverride) => resolveSpecial(rules, overridesByDate(o ? [o] : []), d);
    expect(resolve().amount.toString()).toBe('100');
    expect(resolve().override).toBeUndefined();
    expect(resolve(override({ date: d, kind: 'asPlanned' })).amount.toString()).toBe('100');
    expect(resolve(override({ date: d, kind: 'skipped' })).amount.toString()).toBe('0');
    const changed = resolve(override({ date: d, kind: 'changed', amount: '40.00' }));
    expect(changed.amount.toString()).toBe('40');
    expect(changed.base.toString()).toBe('100');
    expect(resolve(override({ date: d, kind: 'additional', amount: '40.00' })).amount.toString()).toBe('140');
    // Defensive: a missing amount (rejected by validation) counts as 0.
    expect(resolve(override({ date: d, kind: 'changed' })).amount.toString()).toBe('0');
    expect(resolve(override({ date: d, kind: 'additional' })).amount.toString()).toBe('100');
  });

  it('at most one override per date: the first one wins', () => {
    const m = overridesByDate([override({ id: 'x', date: '2024-08-01', kind: 'skipped' }), override({ id: 'y', date: '2024-08-01', kind: 'changed' })]);
    expect(m.size).toBe(1);
    expect(m.get('2024-08-01')?.id).toBe('x');
  });
});

describe('schedule loop (§5.3, §5.4)', () => {
  it('specials are booked after the regular payment; the final payment carries no special (F1)', () => {
    const s = buildSchedule(zeroRate({}, { rules: [rule({ amount: '1000.00' })] }));
    expect(s.map((r) => r.closing)).toEqual(['10000.00', '8000.00', '6000.00', '4000.00', '2000.00', '0.00']);
    expect(s.every((r) => r.regularPrincipal === '1000.00' && r.interest === '0.00')).toBe(true);
    expect(s[5]!.special).toBe('1000.00');
  });

  it('special is capped at the remaining balance', () => {
    const s = buildSchedule(zeroRate({}, { rules: [rule({ amount: '1500.00' })] }));
    // 12000 → 9500 → 7000 → 4500 → 2000 → (T 1000, S capped to 1000) 0
    expect(s).toHaveLength(5);
    expect(s[4]!.special).toBe('1000.00');
    expect(s[4]!.closing).toBe('0.00');
  });

  it('final payment row: T = B, S = 0, status evaluated before the cap', () => {
    // 12,500 € with 1,000 € payment + 1,000 € special: 500 € left before row 7.
    const s = buildSchedule(
      zeroRate({ principal: '12500.00', payment: { mode: 'fixedAmount', amount: '1000.00' } }, { rules: [rule({ amount: '1000.00' })] }),
    );
    expect(s).toHaveLength(7);
    const last = s[6]!;
    expect(last.opening).toBe('500.00');
    expect(last.regularPrincipal).toBe('500.00');
    expect(last.payment).toBe('500.00');
    expect(last.special).toBe('0.00');
    expect(last.specialStatus).toBe('planned');
  });

  it('dates keep the day of month and clamp (§5.3)', () => {
    const s = buildSchedule(zeroRate({ payoutDate: '2024-01-15', firstPaymentDate: '2024-01-31' }));
    expect(s.slice(0, 3).map((r) => r.date)).toEqual(['2024-01-31', '2024-02-29', '2024-03-31']);
  });

  it('follow-up repaymentRate: A\' = round(B_fix·(i\'+t\')/12), estimate rows', () => {
    const l = zeroRate({ payment: { mode: 'term', termMonths: 24 } });
    l.followUp = { rate: '0.06', payment: { mode: 'repaymentRate', rate: '0.06' }, keepSpecialRules: true };
    const s = buildSchedule(l);
    expect(s[11]!.closing).toBe('6000.00');
    expect(s[11]!.phase).toBe('fixed');
    expect(s[11]!.isEstimate).toBe(false);
    const r13 = s[12]!;
    expect(r13.phase).toBe('followUp');
    expect(r13.isEstimate).toBe(true);
    expect(r13.interest).toBe('30.00');
    expect(r13.payment).toBe('60.00');
    expect(r13.regularPrincipal).toBe('30.00');
    // A' is computed once: still 60.00 a year later.
    expect(s[24]!.payment).toBe('60.00');
    const k = computeKpis(l, s, '2024-01-01');
    expect(k.payoff.isEstimate).toBe(true);
    expect(k.atFixedRateEnd.balance).toBe('6000.00');
    expect(k.atFixedRateEnd.paidOffBeforeEnd).toBe(false);
    expect(k.atFixedRateEnd.payments).toBe(12);
  });

  it('keepSpecialRules = false stops rules after the fixed-rate end, overrides still apply', () => {
    const l = zeroRate({ payment: { mode: 'term', termMonths: 24 } }, {
      rules: [rule({ amount: '100.00' })],
      overrides: [override({ date: '2025-08-01', kind: 'additional', amount: '250.00' })],
    });
    l.followUp = { rate: '0', payment: { mode: 'keepPayment' }, keepSpecialRules: false };
    const s = buildSchedule(l);
    expect(s[11]!.special).toBe('100.00');
    expect(s[11]!.closing).toBe('4800.00');
    expect(s[12]!.special).toBe('0.00');
    expect(s[12]!.specialSource).toBe('none');
    expect(s[12]!.specialStatus).toBe('none');
    expect(byDate(s, '2025-08-01').special).toBe('250.00');
    expect(byDate(s, '2025-08-01').specialSource).toBe('override');
  });

  it('stops at the 600-row cap when the payment barely covers the interest', () => {
    const l = loan({ principal: '100000.00', nominalRate: '0.06', fixedRateMonths: 480, payment: { mode: 'fixedAmount', amount: '500.01' } });
    const s = buildSchedule(l);
    expect(s).toHaveLength(MAX_ROWS);
    expect(Number(s[MAX_ROWS - 1]!.closing)).toBeGreaterThan(99000);
  });

  it('spreadsheet initialRepayment row 1 books T₁ = P·t/12, capped at the balance', () => {
    const l = loan({ principal: '1000.00', nominalRate: '0', rounding: 'spreadsheet', payment: { mode: 'initialRepayment', initialRepaymentRate: '24' } });
    const s = buildSchedule(l);
    expect(s).toHaveLength(1);
    expect(s[0]!.regularPrincipal).toBe('1000.00');
    expect(s[0]!.closing).toBe('0.00');
  });

  it('rawRowsOf falls back to parsing the row strings', () => {
    const s = buildSchedule(loan({ fixedRateMonths: 60 }, { rules: [monthly1100] }));
    const copy = [...s];
    expect(rawRowsOf(copy)[0]!.closing.toString()).toBe('277928.39');
    expect(aggregateYearly(copy)).toEqual(aggregateYearly(s));
    expect(computeKpis(loan({ fixedRateMonths: 60 }, { rules: [monthly1100] }), copy, '2026-10-15').payoff.totalInterest).toBe('44176.24');
  });
});

describe('special status and actuals (§5.5)', () => {
  const rules = [rule({ amount: '1000.00' })];
  const overrides = [
    override({ date: '2024-08-01', kind: 'changed', amount: '500.00', confirmed: true }),
    override({ date: '2024-09-01', kind: 'skipped' }),
  ];

  it('offer: every special is planned, nothing is actual', () => {
    const s = buildSchedule(zeroRate({}, { rules }), { today: '2024-09-15' });
    expect(s[0]!.specialStatus).toBe('planned');
    expect(s.some((r) => r.isActual)).toBe(false);
  });

  it('active: confirmed / unconfirmed / planned / none', () => {
    const l = zeroRate({}, { status: 'active', rules, overrides });
    const s = buildSchedule(l, { today: '2024-09-15' });
    const [jul, aug, sep, oct] = s as [ScheduleRow, ScheduleRow, ScheduleRow, ScheduleRow];
    expect([jul.specialStatus, jul.specialSource, jul.special, jul.isActual]).toEqual(['unconfirmed', 'rule', '1000.00', true]);
    expect([aug.specialStatus, aug.specialSource, aug.special, aug.isActual]).toEqual(['confirmed', 'override', '500.00', true]);
    expect([sep.specialStatus, sep.specialSource, sep.special, sep.isActual]).toEqual(['unconfirmed', 'override', '0.00', true]);
    expect([oct.specialStatus, oct.specialSource, oct.isActual]).toEqual(['planned', 'rule', false]);

    const plain = buildSchedule(zeroRate({}, { status: 'active' }), { today: '2024-09-15' });
    expect(plain[0]!.specialStatus).toBe('none');
    expect(computeKpis(l, s, '2024-09-15').unconfirmedSpecials).toBe(2);
  });

  it('closed loans are running: past specials are unconfirmed', () => {
    const s = buildSchedule(zeroRate({}, { status: 'closed', rules }), { today: '2030-01-01' });
    expect(s.every((r) => r.isActual)).toBe(true);
    expect(s[0]!.specialStatus).toBe('unconfirmed');
  });

  it('without today, nothing is actual or unconfirmed', () => {
    const s = buildSchedule(zeroRate({}, { status: 'active', rules }));
    expect(s.some((r) => r.isActual)).toBe(false);
    expect(s[0]!.specialStatus).toBe('planned');
  });
});

describe('projections (§4.7)', () => {
  const rules = [rule({ amount: '1000.00' })];

  it('without specials, offer: all specials are 0', () => {
    const s = buildSchedule(zeroRate({}, { rules, overrides: [override({ date: '2024-08-01', kind: 'additional', amount: '50.00' })] }), {
      withoutSpecial: true,
      today: '2030-01-01',
    });
    expect(s).toHaveLength(12);
    expect(s.every((r) => r.special === '0.00' && r.specialStatus === 'none' && r.specialSource === 'none')).toBe(true);
  });

  it('without specials, active: specials up to today are kept', () => {
    const s = buildSchedule(zeroRate({}, { status: 'active', rules }), { withoutSpecial: true, today: '2024-08-15' });
    expect(s.map((r) => r.special).slice(0, 3)).toEqual(['1000.00', '1000.00', '0.00']);
    expect(s).toHaveLength(10);
  });

  it('without specials, active, no today given: no specials are kept', () => {
    const s = buildSchedule(zeroRate({}, { status: 'active', rules }), { withoutSpecial: true });
    expect(s.every((r) => r.special === '0.00')).toBe(true);
  });

  it('original plan uses baseline params/rules/follow-up and no overrides', () => {
    const l = zeroRate({}, { status: 'active', rules, overrides: [override({ date: '2024-07-01', kind: 'skipped' })] });
    l.baseline = { params: { ...l.params, principal: '6000.00' }, specialRules: [], followUp: l.followUp, createdAt: 'x' };
    const plan = buildSchedule(l, { useBaseline: true, today: '2024-09-15' });
    expect(plan[0]!.opening).toBe('6000.00');
    expect(plan[0]!.payment).toBe('500.00');
    expect(plan).toHaveLength(12);
    expect(plan.every((r) => r.special === '0.00')).toBe(true);
    expect(scheduleInputFor(l, true).overrides).toEqual([]);
    expect(scheduleInputFor(l).params.principal).toBe('12000.00');
  });

  it('original plan without a baseline falls back to the current projection', () => {
    const l = zeroRate({}, { rules, overrides: [override({ date: '2024-07-01', kind: 'skipped' })] });
    expect(buildSchedule(l, { useBaseline: true })).toEqual(buildSchedule(l));
    expect(scheduleInputFor(l, true).overrides).toHaveLength(1);
  });
});

describe('KPIs (§5.10)', () => {
  it('fixed-rate end date is payment n = N_fix', () => {
    expect(fixedRateEndDate(loan({ fixedRateMonths: 120 }))).toBe('2034-06-01');
  });

  it('this month: active only; current, first, or none after payoff', () => {
    const active = zeroRate({}, { status: 'active' });
    const s = buildSchedule(active);
    expect(thisMonthOf(zeroRate(), s, '2024-09-15')).toBeUndefined();
    expect(thisMonthOf(active, s, '2024-09-15')).toEqual({ row: s[2], kind: 'current' });
    expect(thisMonthOf(active, s, '2024-05-20')).toEqual({ row: s[0], kind: 'first' });
    expect(thisMonthOf(active, s, '2025-07-01')).toBeUndefined();
    expect(thisMonthOf(active, [], '2024-09-15')).toBeUndefined();
  });

  it('monthly outlay: A + monthly + yearly/12 over rules active on the reference date', () => {
    const rules = [
      rule({ id: 'm', amount: '100.00' }),
      rule({ id: 'y', frequency: 'yearly', month: 3, amount: '1200.00' }),
      rule({ id: 'open', amount: '5.00', end: '' }),
      rule({ id: 'ended', amount: '50.00', start: '2024-01-01', end: '2024-06-30' }),
      rule({ id: 'later', amount: '70.00', start: '2024-09-01' }),
    ];
    const offer = loan({ principal: '120000.00', nominalRate: '0', payment: { mode: 'fixedAmount', amount: '1000.00' } }, { rules });
    expect(monthlyOutlay(offer, offer.params.firstPaymentDate)).toBe('1205.00');
    expect(computeKpis(offer, buildSchedule(offer), '2024-09-15').monthlyOutlay).toBe('1205.00');
    // Active: reference date is this month's row.
    const active: Loan = { ...offer, status: 'active' };
    expect(computeKpis(active, buildSchedule(active, { today: '2024-09-15' }), '2024-09-15').monthlyOutlay).toBe('1275.00');
  });

  it('empty schedule: zero balances, payoff at first payment date', () => {
    const l = zeroRate();
    const k = computeKpis(l, [], '2024-01-01');
    expect(k.payoff).toEqual({ date: '2024-07-01', payments: 0, totalInterest: '0.00', totalSpecial: '0.00', isEstimate: false });
    expect(k.atFixedRateEnd.balance).toBe('0.00');
    expect(k.atFixedRateEnd.paidOffBeforeEnd).toBe(true);
    expect(k.thisMonth).toBeUndefined();
  });

  it('paid off before the fixed-rate end: totals are lifetime totals', () => {
    const l = zeroRate({ fixedRateMonths: 24 }, { rules: [rule({ amount: '1000.00' })] });
    const k = computeKpis(l, buildSchedule(l), '2024-01-01');
    expect(k.atFixedRateEnd).toEqual({
      date: '2026-06-01',
      balance: '0.00',
      interestPaid: '0.00',
      regularPrincipalPaid: '6000.00',
      specialPaid: '6000.00',
      payments: 6,
      paidOffBeforeEnd: true,
    });
    expect(k.payoff.isEstimate).toBe(false);
  });
});

describe('yearly aggregation (§6.6)', () => {
  it('full years without a phase change', () => {
    const s = buildSchedule(zeroRate({ payment: { mode: 'term', termMonths: 24 }, fixedRateMonths: 24 }));
    const y = aggregateYearly(s, 24);
    expect(y.map((r) => [r.year, r.part, r.payments, r.closing, r.isEstimate])).toEqual([
      [2024, 'full', 6, '9000.00', false],
      [2025, 'full', 12, '3000.00', false],
      [2026, 'full', 6, '0.00', false],
    ]);
    expect(y[1]!.regularPrincipal).toBe('6000.00');
  });

  it('empty schedule', () => {
    expect(aggregateYearly([])).toEqual([]);
  });
});

describe('compare (§3.2 B1, §5.10)', () => {
  const mk = (name: string, nominalRate: string, termMonths: number): Loan => ({
    ...loan({ principal: '12000.00', nominalRate, fixedRateMonths: 12, payment: { mode: 'term', termMonths } }),
    id: name,
    name,
  });
  const alpha = mk('Alpha', '0.02', 24);
  const charlie = mk('Charlie', '0.02', 24);
  const bravo = mk('Bravo', '0.01', 12);
  const loans = [charlie, bravo, alpha];
  const today = '2026-10-15';
  const order = (key: SortKey, dir: 'asc' | 'desc' = 'asc') =>
    compareLoans(loans, key, dir, today).map((r) => `${r.loan.name}:${r.rank}`);

  it('sorts ascending, ties by name with a shared rank', () => {
    expect(order('rate')).toEqual(['Bravo:1', 'Alpha:2', 'Charlie:2']);
    expect(order('payoffDate')).toEqual(['Bravo:1', 'Alpha:2', 'Charlie:2']);
    expect(order('totalInterest')).toEqual(['Bravo:1', 'Alpha:2', 'Charlie:2']);
    expect(order('balanceAtFixedEnd')).toEqual(['Bravo:1', 'Alpha:2', 'Charlie:2']);
    expect(order('payment')).toEqual(['Alpha:1', 'Charlie:1', 'Bravo:3']);
    expect(order('monthlyOutlay')).toEqual(['Alpha:1', 'Charlie:1', 'Bravo:3']);
  });

  it('descending keeps ties ordered by name', () => {
    expect(order('rate', 'desc')).toEqual(['Alpha:1', 'Charlie:1', 'Bravo:3']);
    expect(order('payoffDate', 'desc')).toEqual(['Alpha:1', 'Charlie:1', 'Bravo:3']);
  });

  it('returns KPIs with each loan; empty input', () => {
    const ranked = compareLoans([bravo], 'rate', 'asc', today);
    expect(ranked[0]!.kpis).toEqual(computeKpis(bravo, buildSchedule(bravo, { today }), today));
    expect(ranked[0]!.rank).toBe(1);
    expect(compareLoans([], 'rate', 'asc', today)).toEqual([]);
  });

  it('sortValue per key', () => {
    const k = computeKpis(alpha, buildSchedule(alpha, { today }), today);
    expect(sortValue(alpha, k, 'rate')).toBe(0.02);
    expect(sortValue(alpha, k, 'payoffDate')).toBe(k.payoff.date);
    expect(sortValue(alpha, k, 'totalInterest')).toBe(Number(k.payoff.totalInterest));
    expect(sortValue(alpha, k, 'balanceAtFixedEnd')).toBe(Number(k.atFixedRateEnd.balance));
    expect(sortValue(alpha, k, 'payment')).toBe(Number(k.annuity));
    expect(sortValue(alpha, k, 'monthlyOutlay')).toBe(Number(k.monthlyOutlay));
  });
});
