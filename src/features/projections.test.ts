import { aggregateYearly, buildSchedule, computeKpis, defaultSettings, type Loan } from '@alp/core';
import { act, renderHook } from '@testing-library/react-native';

import { useAppStore } from '@/store/appStore';
import { loanFixture } from '@/test-utils/dataStoreContract';

import { isProjectedPayoff, project, useLoan, useOverview, useProjection, useToday, yearlyOf } from './projections';

jest.mock('@/composition', () => ({ getCore: () => ({}) }));

const TODAY = '2026-10-15';

/** Active loan with a monthly special repayment and a baseline without it. */
function loan(id: string, rate = '0.0308', status: Loan['status'] = 'active'): Loan {
  const base = loanFixture(id);
  const l: Loan = {
    ...base,
    status,
    params: { ...base.params, nominalRate: rate, payoutDate: '2024-06-15', firstPaymentDate: '2024-07-01' },
    specialRules: [{ id: 'r', frequency: 'monthly', amount: '500.00', start: '2024-07-01' }],
  };
  l.baseline = { params: { ...l.params, principal: '250000.00' }, specialRules: [], followUp: l.followUp, createdAt: '2024-06-01T00:00:00Z' };
  return l;
}

describe('project', () => {
  const l = loan('a');

  it('matches the engine for each projection', () => {
    const cur = project(l, 'current', TODAY);
    expect(cur.schedule).toEqual(buildSchedule(l, { today: TODAY, withoutSpecial: false, useBaseline: false }));
    expect(cur.kpis).toEqual(computeKpis(l, cur.schedule, TODAY));

    const without = project(l, 'withoutSpecial', TODAY);
    expect(without.schedule).toEqual(buildSchedule(l, { today: TODAY, withoutSpecial: true }));
    expect(without.schedule.length).toBeGreaterThan(cur.schedule.length);

    const plan = project(l, 'originalPlan', TODAY);
    expect(plan.schedule).toEqual(buildSchedule(l, { today: TODAY, useBaseline: true }));
    expect(Number(plan.kpis.payoff.totalInterest)).toBeLessThan(Number(without.kpis.payoff.totalInterest)); // smaller baseline principal
  });

  it('withoutCorrections drops the overrides but keeps the rules', () => {
    const corrected: Loan = { ...l, specialOverrides: [{ id: 'o', date: '2026-11-01', kind: 'skipped', confirmed: false }] };
    const plain = project(corrected, 'withoutCorrections', TODAY);
    expect(plain.schedule).toEqual(buildSchedule({ ...corrected, specialOverrides: [] }, { today: TODAY }));
    expect(project(corrected, 'current', TODAY).kpis.payoff.totalInterest).not.toBe(plain.kpis.payoff.totalInterest);
  });

  it('memoizes per loan object, projection and today', () => {
    const a = project(l, 'current', TODAY);
    expect(project(l, 'current', TODAY)).toBe(a);
    expect(project(l, 'withoutSpecial', TODAY)).not.toBe(a);
    expect(project(l, 'current', '2026-11-15')).not.toBe(a);
    // An edited loan is a new object and gets fresh figures.
    const edited = { ...l, params: { ...l.params, nominalRate: '0.04' } };
    expect(project(edited, 'current', TODAY).kpis).not.toEqual(a.kpis);
  });

  it('yearlyOf aggregates the projection once', () => {
    const y = yearlyOf(l, 'current', TODAY);
    expect(y).toEqual(aggregateYearly(project(l, 'current', TODAY).schedule, l.params.fixedRateMonths));
    expect(yearlyOf(l, 'current', TODAY)).toBe(y);
    expect(y[0]!.year).toBe(2024);
  });
});

it.each([
  ['offer', '2020-01-01', true],
  ['active', '2034-03-01', true],
  ['active', '2026-10-01', true],
  ['active', '2026-09-01', false],
  ['closed', '2034-03-01', false],
] as const)('a %s loan paid off %s is a projection: %s', (status, date, expected) => {
  expect(isProjectedPayoff({ ...loanFixture('a'), status }, date, '2026-10-01')).toBe(expected);
});

describe('hooks over the store', () => {
  const a = loan('a', '0.0308', 'active');
  const b = loan('b', '0.0250', 'offer');
  const c = loan('c', '0.0400', 'closed');

  beforeEach(() => {
    useAppStore.setState({ loans: [a, b, c], settings: defaultSettings(), today: TODAY });
  });

  it('useToday and useLoan', async () => {
    const { result } = await renderHook(() => ({ today: useToday(), loan: useLoan('b'), none: useLoan(undefined), missing: useLoan('zz') }));
    expect(result.current).toEqual({ today: TODAY, loan: b, none: undefined, missing: undefined });
  });

  it('useProjection defaults to the current projection and follows today', async () => {
    const { result } = await renderHook(() => useProjection(a));
    expect(result.current).toBe(project(a, 'current', TODAY));
    await act(() => useAppStore.setState({ today: '2026-12-01' }));
    expect(result.current).toBe(project(a, 'current', '2026-12-01'));
    const none = await renderHook(() => useProjection(undefined, 'originalPlan'));
    expect(none.result.current).toBeUndefined();
  });

  it('useOverview sorts per settings (B1)', async () => {
    const { result } = await renderHook(() => useOverview());
    // Default sort: earliest payoff first; the higher rate pays off later at equal payments.
    const ids = result.current.map((r) => r.loan.id);
    expect(ids).toEqual(['b', 'a', 'c']);

    await act(() => useAppStore.setState({ settings: { ...defaultSettings(), overviewSort: { key: 'rate', direction: 'desc' } } }));
    expect(result.current.map((r) => r.loan.id)).toEqual(['c', 'a', 'b']);
  });

  it.each([
    ['offer', ['b']],
    ['active', ['a']],
    ['closed', ['c']],
  ] as const)('useOverview filter %s', async (filter, ids) => {
    useAppStore.setState({ settings: { ...defaultSettings(), overviewFilter: filter } });
    const { result } = await renderHook(() => useOverview());
    expect(result.current.map((r) => r.loan.id)).toEqual(ids);
  });

  it('useOverview works before settings are loaded', async () => {
    useAppStore.setState({ settings: undefined });
    const { result } = await renderHook(() => useOverview());
    expect(result.current.map((r) => r.loan.id)).toEqual(['b', 'a', 'c']);
  });
});
