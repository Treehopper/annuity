/**
 * In-memory core ports for frontend tests (mirrors packages/core/test/inMemoryPorts.ts).
 * Type-only imports from the core, so jest.mock factories (via panelCore) may use it.
 */
import type { CorePorts, DataStore, FileGateway, Loan, NotificationScheduler, Settings } from '@alp/core';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function memoryStore(): DataStore {
  const loans = new Map<string, Loan>();
  let settings: Settings | undefined;
  const meta = new Map<string, string>();
  const store: DataStore = {
    loans: {
      list: async () => [...loans.values()].map(clone),
      get: async (id) => (loans.has(id) ? clone(loans.get(id)) : undefined),
      save: async (l) => void loans.set(l.id, clone(l)),
      delete: async (id) => void loans.delete(id),
      listChanges: async (since) => [...loans.values()].filter((l) => l.updatedAt > since).map(clone),
    },
    settings: {
      get: async () => (settings ? clone(settings) : undefined),
      save: async (s) => void (settings = clone(s)),
    },
    meta: {
      get: async (k) => meta.get(k),
      set: async (k, v) => void meta.set(k, v),
    },
    // Single-threaded and in-memory: run directly; a failure rolls back via a snapshot.
    transaction: async (fn) => {
      const snap = { loans: new Map(loans), settings, meta: new Map(meta) };
      try {
        return await fn(store);
      } catch (e) {
        loans.clear();
        snap.loans.forEach((v, k) => loans.set(k, v));
        settings = snap.settings;
        meta.clear();
        snap.meta.forEach((v, k) => meta.set(k, v));
        throw e;
      }
    },
  };
  return store;
}

export function fixedClock(today = '2026-10-15') {
  let t = 0;
  return { today: () => today, now: () => `${today}T09:50:${String(t++ % 60).padStart(2, '0')}Z` };
}

export function sequenceIds(prefix = 'id') {
  let n = 0;
  return { uuid: () => `${prefix}-${String(++n).padStart(4, '0')}` };
}

export const noNotifications: NotificationScheduler = { replaceAll: async () => {} };
export const noFiles: FileGateway = { share: async () => {}, pick: async () => undefined };

export function memoryPorts(today?: string): CorePorts {
  return { store: memoryStore(), clock: fixedClock(today), ids: sequenceIds(), notifications: noNotifications, files: noFiles };
}
