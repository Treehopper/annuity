import { renderHook } from '@testing-library/react-native';

import { useAppStore } from '@/store/appStore';
import type { LayoutClass } from '@/ui/layout/layout';

import { useLoanNavigation } from './navigation';

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: jest.fn(() => false),
  canDismiss: jest.fn(() => false),
  dismissAll: jest.fn(),
};
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
}));

let mockClass: LayoutClass = 'compact';
jest.mock('@/ui/layout/layout', () => ({ useLayoutClass: () => mockClass }));
jest.mock('@/composition', () => ({ getCore: () => ({}) }));

const loans = (...ids: string[]) => useAppStore.setState({ loans: ids.map((id) => ({ id }) as never) });

async function nav(cls: LayoutClass) {
  mockClass = cls;
  return (await renderHook(() => useLoanNavigation())).result.current;
}

type Nav = Awaited<ReturnType<typeof nav>>;

/** Route calls in order, e.g. ['push /loan/a']. */
const calls = () =>
  (['push', 'replace', 'back', 'dismissAll'] as const)
    .flatMap((m) => mockRouter[m].mock.calls.map((args, i) => ({ m, args, order: mockRouter[m].mock.invocationCallOrder[i]! })))
    .sort((a, b) => a.order - b.order)
    .map(({ m, args }) => [m, ...args].join(' '));

beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockReturnValue(false);
  mockRouter.canDismiss.mockReturnValue(false);
  loans();
});

describe('compact pushes screens (§4.12 rule 3)', () => {
  it.each([
    ['selectLoan', (n: Nav) => n.selectLoan('a'), '/loan/a'],
    ['createLoan', (n: Nav) => n.createLoan(), '/loan/new'],
    ['editLoan', (n: Nav) => n.editLoan('a'), '/loan/a/edit'],
    ['openSchedule', (n: Nav) => n.openSchedule('a'), '/loan/a/schedule'],
    ['openSchedule with date', (n: Nav) => n.openSchedule('a', '2026-11-01'), '/loan/a/schedule?date=2026-11-01'],
    ['openSpecials', (n: Nav) => n.openSpecials('a'), '/loan/a/special'],
    ['openSpecials with date', (n: Nav) => n.openSpecials('a', '2026-11-01'), '/loan/a/special?date=2026-11-01'],
    ['settings', (n: Nav) => n.settings(), '/settings'],
    ['settings/theme', (n: Nav) => n.settings('theme'), '/settings/theme'],
  ])('%s', async (_name, run, href) => {
    run(await nav('compact'));
    expect(calls()).toEqual([`push ${href}`]);
  });
});

describe.each(['medium', 'expanded'] as const)('%s replaces the detail pane', (cls) => {
  it('for every intent', async () => {
    const n = await nav(cls);
    n.selectLoan('a');
    n.createLoan();
    n.editLoan('a');
    n.openSchedule('a', '2026-11-01');
    n.settings('backup');
    expect(calls()).toEqual(['replace /loan/a', 'replace /loan/new', 'replace /loan/a/edit', 'replace /loan/a/schedule?date=2026-11-01', 'replace /settings/backup']);
  });
});

describe('back', () => {
  it('goes back when there is history', async () => {
    mockRouter.canGoBack.mockReturnValue(true);
    const n = await nav('compact');
    n.backToOverview();
    n.backToLoan('a');
    n.backToSettings();
    expect(calls()).toEqual(['back', 'back', 'back']);
  });

  it('otherwise replaces with the parent route (deep link, reload)', async () => {
    const n = await nav('compact');
    n.backToOverview();
    n.backToLoan('a');
    n.backToSettings();
    expect(calls()).toEqual(['replace /', 'replace /loan/a', 'replace /settings']);
  });
});

describe('after save (§6.2)', () => {
  afterEach(() => jest.useRealTimers());

  it('a second new loan in compact: overview becomes root, detail pushed on top', async () => {
    jest.useFakeTimers();
    mockRouter.canDismiss.mockReturnValue(true);
    loans('a', 'b');
    (await nav('compact')).afterSave('b', true);
    expect(calls()).toEqual(['dismissAll', 'replace /']);
    jest.runAllTimers();
    expect(calls()).toEqual(['dismissAll', 'replace /', 'push /loan/b']);
  });

  it('a second new loan without a stack to dismiss', async () => {
    jest.useFakeTimers();
    loans('a', 'b');
    (await nav('compact')).afterSave('b', true);
    jest.runAllTimers();
    expect(calls()).toEqual(['replace /', 'push /loan/b']);
  });

  it('other new loans replace the form with their detail', async () => {
    loans('a');
    (await nav('compact')).afterSave('a', true);
    loans('a', 'b', 'c');
    (await nav('compact')).afterSave('c', true);
    loans('a', 'b');
    (await nav('medium')).afterSave('b', true);
    expect(calls()).toEqual(['replace /loan/a', 'replace /loan/c', 'replace /loan/b']);
  });

  it('an edited loan goes back to its detail', async () => {
    loans('a', 'b');
    (await nav('compact')).afterSave('a', false);
    mockRouter.canGoBack.mockReturnValue(true);
    (await nav('compact')).afterSave('a', false);
    // Two-pane history is stale (it only replaces): always go to the edited loan (regression).
    (await nav('expanded')).afterSave('a', false);
    expect(calls()).toEqual(['replace /loan/a', 'back', 'replace /loan/a']);
  });
});

describe('two-pane back ignores stale history (regression)', () => {
  it.each(['medium', 'expanded'] as const)('%s', async (cls) => {
    mockRouter.canGoBack.mockReturnValue(true);
    const n = await nav(cls);
    n.backToLoan('b');
    n.backToOverview();
    n.backToSettings();
    expect(calls()).toEqual(['replace /loan/b', 'replace /', 'replace /settings']);
  });
});

describe('after delete (§6.2)', () => {
  it('two-pane: deleting another loan than the one shown (or with the new-loan form open) changes nothing', async () => {
    loans('a', 'b');
    (await nav('expanded')).afterDelete('c', 'a');
    (await nav('medium')).afterDelete('c', 'new');
    loans('a');
    (await nav('expanded')).afterDelete('b', 'a');
    expect(calls()).toEqual([]);
  });

  it('two-pane: deleting the loan shown leaves its pane; compact ignores the shown id', async () => {
    loans('a', 'b');
    (await nav('expanded')).afterDelete('c', 'c');
    (await nav('compact')).afterDelete('c', 'a');
    expect(calls()).toEqual(['replace /', 'replace /']);
  });

  it('one loan left: its detail', async () => {
    mockRouter.canDismiss.mockReturnValue(true);
    loans('b');
    (await nav('compact')).afterDelete();
    expect(calls()).toEqual(['dismissAll', 'replace /loan/b']);
  });

  it('none or several left: the overview', async () => {
    (await nav('compact')).afterDelete();
    loans('a', 'b');
    (await nav('medium')).afterDelete();
    expect(calls()).toEqual(['replace /', 'replace /']);
  });
});

it('the returned object is stable while the layout class stays the same', async () => {
  mockClass = 'compact';
  const { result, rerender } = await renderHook(() => useLoanNavigation());
  const first = result.current;
  await rerender({});
  expect(result.current).toBe(first);
  mockClass = 'medium';
  await rerender({});
  expect(result.current).not.toBe(first);
});
