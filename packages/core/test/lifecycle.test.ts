/** Loan lifecycle and use-case services in detail (§5.11, §4.7, §6.7). */
import { createCore, defaultNotificationPrefs, defaultSettings, type CorePorts, type Loan } from '../src';
import { inMemoryPorts, inMemoryStore } from './inMemoryPorts';
import { loan, monthly1100 } from './fixtures';

const TODAY = '2026-10-15';

async function setup(status: Loan['status'] = 'offer', extra: Parameters<typeof loan>[1] = {}) {
  const ports = inMemoryPorts(TODAY);
  const core = createCore(ports);
  await core.init();
  const created = await core.loans.create(loan({}, { name: 'DummyBank', rules: [monthly1100], ...extra }));
  if (!created.ok) throw new Error(JSON.stringify(created.issues));
  const id = created.value.id;
  if (status !== 'offer') expect((await core.loans.activate(id)).ok).toBe(true);
  if (status === 'closed') expect((await core.loans.close(id)).ok).toBe(true);
  const current = (await core.loans.get(id)) as Loan;
  return { ports, core, id, current };
}

const issueKeys = (r: { ok: boolean; issues?: { messageKey: string }[] }) => (r.ok ? [] : r.issues!.map((i) => i.messageKey));

describe('create', () => {
  it('always creates an offer without baseline and stamps timestamps', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    const draft = loan({}, { status: 'active', id: 'mine' });
    draft.baseline = { params: draft.params, specialRules: [], followUp: draft.followUp, createdAt: 'x' };
    const res = await core.loans.create(draft);
    if (!res.ok) throw new Error('create failed');
    expect(res.value.status).toBe('offer');
    expect(res.value.baseline).toBeUndefined();
    expect(res.value.id).toBe('mine');
    expect(res.value.createdAt.startsWith(TODAY)).toBe(true);
    expect(res.value.updatedAt).toBe(res.value.createdAt);
    expect(await core.loans.get('mine')).toEqual(res.value);
  });

  it('assigns a fresh id when missing or already taken', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    const a = await core.loans.create(loan({}, { id: 'dup' }));
    const b = await core.loans.create(loan({}, { id: 'dup' }));
    const c = await core.loans.create(loan({}, { id: '' }));
    if (!a.ok || !b.ok || !c.ok) throw new Error('create failed');
    expect(a.value.id).toBe('dup');
    expect(b.value.id).not.toBe('dup');
    expect(c.value.id).not.toBe('');
    expect(new Set([a.value.id, b.value.id, c.value.id]).size).toBe(3);
    expect(await core.loans.list()).toHaveLength(3);
  });

  it('returns warnings alongside a successful save', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    const res = await core.loans.create(loan({}, { overrides: [{ id: 'o', date: '2099-01-01', kind: 'skipped', confirmed: false }] }));
    expect(res.ok && res.warnings.map((w) => w.messageKey)).toEqual(['warn.override.orphaned']);
  });
});

describe('update', () => {
  it('unknown loan', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    expect(issueKeys(await core.loans.update(loan({}, { id: 'nope' })))).toEqual(['err.loan.notFound']);
  });

  it('offer: everything is editable; status, baseline and createdAt are kept', async () => {
    const { core, current } = await setup('offer');
    const res = await core.loans.update({ ...current, status: 'active', createdAt: 'forged', params: { ...current.params, principal: '290000.00' } });
    if (!res.ok) throw new Error('update failed');
    expect(res.value.params.principal).toBe('290000.00');
    expect(res.value.status).toBe('offer');
    expect(res.value.createdAt).toBe(current.createdAt);
    expect(res.value.baseline).toBeUndefined();
    expect(res.value.updatedAt > current.updatedAt).toBe(true);
  });

  it('rejects invalid edits and leaves the stored loan unchanged', async () => {
    const { core, id, current } = await setup('offer');
    expect(issueKeys(await core.loans.update({ ...current, name: '' }))).toEqual(['err.name.required']);
    expect(await core.loans.get(id)).toEqual(current);
  });

  it('active: non-contract fields are editable without re-baseline', async () => {
    const { core, current } = await setup('active');
    const res = await core.loans.update({ ...current, name: 'Renamed', specialRules: [], baseline: undefined });
    if (!res.ok) throw new Error('update failed');
    expect(res.value.name).toBe('Renamed');
    expect(res.value.specialRules).toEqual([]);
    expect(res.value.status).toBe('active');
    expect(res.value.baseline).toEqual(current.baseline);
  });

  it('active: contract change with rebaseline replaces the baseline', async () => {
    const { core, current } = await setup('active');
    const params = { ...current.params, principal: '290000.00' };
    const res = await core.loans.update({ ...current, params }, { rebaseline: true });
    if (!res.ok) throw new Error('update failed');
    expect(res.value.params.principal).toBe('290000.00');
    expect(res.value.baseline?.params).toEqual(params);
    expect(res.value.baseline?.createdAt).not.toBe(current.baseline?.createdAt);
    expect(res.value.status).toBe('active');
  });

  it('active: contract change without rebaseline is locked', async () => {
    const { core, current } = await setup('active');
    const res = await core.loans.update({ ...current, params: { ...current.params, fixedRateMonths: 60 } });
    expect(res).toEqual({ ok: false, issues: [{ path: 'params', messageKey: 'err.contract.locked', severity: 'error' }] });
  });

  it('closed: only name, lender and notes change', async () => {
    const { core, current } = await setup('closed');
    const res = await core.loans.update({
      ...current,
      name: 'Done',
      lender: 'Bank',
      notes: 'paid',
      specialRules: [],
      params: { ...current.params, principal: '1000.00' },
    });
    if (!res.ok) throw new Error('update failed');
    expect(res.value.name).toBe('Done');
    expect(res.value.lender).toBe('Bank');
    expect(res.value.notes).toBe('paid');
    expect(res.value.status).toBe('closed');
    expect(res.value.specialRules).toEqual(current.specialRules);
    expect(res.value.params).toEqual(current.params);
  });
});

describe('lifecycle transitions (§5.11)', () => {
  it('invalid transitions fail with err.lifecycle.invalid', async () => {
    const offer = await setup('offer');
    for (const op of ['rebaseline', 'revertToOffer', 'close', 'reopen'] as const)
      expect(issueKeys(await offer.core.loans[op](offer.id))).toEqual(['err.lifecycle.invalid']);
    const active = await setup('active');
    for (const op of ['activate', 'reopen'] as const)
      expect(issueKeys(await active.core.loans[op](active.id))).toEqual(['err.lifecycle.invalid']);
    const closed = await setup('closed');
    for (const op of ['activate', 'rebaseline', 'revertToOffer', 'close'] as const)
      expect(issueKeys(await closed.core.loans[op](closed.id))).toEqual(['err.lifecycle.invalid']);
  });

  it('unknown loan', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    expect(issueKeys(await core.loans.activate('nope'))).toEqual(['err.loan.notFound']);
  });

  it('rebaseline snapshots the current params, rules and follow-up; overrides are kept', async () => {
    const { core, id } = await setup('active', { overrides: [{ id: 'o', date: '2025-03-01', kind: 'skipped', confirmed: true }] });
    // Change rules (allowed for active loans), then re-baseline.
    const before = (await core.loans.get(id)) as Loan;
    await core.loans.update({ ...before, specialRules: [] });
    const res = await core.loans.rebaseline(id);
    if (!res.ok) throw new Error('rebaseline failed');
    expect(res.value.baseline?.specialRules).toEqual([]);
    expect(res.value.baseline?.params).toEqual(before.params);
    expect(res.value.baseline?.followUp).toEqual(before.followUp);
    expect(res.value.specialOverrides).toEqual(before.specialOverrides);
  });

  it('revert to offer discards the baseline and keeps overrides', async () => {
    const { core, id } = await setup('active', { overrides: [{ id: 'o', date: '2025-03-01', kind: 'skipped', confirmed: true }] });
    const res = await core.loans.revertToOffer(id);
    if (!res.ok) throw new Error('revert failed');
    expect(res.value.status).toBe('offer');
    expect(res.value.baseline).toBeUndefined();
    expect(res.value.specialOverrides).toHaveLength(1);
  });

  it('close → reopen restores the active state including the baseline', async () => {
    const { core, id, current } = await setup('closed');
    expect(current.status).toBe('closed');
    const res = await core.loans.reopen(id);
    if (!res.ok) throw new Error('reopen failed');
    expect(res.value.status).toBe('active');
    expect(res.value.baseline).toEqual(current.baseline);
    expect(res.value.baseline).toBeDefined();
  });

  it('delete of an unknown loan returns undefined', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    expect(await core.loans.delete('nope')).toBeUndefined();
  });
});

describe('duplicate (§5.11)', () => {
  it('copies lender, notes, params incl. helper; resets notifications to new-loan defaults', async () => {
    const { core, id } = await setup('active', {
      lender: 'DummyBank AG',
      notes: 'note',
      notifications: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [1] },
      overrides: [{ id: 'o', date: '2025-03-01', kind: 'skipped', confirmed: true }],
    });
    const src = (await core.loans.get(id)) as Loan;
    await core.loans.update({
      ...src,
      params: { ...src.params, financingHelper: { purchasePrice: '300000.00', incidentalCosts: '20000.00', equity: '40000.00' } },
    }, { rebaseline: true });
    await core.settings.update({
      notifications: { ...defaultSettings().notifications, newLoanDefaults: { monthlyBreakdown: false, fixedRateEndMonthsBefore: [24] } },
    });
    const res = await core.loans.duplicate(id);
    if (!res.ok) throw new Error('duplicate failed');
    const copy = res.value;
    expect(copy.id).not.toBe(id);
    expect(copy.lender).toBe('DummyBank AG');
    expect(copy.notes).toBe('note');
    expect(copy.params.financingHelper?.equity).toBe('40000.00');
    expect(copy.notifications).toEqual({ monthlyBreakdown: false, fixedRateEndMonthsBefore: [24] });
    expect(copy.specialOverrides[0]).toEqual(expect.objectContaining({ date: '2025-03-01', kind: 'skipped', confirmed: false }));
    expect(copy.specialOverrides[0]!.id).not.toBe('o');
    // The source is unchanged.
    expect(((await core.loans.get(id)) as Loan).specialOverrides[0]!.confirmed).toBe(true);
  });

  it('name stays within 80 characters; custom suffix', async () => {
    const { core, id, current } = await setup('offer');
    await core.loans.update({ ...current, name: 'x'.repeat(78) });
    const res = await core.loans.duplicate(id);
    expect(res.ok && res.value.name).toBe(`${'x'.repeat(73)} (copy)`);
    const named = await core.loans.duplicate(id, ' B');
    expect(named.ok && named.value.name).toBe(`${'x'.repeat(78)} B`);
  });

  it('falls back to built-in notification defaults when stored settings lack them', async () => {
    const { ports, core, id } = await setup('offer', { notifications: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [1] } });
    const partial = defaultSettings();
    delete (partial.notifications as Partial<typeof partial.notifications>).newLoanDefaults;
    await ports.store.settings.save(partial);
    const res = await core.loans.duplicate(id);
    expect(res.ok && res.value.notifications).toEqual(defaultNotificationPrefs());
  });

  it('unknown loan', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    expect(issueKeys(await core.loans.duplicate('nope'))).toEqual(['err.loan.notFound']);
  });
});

describe('special repayment corrections (§5.5, §6.7)', () => {
  it('setOverride adds, replaces the one on the same date, keeps a given id', async () => {
    const { core, id } = await setup('active');
    const a = await core.specials.setOverride(id, { date: '2026-11-01', kind: 'changed', amount: '800.00', confirmed: false });
    if (!a.ok) throw new Error('setOverride failed');
    const first = a.value.specialOverrides[0]!;
    const b = await core.specials.setOverride(id, { date: '2026-11-01', kind: 'skipped', confirmed: false });
    if (!b.ok) throw new Error('setOverride failed');
    expect(b.value.specialOverrides).toHaveLength(1);
    expect(b.value.specialOverrides[0]!.kind).toBe('skipped');
    expect(b.value.specialOverrides[0]!.id).not.toBe(first.id);
    // Editing an existing override by id may move it to another date.
    const c = await core.specials.setOverride(id, { id: b.value.specialOverrides[0]!.id, date: '2026-12-01', kind: 'skipped', confirmed: true });
    if (!c.ok) throw new Error('setOverride failed');
    expect(c.value.specialOverrides).toEqual([{ id: b.value.specialOverrides[0]!.id, date: '2026-12-01', kind: 'skipped', confirmed: true }]);
  });

  it('asPlanned overrides are confirmations', async () => {
    const { core, id } = await setup('active');
    const res = await core.specials.setOverride(id, { date: '2026-09-01', kind: 'asPlanned', confirmed: false });
    expect(res.ok && res.value.specialOverrides[0]!.confirmed).toBe(true);
  });

  it('invalid overrides are rejected', async () => {
    const { core, id } = await setup('active');
    expect(issueKeys(await core.specials.setOverride(id, { date: '2026-11-01', kind: 'changed', confirmed: false }))).toEqual([
      'err.override.amount',
    ]);
  });

  it('closed loans are read-only', async () => {
    const { core, id } = await setup('closed');
    expect(issueKeys(await core.specials.setOverride(id, { date: '2026-11-01', kind: 'skipped', confirmed: false }))).toEqual([
      'err.lifecycle.invalid',
    ]);
  });

  it('removeOverride', async () => {
    const { core, id } = await setup('active', { overrides: [{ id: 'o', date: '2025-03-01', kind: 'skipped', confirmed: true }] });
    const res = await core.specials.removeOverride(id, 'o');
    expect(res.ok && res.value.specialOverrides).toEqual([]);
    const missing = await core.specials.removeOverride(id, 'nope');
    expect(missing.ok && missing.value.specialOverrides).toEqual([]);
  });

  it('confirmPastAsPlanned confirms existing overrides in place and adds asPlanned ones', async () => {
    const { core, id } = await setup('active', {
      overrides: [
        { id: 'chg', date: '2025-01-01', kind: 'changed', amount: '500.00', confirmed: false },
        { id: 'fut', date: '2027-01-01', kind: 'skipped', confirmed: false },
      ],
    });
    const res = await core.specials.confirmPastAsPlanned(id);
    if (!res.ok) throw new Error('confirm failed');
    const os = res.value.specialOverrides;
    // 2024-07 … 2026-10 = 28 past rows.
    expect(os).toHaveLength(29);
    expect(os[0]).toEqual({ id: 'chg', date: '2025-01-01', kind: 'changed', amount: '500.00', confirmed: true });
    expect(os[1]).toEqual({ id: 'fut', date: '2027-01-01', kind: 'skipped', confirmed: false });
    expect(os.slice(2).every((o) => o.kind === 'asPlanned' && o.confirmed && o.date <= TODAY)).toBe(true);
    // Idempotent.
    const again = await core.specials.confirmPastAsPlanned(id);
    expect(again.ok && again.value.specialOverrides).toEqual(os);
  });

  it('confirmPastAsPlanned on an offer changes nothing', async () => {
    const { core, id } = await setup('offer');
    const res = await core.specials.confirmPastAsPlanned(id);
    expect(res.ok && res.value.specialOverrides).toEqual([]);
  });

  // §5.11: closed loans are read-only except name, lender, notes.
  it('closed loans: removeOverride and confirmPastAsPlanned are rejected', async () => {
    const { core, id } = await setup('closed', { overrides: [{ id: 'o', date: '2025-03-01', kind: 'skipped', confirmed: true }] });
    expect(issueKeys(await core.specials.removeOverride(id, 'o'))).toEqual(['err.lifecycle.invalid']);
    expect(issueKeys(await core.specials.confirmPastAsPlanned(id))).toEqual(['err.lifecycle.invalid']);
  });
});

describe('settings and init', () => {
  it('update merges the patch and pins the schema version', async () => {
    const ports = inMemoryPorts();
    const core = createCore(ports);
    const s = await core.settings.update({ language: 'de', schemaVersion: 99 });
    expect(s.language).toBe('de');
    expect(s.schemaVersion).toBe(1);
    expect(await ports.store.settings.get()).toEqual(s);
    const t = await core.settings.update({ appearance: 'dark' });
    expect(t).toEqual({ ...s, appearance: 'dark' });
  });

  it('template uses the current settings for notification defaults', async () => {
    const core = createCore(inMemoryPorts(TODAY));
    await core.settings.update({
      notifications: { ...defaultSettings().notifications, newLoanDefaults: { monthlyBreakdown: true, fixedRateEndMonthsBefore: [3] } },
    });
    const t = await core.loans.template();
    expect(t.notifications).toEqual({ monthlyBreakdown: true, fixedRateEndMonthsBefore: [3] });
    expect(t.status).toBe('offer');
    expect(t.name).toBe('');
  });

  it('init on a store already at the current version keeps data', async () => {
    const ports = inMemoryPorts(TODAY);
    await ports.store.meta.set('schemaVersion', '1');
    await ports.store.loans.save(loan());
    await createCore(ports).init();
    expect(await ports.store.loans.list()).toEqual([loan()]);
    expect(await ports.store.meta.get('schemaVersion')).toBe('1');
  });

  it('init fails (and does not bump the version) when a migration is missing', async () => {
    const store = inMemoryStore();
    const ports: CorePorts = { ...inMemoryPorts(TODAY), store };
    await store.meta.set('schemaVersion', '0');
    await expect(createCore(ports).init()).rejects.toThrow('Missing migration v0 -> v1');
    expect(await store.meta.get('schemaVersion')).toBe('0');
  });

  // Data written by a newer app version must not be relabelled as the current version.
  it.each(['2', 'garbage'])('init refuses schema version %s and leaves it unchanged', async (v) => {
    const ports = inMemoryPorts(TODAY);
    await ports.store.meta.set('schemaVersion', v);
    await expect(createCore(ports).init()).rejects.toThrow('Unsupported schema version');
    expect(await ports.store.meta.get('schemaVersion')).toBe(v);
  });
});
