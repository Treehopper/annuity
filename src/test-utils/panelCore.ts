/**
 * Real core over in-memory ports for UI tests. Kept free of app imports so it can back
 * a `jest.mock('@/composition', …)` factory:
 *
 *   jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
 */
import { createCore, defaultSettings, type Core, type DataStore, type Loan, type Settings } from '@alp/core';

import { memoryStore, noFiles, noNotifications } from './memoryPorts';

export interface TestCore {
  core: Core;
  store: DataStore;
}

let current: TestCore | undefined;

/** Fresh core with the given loans and settings, fixed date, sequential ids. */
export async function resetTestCore(opts: { loans?: Loan[]; settings?: Settings; today?: string } = {}): Promise<TestCore> {
  const today = opts.today ?? '2026-10-15';
  const store = memoryStore();
  let n = 0;
  let t = 0;
  const core = createCore({
    store,
    clock: { today: () => today, now: () => `${today}T10:00:${String(t++ % 60).padStart(2, '0')}Z` },
    ids: { uuid: () => `id-${++n}` },
    notifications: noNotifications,
    files: noFiles,
  });
  for (const l of opts.loans ?? []) await store.loans.save(l);
  await store.settings.save(opts.settings ?? defaultSettings());
  current = { core, store };
  return current;
}

export const compositionMock = {
  getCore(): Core {
    if (!current) throw new Error('resetTestCore() not called');
    return current.core;
  },
};
