/**
 * expo-sqlite stand-in backed by Node's built-in SQLite (node:sqlite), so the native
 * adapter runs real SQL. Exclusive transactions are serialized like separate connections.
 */
import { DatabaseSync } from 'node:sqlite';

type Param = string | number | null;

export interface FakeDb {
  name: string;
  raw: DatabaseSync;
  execAsync(sql: string): Promise<void>;
  getAllAsync<T>(sql: string, ...params: Param[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, ...params: Param[]): Promise<T | null>;
  runAsync(sql: string, ...params: Param[]): Promise<{ changes: number }>;
  withExclusiveTransactionAsync(fn: (tx: FakeDb) => Promise<void>): Promise<void>;
}

const databases = new Map<string, DatabaseSync>();

export function resetFakeSqlite() {
  databases.forEach((d) => d.close());
  databases.clear();
}

function wrap(name: string, raw: DatabaseSync): FakeDb {
  let queue: Promise<unknown> = Promise.resolve();
  const plain = (r: unknown) => (r ? { ...(r as object) } : r);
  const db: FakeDb = {
    name,
    raw,
    execAsync: async (sql) => void raw.exec(sql),
    getAllAsync: async <T>(sql: string, ...p: Param[]) => raw.prepare(sql).all(...p).map(plain) as T[],
    getFirstAsync: async <T>(sql: string, ...p: Param[]) => (plain(raw.prepare(sql).get(...p)) ?? null) as T | null,
    runAsync: async (sql, ...p) => ({ changes: Number(raw.prepare(sql).run(...p).changes) }),
    withExclusiveTransactionAsync(fn) {
      const run = queue.then(async () => {
        raw.exec('BEGIN EXCLUSIVE');
        try {
          await fn(db);
          raw.exec('COMMIT');
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
  };
  return db;
}

export const openDatabaseAsync = jest.fn(async (name: string) => {
  let raw = databases.get(name);
  if (!raw) databases.set(name, (raw = new DatabaseSync(':memory:')));
  return wrap(name, raw);
});
