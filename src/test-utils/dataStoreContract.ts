/** Shared behaviour every DataStore adapter must have (§4.5, §4.7). */
import { createCore, defaultSettings, newLoanTemplate, type DataStore, type Loan } from '@alp/core';

import { fixedClock, noFiles, noNotifications, sequenceIds } from './memoryPorts';

export function loanFixture(id: string, updatedAt = '2026-10-01T00:00:00Z', name = id): Loan {
  return { ...newLoanTemplate({ id, today: '2026-10-15', now: updatedAt, settings: defaultSettings() }), name };
}

/**
 * @param fresh returns a store over a new, empty database
 * @param reopen returns a new store instance over the same database as the last `fresh()`
 */
export function describeDataStoreContract(fresh: () => DataStore, reopen: () => DataStore) {
  let store: DataStore;
  beforeEach(() => {
    store = fresh();
  });

  describe('empty database', () => {
    it('has no loans, settings or meta', async () => {
      expect(await store.loans.list()).toEqual([]);
      expect(await store.loans.get('x')).toBeUndefined();
      expect(await store.settings.get()).toBeUndefined();
      expect(await store.meta.get('schemaVersion')).toBeUndefined();
      expect(await store.loans.listChanges('')).toEqual([]);
    });
  });

  describe('loans', () => {
    it('round-trips, replaces and deletes', async () => {
      const a = loanFixture('a');
      await store.loans.save(a);
      expect(await store.loans.get('a')).toEqual(a);
      await store.loans.save({ ...a, name: 'renamed' });
      expect(await store.loans.list()).toEqual([{ ...a, name: 'renamed' }]);
      await store.loans.delete('a');
      expect(await store.loans.get('a')).toBeUndefined();
      expect(await store.loans.list()).toEqual([]);
      await expect(store.loans.delete('missing')).resolves.toBeUndefined();
    });

    it('stores a copy: later mutation of the saved or returned object has no effect', async () => {
      const a = loanFixture('a');
      await store.loans.save(a);
      a.name = 'mutated';
      const got = (await store.loans.get('a'))!;
      expect(got.name).toBe('a');
      got.name = 'mutated too';
      expect((await store.loans.get('a'))!.name).toBe('a');
    });

    it('lists changes strictly after a timestamp (§4.9)', async () => {
      await store.loans.save(loanFixture('a', '2026-10-01T00:00:00Z'));
      await store.loans.save(loanFixture('b', '2026-10-02T00:00:00Z'));
      await store.loans.save(loanFixture('c', '2026-10-03T00:00:00Z'));
      const ids = (await store.loans.listChanges('2026-10-02T00:00:00Z')).map((l) => l.id);
      expect(ids).toEqual(['c']);
      expect((await store.loans.listChanges('2026-09-30T00:00:00Z')).map((l) => l.id).sort()).toEqual(['a', 'b', 'c']);
    });

    it('persists across store instances', async () => {
      await store.loans.save(loanFixture('a'));
      await store.settings.save(defaultSettings('de'));
      await store.meta.set('schemaVersion', '1');
      const again = reopen();
      expect((await again.loans.list()).map((l) => l.id)).toEqual(['a']);
      expect(await again.settings.get()).toEqual(defaultSettings('de'));
      expect(await again.meta.get('schemaVersion')).toBe('1');
    });
  });

  describe('settings and meta', () => {
    it('settings are a single document that is replaced on save', async () => {
      await store.settings.save(defaultSettings('en'));
      await store.settings.save({ ...defaultSettings('de'), overviewFilter: 'closed' });
      expect(await store.settings.get()).toEqual({ ...defaultSettings('de'), overviewFilter: 'closed' });
    });

    it('meta values are overwritten per key', async () => {
      await store.meta.set('schemaVersion', '1');
      await store.meta.set('preImportBackup', 'x'.repeat(10000));
      await store.meta.set('schemaVersion', '2');
      expect(await store.meta.get('schemaVersion')).toBe('2');
      expect(await store.meta.get('preImportBackup')).toHaveLength(10000);
    });
  });

  describe('transactions', () => {
    it('returns the callback result and commits all writes', async () => {
      const res = await store.transaction(async (tx) => {
        await tx.loans.save(loanFixture('a'));
        await tx.settings.save(defaultSettings());
        await tx.meta.set('k', 'v');
        return 42;
      });
      expect(res).toBe(42);
      expect((await store.loans.list()).map((l) => l.id)).toEqual(['a']);
      expect(await store.settings.get()).toEqual(defaultSettings());
      expect(await store.meta.get('k')).toBe('v');
    });

    it('reads its own writes', async () => {
      await store.loans.save(loanFixture('a', '2026-10-01T00:00:00Z'));
      await store.loans.save(loanFixture('b', '2026-10-01T00:00:00Z'));
      await store.transaction(async (tx) => {
        await tx.loans.save(loanFixture('c', '2026-10-05T00:00:00Z'));
        await tx.loans.save({ ...loanFixture('a'), name: 'A2' });
        await tx.loans.delete('b');
        await tx.settings.save({ ...defaultSettings(), palette: 'x' as never });
        await tx.meta.set('k', 'v');
        expect((await tx.loans.list()).map((l) => [l.id, l.name]).sort()).toEqual([
          ['a', 'A2'],
          ['c', 'c'],
        ]);
        expect(await tx.loans.get('b')).toBeUndefined();
        expect((await tx.loans.get('a'))!.name).toBe('A2');
        expect((await tx.loans.listChanges('2026-10-02T00:00:00Z')).map((l) => l.id)).toEqual(['c']);
        expect((await tx.settings.get())!.palette).toBe('x');
        expect(await tx.meta.get('k')).toBe('v');
        expect(await tx.meta.get('other')).toBeUndefined();
      });
    });

    it('rolls back all writes when the callback throws', async () => {
      await store.loans.save(loanFixture('a'));
      await store.meta.set('k', 'before');
      await expect(
        store.transaction(async (tx) => {
          await tx.loans.delete('a');
          await tx.loans.save(loanFixture('b'));
          await tx.meta.set('k', 'after');
          await tx.settings.save(defaultSettings());
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await store.loans.list()).map((l) => l.id)).toEqual(['a']);
      expect(await store.meta.get('k')).toBe('before');
      expect(await store.settings.get()).toBeUndefined();
    });

    it('nested transactions join the outer one', async () => {
      await expect(
        store.transaction(async (tx) => {
          const inner = await tx.transaction(async (tx2) => {
            await tx2.loans.save(loanFixture('a'));
            return 'inner';
          });
          expect(inner).toBe('inner');
          expect(await tx.loans.get('a')).toBeDefined();
          throw new Error('outer fails');
        }),
      ).rejects.toThrow();
      expect(await store.loans.list()).toEqual([]);
    });
  });

  describe('with the core', () => {
    const coreOn = (s: DataStore) => createCore({ store: s, clock: fixedClock(), ids: sequenceIds(), notifications: noNotifications, files: noFiles });

    it('init stamps the schema version; create, update and lifecycle persist', async () => {
      const core = coreOn(store);
      await core.init();
      expect(await store.meta.get('schemaVersion')).toBe('1');
      const tpl = await core.loans.template();
      const created = await core.loans.create({ ...tpl, name: 'Loan' });
      expect(created.ok).toBe(true);
      const id = created.ok ? created.value.id : '';
      await core.loans.activate(id);
      const again = coreOn(reopen());
      const stored = await again.loans.get(id);
      expect(stored?.status).toBe('active');
      expect(stored?.baseline?.params).toEqual(tpl.params);
    });

    // Two overlapping core mutations of one loan (e.g. two quick taps in the special-repayment list).
    // An adapter without transaction isolation loses one of them (read-modify-write race).
    it('concurrent edits of the same loan are not lost', async () => {
      const core = coreOn(store);
      const tpl = await core.loans.template();
      const created = await core.loans.create({ ...tpl, name: 'Loan' });
      const id = created.ok ? created.value.id : '';
      await Promise.all([
        core.specials.setOverride(id, { date: '2027-01-01', kind: 'asPlanned', confirmed: true }),
        core.specials.setOverride(id, { date: '2028-01-01', kind: 'asPlanned', confirmed: true }),
      ]);
      const dates = (await store.loans.get(id))!.specialOverrides.map((o) => o.date).sort();
      expect(dates).toEqual(['2027-01-01', '2028-01-01']);
    });

    it('concurrent settings updates are not lost', async () => {
      const core = coreOn(store);
      await Promise.all([core.settings.update({ language: 'de' }), core.settings.update({ appearance: 'dark' })]);
      expect(await store.settings.get()).toEqual(expect.objectContaining({ language: 'de', appearance: 'dark' }));
    });

    it('a failed transaction does not block later ones', async () => {
      await expect(store.transaction(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
      await store.transaction(async (tx) => tx.meta.set('after', 'yes'));
      expect(await store.meta.get('after')).toBe('yes');
    });
  });
}
