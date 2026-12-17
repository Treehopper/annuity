import { createCore, type Core, type Loan } from '@alp/core';
import { renderHook } from '@testing-library/react-native';

import i18n from '@/i18n';
import { useAppStore } from '@/store/appStore';
import { memoryPorts } from '@/test-utils/memoryPorts';
import { askConfirm } from '@/ui/overlays';

import { useLoanMenu } from './loanActions';
import type { LoanNavigation } from './navigation';

let mockCore: Core;
jest.mock('@/composition', () => ({ getCore: () => mockCore }));
jest.mock('@/ui/overlays', () => ({ askConfirm: jest.fn() }));
const confirm = askConfirm as jest.MockedFunction<typeof askConfirm>;

const nav = () =>
  ({
    createLoan: jest.fn(),
    editLoan: jest.fn(),
    afterSave: jest.fn(),
    afterDelete: jest.fn(),
  }) as unknown as LoanNavigation & Record<'createLoan' | 'editLoan' | 'afterSave' | 'afterDelete', jest.Mock>;

const st = () => useAppStore.getState();
const byId = (id: string) => st().loans.find((l) => l.id === id)!;

async function loanWithStatus(status: Loan['status']): Promise<Loan> {
  const tpl = await st().newLoanTemplate();
  const res = await st().saveLoan({ ...tpl, name: 'DummyBank 10y' }, { isNew: true });
  if (!res.ok) throw new Error('invalid');
  if (status !== 'offer') await st().lifecycle(res.value.id, 'activate');
  if (status === 'closed') await st().lifecycle(res.value.id, 'close');
  return byId(res.value.id);
}

async function menu(loan: Loan | undefined, n = nav()) {
  const { result } = await renderHook(() => useLoanMenu(loan, n));
  return { actions: result.current, n, press: (key: string) => result.current.find((a) => a.key === key)!.onPress() };
}

beforeAll(() => i18n.changeLanguage('en'));
beforeEach(async () => {
  mockCore = createCore(memoryPorts());
  useAppStore.setState({ loans: [], lastDeleted: undefined });
  confirm.mockReset().mockResolvedValue(true);
});

describe('⋮ menu by status (§6.5, §5.11)', () => {
  it('no loan: no actions', async () => {
    expect((await menu(undefined)).actions).toEqual([]);
  });

  it.each([
    ['offer', ['newLoan', 'edit', 'duplicate', 'activate', 'delete']],
    ['active', ['newLoan', 'edit', 'duplicate', 'revert', 'close', 'rebaseline', 'delete']],
    ['closed', ['newLoan', 'edit', 'duplicate', 'reopen', 'delete']],
  ] as const)('%s', async (status, keys) => {
    const { actions } = await menu(await loanWithStatus(status));
    expect(actions.map((a) => a.key)).toEqual(keys);
    expect(actions.every((a) => a.label && !a.label.startsWith('menu.'))).toBe(true);
    expect(actions.filter((a) => a.destructive).map((a) => a.key)).toEqual(['delete']);
  });

  it('labels are translated', async () => {
    const { actions } = await menu(await loanWithStatus('offer'));
    expect(actions.find((a) => a.key === 'activate')!.label).toBe('Mark as active');
  });
});

describe('actions', () => {
  it('new loan and edit report intents', async () => {
    const loan = await loanWithStatus('offer');
    const { press, n } = await menu(loan);
    await press('newLoan');
    await press('edit');
    expect(n.createLoan).toHaveBeenCalled();
    expect(n.editLoan).toHaveBeenCalledWith(loan.id);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('duplicate saves a copy and shows it as a new loan', async () => {
    const loan = await loanWithStatus('active');
    const { press, n } = await menu(loan);
    await press('duplicate');
    const copy = st().loans.find((l) => l.id !== loan.id)!;
    expect(copy).toMatchObject({ name: 'DummyBank 10y (copy)', status: 'offer' });
    expect(n.afterSave).toHaveBeenCalledWith(copy.id, true);
  });

  it('duplicate of a vanished loan does not navigate', async () => {
    const loan = await loanWithStatus('offer');
    await mockCore.loans.delete(loan.id);
    const { press, n } = await menu(loan);
    await press('duplicate');
    expect(n.afterSave).not.toHaveBeenCalled();
  });

  it.each([
    ['offer', 'activate', 'active', 'Mark as active?', 'The current parameters and special repayment rules are frozen as the original plan.'],
    ['active', 'revert', 'offer', 'Revert to offer?', 'The original plan is discarded. Corrections are kept.'],
    ['active', 'close', 'closed', 'Mark as closed?', 'Closed loans are read-only and get no notifications.'],
    ['active', 'rebaseline', 'active', 'Re-baseline?', 'The original plan is replaced with the current parameters and rules. Corrections are kept.'],
    ['closed', 'reopen', 'active', 'Reopen loan?', 'The loan becomes active again, including its original plan.'],
  ] as const)('%s → %s asks for confirmation, then applies', async (from, key, to, title, text) => {
    const loan = await loanWithStatus(from);
    const { press } = await menu(loan);
    await press(key);
    expect(confirm).toHaveBeenCalledWith({ title, text, confirmLabel: 'Confirm', cancelLabel: 'Cancel', destructive: false });
    expect(byId(loan.id).status).toBe(to);
  });

  it('rebaseline replaces the baseline', async () => {
    const loan = await loanWithStatus('active');
    const before = loan.baseline!.createdAt;
    await (await menu(loan)).press('rebaseline');
    expect(byId(loan.id).baseline!.createdAt).not.toBe(before);
  });

  it('a cancelled confirmation changes nothing', async () => {
    confirm.mockResolvedValue(false);
    const loan = await loanWithStatus('offer');
    const { press, n } = await menu(loan);
    await press('activate');
    await press('delete');
    expect(byId(loan.id)).toEqual(loan);
    expect(n.afterDelete).not.toHaveBeenCalled();
  });

  it('delete confirms destructively with the loan name, deletes and navigates', async () => {
    const loan = await loanWithStatus('offer');
    const { press, n } = await menu(loan);
    await press('delete');
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete “DummyBank 10y”?', destructive: true }));
    expect(st().loans).toEqual([]);
    expect(st().lastDeleted).toEqual(loan);
    expect(n.afterDelete).toHaveBeenCalledTimes(1);
  });
});
