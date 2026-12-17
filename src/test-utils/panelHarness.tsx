/**
 * Render harness for panel and UI component tests (§4.12 rule 10).
 *
 * Test files using it should mock the native-only modules and the composition root:
 *
 *   jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
 *   jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
 *   jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));
 */
import { defaultSettings, type Loan, type Settings } from '@alp/core';
import { act, render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Dimensions, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useDraftStore } from '@/features/loanForm';
import '@/i18n';
import { useAppStore } from '@/store/appStore';
import { FixedPane } from '@/ui/layout/layout';
import { ConfirmHost } from '@/ui/overlays';
import { ThemeProvider } from '@/ui/theme/useTheme';

import { resetTestCore } from './panelCore';

export const TODAY = '2026-10-15';

/** Reference loan of the mockups (§6, golden test G8), active, today 2026-10-15. */
export function refLoan(): Loan {
  const g8: Loan = {
    id: 'g8',
    name: 'DummyBank 10y',
    lender: 'DummyBank',
    status: 'active',
    params: {
      principal: '280000.00',
      nominalRate: '0.0308',
      payoutDate: '2024-06-15',
      firstPaymentDate: '2024-07-01',
      fixedRateMonths: 120,
      payment: { mode: 'term', termMonths: 216 },
      rounding: 'bank',
    },
    specialRules: [{ id: 'r1', frequency: 'monthly', amount: '1100.00', start: '2024-07-01' }],
    specialOverrides: [{ id: 'o1', date: '2026-11-01', kind: 'changed', amount: '800.00', confirmed: false }],
    followUp: { rate: '0.0308', payment: { mode: 'keepPayment' }, keepSpecialRules: true },
    notifications: { monthlyBreakdown: false, fixedRateEndMonthsBefore: [12, 6] },
    createdAt: '2024-05-20T18:02:11Z',
    updatedAt: '2024-05-20T18:02:11Z',
  };
  g8.baseline = { params: g8.params, specialRules: g8.specialRules, followUp: g8.followUp, createdAt: '2024-06-10T07:30:00Z' };
  return g8;
}

/** Offer without special repayments (Bank B). */
export function offerLoan(): Loan {
  return { ...refLoan(), id: 'b', name: 'Bank B 10y', lender: 'Bank B', status: 'offer', baseline: undefined, specialOverrides: [], specialRules: [] };
}

export function testSettings(patch: Partial<Settings> = {}): Settings {
  return { ...defaultSettings(), disclaimerAcceptedAt: '2026-01-01T00:00:00Z', ...patch };
}

/** Seeds the real core (in-memory) and the app store with the same loans and settings. */
export async function seed(loans: Loan[] = [refLoan(), offerLoan()], settings: Settings = testSettings(), today = TODAY) {
  const tc = await resetTestCore({ loans, settings, today });
  useDraftStore.setState({ drafts: {} });
  useAppStore.setState({ ready: true, loans, settings, today, lastDeleted: undefined, loadError: undefined });
  return tc;
}

/** Sets the window size, which decides the layout class (compact < 600 ≤ medium < 840 ≤ expanded). */
export async function setWindowWidth(width: number, height = 900) {
  const dims = { width, height, scale: 2, fontScale: 1 };
  await act(() => Dimensions.set({ window: dims, screen: dims }));
}

/**
 * The jest View mock's measureInWindow never calls back, so anchored menus (§6.5 ⋮) would
 * never open. Make it report a 44×44 anchor at (x, y).
 */
export function mockMeasureInWindow(x = 300, y = 10) {
  const proto = (View as unknown as { prototype: { measureInWindow: jest.Mock } }).prototype;
  proto.measureInWindow.mockImplementation((cb: (x: number, y: number, w: number, h: number) => void) => cb(x, y, 44, 44));
  return proto.measureInWindow;
}

/** Renders `ui` in a pane of the given width with theme, safe area and the confirm dialog host. */
export function renderPanel(ui: ReactElement, { width = 360 }: { width?: number } = {}) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <FixedPane width={width}>{ui}</FixedPane>
        <ConfirmHost />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}
