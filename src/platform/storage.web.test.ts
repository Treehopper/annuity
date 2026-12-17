import 'fake-indexeddb/auto';

import type { DataStore } from '@alp/core';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';

import { describeDataStoreContract, loanFixture } from '@/test-utils/dataStoreContract';

let mod: typeof import('./storage.web');
let persist: jest.Mock;

type OpenDB = typeof openDB;

/** New, empty database and a freshly loaded adapter; `wrapOpen` may wrap idb's openDB. */
function fresh(wrapOpen?: (real: OpenDB) => OpenDB): DataStore {
  globalThis.indexedDB = new IDBFactory();
  persist = jest.fn(async () => true);
  Object.defineProperty(globalThis.navigator, 'storage', { value: { persist }, configurable: true });
  jest.isolateModules(() => {
    if (wrapOpen) {
      const real = jest.requireActual<typeof import('idb')>('idb');
      jest.doMock('idb', () => ({ ...real, openDB: wrapOpen(real.openDB) }));
    }
    mod = jest.requireActual('./storage.web');
  });
  jest.dontMock('idb');
  return mod.createDataStore();
}

describe('IndexedDB DataStore (§4.1, §4.6)', () => {
  describeDataStoreContract(fresh, () => mod.createDataStore());

  it('uses only the database "annuity-loan-planner" with the three stores', async () => {
    const s = fresh();
    await s.loans.save(loanFixture('a'));
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).toEqual(['annuity-loan-planner']);
    const raw = await openDB('annuity-loan-planner');
    expect([...raw.objectStoreNames].sort()).toEqual(['loans', 'meta', 'settings']);
    expect(await raw.get('loans', 'a')).toMatchObject({ id: 'a' });
    raw.close();
  });

  it('requests persistent storage once, on the first write (§4.6)', async () => {
    const s = fresh();
    await s.loans.list();
    await s.settings.get();
    expect(persist).not.toHaveBeenCalled();
    await s.loans.save(loanFixture('a'));
    await s.meta.set('k', 'v');
    await s.transaction(async (tx) => tx.loans.delete('a'));
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('a read-only transaction writes nothing and does not request persistence', async () => {
    const s = fresh();
    expect(await s.transaction(async (tx) => (await tx.loans.list()).length)).toBe(0);
    expect(persist).not.toHaveBeenCalled();
  });

  it('keeps working when persistence is unavailable or refused', async () => {
    let s = fresh();
    persist.mockRejectedValue(new Error('denied'));
    await s.loans.save(loanFixture('a'));
    expect(await s.loans.get('a')).toBeDefined();

    s = fresh();
    Object.defineProperty(globalThis.navigator, 'storage', { value: undefined, configurable: true });
    await s.loans.save(loanFixture('b'));
    expect(await s.loans.get('b')).toBeDefined();
  });

  it('returns copies of buffered values inside a transaction', async () => {
    const s = fresh();
    await s.transaction(async (tx) => {
      await tx.loans.save(loanFixture('a'));
      const got = (await tx.loans.get('a'))!;
      got.name = 'mutated';
      expect((await tx.loans.get('a'))!.name).toBe('a');
      const listed = await tx.loans.list();
      listed[0]!.name = 'mutated';
      expect((await tx.loans.list())[0]!.name).toBe('a');
    });
  });
});

/** Minimal Web Locks API: one FIFO queue per lock name, exclusive mode only. */
function fakeLocks() {
  const queues = new Map<string, Promise<unknown>>();
  const request = jest.fn((name: string, cb: () => Promise<unknown>) => {
    const run = (queues.get(name) ?? Promise.resolve()).then(() => cb());
    queues.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  });
  return { request };
}

describe('IndexedDB DataStore with Web Locks (§4.6)', () => {
  let locks: ReturnType<typeof fakeLocks>;
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');

  beforeEach(() => {
    locks = fakeLocks();
    Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true });
  });

  afterAll(() => {
    if (original) Object.defineProperty(globalThis.navigator, 'locks', original);
    else delete (globalThis.navigator as { locks?: unknown }).locks;
  });

  describeDataStoreContract(fresh, () => mod.createDataStore());

  it('serializes writes and transactions through the "annuity-loan-planner:tx" lock', async () => {
    const s = fresh();
    await s.loans.save(loanFixture('a'));
    await s.transaction(async (tx) => tx.loans.delete('a'));
    expect(locks.request).toHaveBeenCalledTimes(2);
    for (const call of locks.request.mock.calls) expect(call[0]).toBe('annuity-loan-planner:tx');
  });

  it('nested transactions do not take the lock again (no deadlock)', async () => {
    const s = fresh();
    await s.transaction(async (tx) => tx.transaction(async (tx2) => tx2.loans.save(loanFixture('a'))));
    expect(locks.request).toHaveBeenCalledTimes(1);
    expect(await s.loans.get('a')).toBeDefined();
  });
});

describe('IndexedDB connection recovery', () => {
  it('reopens the database after the browser terminated the connection', async () => {
    let terminated: (() => void) | undefined;
    const open = jest.fn();
    const s = fresh((real) =>
      open.mockImplementation((name: string, version: number, cbs: Parameters<OpenDB>[2]) => {
        terminated = cbs?.terminated;
        return real(name, version, cbs);
      }) as unknown as OpenDB,
    );
    await s.loans.save(loanFixture('a'));
    await s.loans.list();
    expect(open).toHaveBeenCalledTimes(1);
    terminated!();
    expect((await s.loans.list()).map((l) => l.id)).toEqual(['a']);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('a failed open is retried on next use', async () => {
    const open = jest.fn();
    const s = fresh((real) => open.mockRejectedValueOnce(new Error('blocked')).mockImplementation(real) as unknown as OpenDB);
    await expect(s.loans.list()).rejects.toThrow('blocked');
    await s.loans.save(loanFixture('a'));
    expect((await s.loans.list()).map((l) => l.id)).toEqual(['a']);
    expect(open).toHaveBeenCalledTimes(2);
  });
});
