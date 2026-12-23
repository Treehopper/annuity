import { createCore, type Core, type Loan } from '@alp/core';

import { memoryPorts } from '@/test-utils/memoryPorts';

let mockCore: Core;
jest.mock('@/composition', () => ({ getCore: () => mockCore }));

// eslint-disable-next-line import/first -- must load after the mock
import { useAppStore } from './appStore';

const initial = useAppStore.getState();
const st = () => useAppStore.getState();

async function fresh(today = '2026-10-15') {
  mockCore = createCore(memoryPorts(today));
  useAppStore.setState({ ...initial, ready: false, loadError: undefined, loans: [], settings: undefined, lastDeleted: undefined }, true);
  await st().init();
}

async function addLoan(name = 'A'): Promise<Loan> {
  const tpl = await st().newLoanTemplate();
  const res = await st().saveLoan({ ...tpl, name }, { isNew: true });
  if (!res.ok) throw new Error(JSON.stringify(res.issues));
  return res.value;
}

afterEach(() => jest.useRealTimers());

describe('init', () => {
  it('loads loans and settings from the core and marks ready', async () => {
    mockCore = createCore(memoryPorts());
    await mockCore.init();
    const tpl = await mockCore.loans.template();
    await mockCore.loans.create({ ...tpl, name: 'Stored' });
    await mockCore.settings.update({ overviewFilter: 'active' });
    useAppStore.setState({ ...initial }, true);

    await st().init();
    expect(st().ready).toBe(true);
    expect(st().loadError).toBeUndefined();
    expect(st().loans.map((l) => l.name)).toEqual(['Stored']);
    expect(st().settings?.overviewFilter).toBe('active');
  });

  it('records a load error but still becomes ready', async () => {
    mockCore = { ...createCore(memoryPorts()), init: () => Promise.reject(new Error('db broken')) };
    useAppStore.setState({ ...initial }, true);
    await st().init();
    expect(st().ready).toBe(true);
    expect(st().loadError).toBe('Error: db broken');
    expect(st().loans).toEqual([]);
  });

  it('sets today from the device clock', async () => {
    jest.useFakeTimers({ now: new Date(2027, 2, 9, 12, 0) });
    await fresh();
    expect(st().today).toBe('2027-03-09');
  });
});

describe('refreshToday', () => {
  it('updates only when the calendar date changed', async () => {
    jest.useFakeTimers({ now: new Date(2026, 9, 15, 23, 59) });
    await fresh();
    const before = st();
    st().refreshToday();
    expect(st()).toBe(before); // same day: no state change
    jest.setSystemTime(new Date(2026, 9, 16, 0, 1));
    st().refreshToday();
    expect(st().today).toBe('2026-10-16');
  });
});

describe('loans', () => {
  beforeEach(() => fresh());

  it('creates a new loan and adds it to the list', async () => {
    const loan = await addLoan('First');
    expect(loan.status).toBe('offer');
    expect(st().loans).toEqual([loan]);
    expect(await mockCore.loans.get(loan.id)).toEqual(loan);
  });

  it('updates an existing loan in place without reordering', async () => {
    const a = await addLoan('A');
    const b = await addLoan('B');
    const res = await st().saveLoan({ ...a, name: 'A2' });
    expect(res.ok).toBe(true);
    expect(st().loans.map((l) => l.name)).toEqual(['A2', 'B']);
    expect(st().loans[1]).toBe(b);
  });

  it('does not change the list when validation fails', async () => {
    const a = await addLoan('A');
    const before = st().loans;
    const res = await st().saveLoan({ ...a, name: '' });
    expect(res.ok).toBe(false);
    expect(st().loans).toBe(before);
  });

  it('active loans need rebaseline to change contract data (§5.11)', async () => {
    const a = await addLoan('A');
    const act = await st().lifecycle(a.id, 'activate');
    expect(act.ok && act.value.status).toBe('active');
    const changed = { ...st().loans[0]!, params: { ...a.params, principal: '250000.00' } };
    const locked = await st().saveLoan(changed);
    expect(locked.ok).toBe(false);
    expect(st().loans[0]!.params.principal).toBe('300000.00');
    const ok = await st().saveLoan(changed, { rebaseline: true });
    expect(ok.ok).toBe(true);
    expect(st().loans[0]!.params.principal).toBe('250000.00');
    expect(st().loans[0]!.baseline?.params.principal).toBe('250000.00');
  });

  it('runs lifecycle transitions through the core', async () => {
    const a = await addLoan('A');
    await st().lifecycle(a.id, 'activate');
    expect(st().loans[0]!.status).toBe('active');
    await st().lifecycle(a.id, 'close');
    expect(st().loans[0]!.status).toBe('closed');
    await st().lifecycle(a.id, 'reopen');
    expect(st().loans[0]!.status).toBe('active');
    await st().lifecycle(a.id, 'revertToOffer');
    expect(st().loans[0]!.status).toBe('offer');
    expect(st().loans[0]!.baseline).toBeUndefined();
    const invalid = await st().lifecycle(a.id, 'close');
    expect(invalid).toMatchObject({ ok: false, issues: [{ messageKey: 'err.lifecycle.invalid' }] });
    expect(st().loans[0]!.status).toBe('offer');
  });

  it('duplicates a loan as a new offer', async () => {
    const a = await addLoan('A');
    const res = await st().duplicateLoan(a.id);
    expect(res.ok).toBe(true);
    expect(st().loans.map((l) => l.name)).toEqual(['A', 'A (copy)']);
    expect(st().loans[1]!.id).not.toBe(a.id);
    const missing = await st().duplicateLoan('nope');
    expect(missing.ok).toBe(false);
    expect(st().loans).toHaveLength(2);
  });

  it('confirms a special repayment as planned', async () => {
    const a = await addLoan('A');
    const res = await st().confirmAsPlanned(a.id, '2027-01-01');
    expect(res.ok).toBe(true);
    expect(st().loans[0]!.specialOverrides).toEqual([expect.objectContaining({ date: '2027-01-01', kind: 'asPlanned', confirmed: true })]);
  });

  it('sets, replaces and removes corrections; confirms all past as planned (§6.7)', async () => {
    const a = await addLoan('A');
    await st().lifecycle(a.id, 'activate');
    const first = a.params.firstPaymentDate;
    let res = await st().setOverride(a.id, { date: first, kind: 'changed', amount: '500.00', confirmed: true });
    expect(res.ok).toBe(true);
    res = await st().setOverride(a.id, { date: first, kind: 'skipped', confirmed: true });
    const overrides = st().loans[0]!.specialOverrides;
    expect(overrides).toEqual([expect.objectContaining({ date: first, kind: 'skipped' })]);
    await st().removeOverride(a.id, overrides[0]!.id);
    expect(st().loans[0]!.specialOverrides).toEqual([]);
    expect((await st().confirmPastAsPlanned(a.id)).ok).toBe(true);
  });
});

describe('delete and undo (§5.11)', () => {
  beforeEach(() => fresh());

  it('removes the loan, keeps it for undo and restores it unchanged', async () => {
    const a = await addLoan('A');
    const b = await addLoan('B');
    await st().deleteLoan(a.id);
    expect(st().loans).toEqual([b]);
    expect(st().lastDeleted).toEqual(a);
    expect(await mockCore.loans.get(a.id)).toBeUndefined();

    await st().undoDelete();
    expect(st().lastDeleted).toBeUndefined();
    expect(st().loans.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
    expect(await mockCore.loans.get(a.id)).toEqual(a);
  });

  it('remembers the screen to return to on undo until undone or dismissed (§6.2)', async () => {
    const a = await addLoan('A');
    await st().deleteLoan(a.id, `/loan/${a.id}`);
    expect(st().undoHref).toBe(`/loan/${a.id}`);
    await st().undoDelete();
    expect(st().undoHref).toBeUndefined();
    await st().deleteLoan(a.id, '/x');
    st().dismissUndo();
    expect(st().undoHref).toBeUndefined();
  });

  it('undo without a deleted loan does nothing', async () => {
    await addLoan('A');
    const before = st().loans;
    await st().undoDelete();
    expect(st().loans).toBe(before);
  });

  it('dismissing the snackbar makes the delete permanent', async () => {
    const a = await addLoan('A');
    await st().deleteLoan(a.id);
    st().dismissUndo();
    expect(st().lastDeleted).toBeUndefined();
    await st().undoDelete();
    expect(st().loans).toEqual([]);
    expect(await mockCore.loans.list()).toEqual([]);
  });

  it('concurrent saves keep both results', async () => {
    const [a, b] = await Promise.all([addLoan('A'), addLoan('B')]);
    expect(st().loans.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe('settings', () => {
  beforeEach(() => fresh());

  it('updates through the core and stores the merged result', async () => {
    await st().updateSettings({ overviewFilter: 'closed' });
    expect(st().settings?.overviewFilter).toBe('closed');
    expect(st().settings?.overviewSort).toEqual({ key: 'payoffDate', direction: 'asc' });
    expect((await mockCore.settings.get()).overviewFilter).toBe('closed');
  });

  it('the new-loan template uses the core clock and ids', async () => {
    const tpl = await st().newLoanTemplate();
    expect(tpl.params.payoutDate).toBe('2026-11-01');
    expect(tpl.params.firstPaymentDate).toBe('2026-12-01');
    expect(tpl.id).toMatch(/^id-/);
  });
});
