import type { DataStore } from '@alp/core';

import { describeDataStoreContract, loanFixture } from '@/test-utils/dataStoreContract';
import * as mockSqlite from '@/test-utils/fakeExpoSqlite';

// Same instance inside isolateModules, so the test can inspect the database.
jest.mock('expo-sqlite', () => mockSqlite);

let mod: typeof import('./storage.native');

function fresh(): DataStore {
  mockSqlite.resetFakeSqlite();
  mockSqlite.openDatabaseAsync.mockClear();
  jest.isolateModules(() => {
    mod = jest.requireActual('./storage.native');
  });
  return mod.createDataStore();
}

describe('expo-sqlite DataStore (§4.5)', () => {
  describeDataStoreContract(fresh, () => mod.createDataStore());

  it('opens one database in the default location with the documented schema', async () => {
    const a = fresh();
    const b = mod.createDataStore();
    await a.loans.list();
    await b.meta.get('x');
    expect(mockSqlite.openDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(mockSqlite.openDatabaseAsync).toHaveBeenCalledWith('annuity-loan-planner.db');
    const db = (await mockSqlite.openDatabaseAsync.mock.results[0]!.value) as mockSqlite.FakeDb;
    const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    expect(tables.map((t) => t.name)).toEqual(['loans', 'meta', 'settings']);
  });

  it('keeps updated_at in its column for change queries', async () => {
    const s = fresh();
    await s.loans.save(loanFixture('a', '2026-10-03T00:00:00Z'));
    const db = (await mockSqlite.openDatabaseAsync.mock.results[0]!.value) as mockSqlite.FakeDb;
    expect(await db.getFirstAsync('SELECT id, updated_at FROM loans')).toEqual({ id: 'a', updated_at: '2026-10-03T00:00:00Z' });
  });

  it('a failed open is retried on next use', async () => {
    const s = fresh();
    mockSqlite.openDatabaseAsync.mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(s.loans.list()).rejects.toThrow('disk I/O error');
    await s.loans.save(loanFixture('a'));
    expect((await s.loans.list()).map((l) => l.id)).toEqual(['a']);
    expect(mockSqlite.openDatabaseAsync).toHaveBeenCalledTimes(2);
  });
});
