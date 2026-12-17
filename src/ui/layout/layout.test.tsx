import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { mockMeasureInWindow, setWindowWidth } from '@/test-utils/panelHarness';

import { palettes } from '../theme/palettes';
import { ThemeProvider } from '../theme/useTheme';

import { usePanelChrome, useChromeState, type PanelChrome } from './chrome';
import { FixedPane, Pane, layoutClassFor, listPaneWidth, useLayoutClass, usePaneWidth } from './layout';
import { NavBar } from './NavBar';
import { PanelHost } from './PanelHost';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));
let mockPath = '/';
let mockCanDismiss = false;
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), dismissAll: jest.fn(), canDismiss: () => mockCanDismiss }, usePathname: () => mockPath }));

const c = palettes.classic.light;
const wrap = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 20 } }}>
      <ThemeProvider override={{ palette: 'classic', mode: 'light' }}>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockPath = '/';
});
afterAll(() => setWindowWidth(750, 1334));

describe('layout classes (§4.12)', () => {
  it('by window width', () => {
    expect(layoutClassFor(0)).toBe('compact');
    expect(layoutClassFor(599)).toBe('compact');
    expect(layoutClassFor(600)).toBe('medium');
    expect(layoutClassFor(839)).toBe('medium');
    expect(layoutClassFor(840)).toBe('expanded');
    expect(listPaneWidth('medium')).toBe(320);
    expect(listPaneWidth('compact')).toBe(320);
    expect(listPaneWidth('expanded')).toBe(360);
  });

  function Probe() {
    return <Text testID="probe">{`${useLayoutClass()} ${usePaneWidth()}`}</Text>;
  }

  it('useLayoutClass follows window resizes; usePaneWidth falls back to the window', async () => {
    await setWindowWidth(500);
    await render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('compact 500');
    await setWindowWidth(900);
    expect(screen.getByTestId('probe')).toHaveTextContent('expanded 900');
  });

  it('FixedPane provides a fixed width', async () => {
    await setWindowWidth(900);
    await render(
      <FixedPane width={360}>
        <Probe />
      </FixedPane>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('expanded 360');
  });

  it('Pane measures itself (§4.12 rule 6)', async () => {
    await setWindowWidth(1000);
    await render(
      <Pane initialWidth={320}>
        <Probe />
      </Pane>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('expanded 320');
    const pane = screen.getByTestId('probe').parent!;
    await fireEvent(pane, 'layout', { nativeEvent: { layout: { width: 640.4, height: 100, x: 0, y: 0 } } });
    expect(screen.getByTestId('probe')).toHaveTextContent('expanded 640');
    // Same width: no state change.
    await fireEvent(pane, 'layout', { nativeEvent: { layout: { width: 640, height: 50, x: 0, y: 0 } } });
    expect(screen.getByTestId('probe')).toHaveTextContent('expanded 640');
  });

  it('Pane without initial width uses the window until measured', async () => {
    await setWindowWidth(700);
    await render(
      <Pane>
        <Probe />
      </Pane>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('medium 700');
  });
});

describe('NavBar', () => {
  const tablist = () => screen.container.queryAll((n) => n.props.accessibilityRole === 'tablist')[0]!;

  it('tabs: Loans active outside settings; tapping Settings navigates', async () => {
    await wrap(<NavBar variant="tabs" />);
    expect(screen.getByRole('tab', { name: 'Loans' }).props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByRole('tab', { name: 'Settings' }).props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByText('[wallet]')).toBeTruthy();
    expect(screen.getByText('[settings-outline]')).toBeTruthy();
    expect(StyleSheet.flatten(tablist().props.style)).toMatchObject({ flexDirection: 'row', paddingBottom: 20 });
    await fireEvent.press(screen.getByTestId('tab-settings'));
    expect(router.replace).toHaveBeenCalledWith('/settings');
    // Already at the root of the active tab: nothing to do.
    await fireEvent.press(screen.getByTestId('tab-loans'));
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('rail: Settings active under /settings/*; tapping it returns to the settings root', async () => {
    mockPath = '/settings/theme';
    await wrap(<NavBar variant="rail" />);
    expect(screen.getByRole('tab', { name: 'Settings' }).props.accessibilityState).toEqual({ selected: true });
    expect(StyleSheet.flatten(tablist().props.style)).toMatchObject({ flexDirection: 'column', width: 84 });
    expect(StyleSheet.flatten(screen.getByText('Settings').props.style).color).toBe(c.primary);
    await fireEvent.press(screen.getByTestId('tab-settings'));
    expect(router.replace).toHaveBeenLastCalledWith('/settings');
    await fireEvent.press(screen.getByTestId('tab-loans'));
    expect(router.replace).toHaveBeenLastCalledWith('/');
  });

  it('a nested loans route: tapping Loans goes back to the overview', async () => {
    mockPath = '/loan/g8';
    await wrap(<NavBar variant="tabs" />);
    await fireEvent.press(screen.getByTestId('tab-loans'));
    expect(router.dismissAll).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  // Regression: replace alone left the pushed screens of the stack underneath the overview.
  it('a pushed stack is dismissed before returning to the tab root', async () => {
    mockPath = '/loan/g8/schedule';
    mockCanDismiss = true;
    try {
      await wrap(<NavBar variant="tabs" />);
      await fireEvent.press(screen.getByTestId('tab-loans'));
      const order = (fn: unknown) => (fn as jest.Mock).mock.invocationCallOrder[0]!;
      expect(order(router.dismissAll)).toBeLessThan(order(router.replace));
      expect(router.replace).toHaveBeenCalledWith('/');
    } finally {
      mockCanDismiss = false;
    }
  });
});

describe('PanelHost (§4.12 rule 7)', () => {
  beforeEach(() => mockMeasureInWindow());

  function Panel({ chrome }: { chrome: PanelChrome }) {
    usePanelChrome(chrome, [chrome]);
    return <Text>content</Text>;
  }

  it('stack: back arrow, title, badge, primary actions as buttons, others in ⋮', async () => {
    const onBack = jest.fn();
    const save = jest.fn();
    const add = jest.fn();
    const del = jest.fn();
    const chrome: PanelChrome = {
      title: 'DummyBank 10y',
      badge: { status: 'active', label: 'Active' },
      actions: [
        { key: 'add', label: 'Add', icon: 'add', primary: true, onPress: add },
        { key: 'save', label: 'Save', primary: true, onPress: save, disabled: true },
        { key: 'del', label: 'Delete', onPress: del, destructive: true },
      ],
    };
    await wrap(
      <PanelHost onBack={onBack} testID="host">
        <Panel chrome={chrome} />
      </PanelHost>,
    );
    expect(screen.getByText('content')).toBeTruthy();
    expect(screen.getByTestId('header-title')).toHaveTextContent('DummyBank 10y');
    expect(StyleSheet.flatten(screen.getByTestId('header-title').props.style).fontSize).toBe(22);
    expect(screen.getByLabelText('Active')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('header-back'));
    expect(onBack).toHaveBeenCalled();
    expect(screen.getByLabelText('Back')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('action-add'));
    expect(add).toHaveBeenCalled();
    expect(screen.getByTestId('action-save').props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(screen.getByTestId('action-save'));
    expect(save).not.toHaveBeenCalled();

    expect(screen.queryByText('Delete')).toBeNull();
    await fireEvent.press(screen.getByTestId('header-menu'));
    await fireEvent.press(screen.getByTestId('menu-del'));
    expect(del).toHaveBeenCalled();
  });

  it('pane: toolbar style, no back arrow, no menu without secondary actions', async () => {
    await wrap(
      <PanelHost variant="pane">
        <Panel chrome={{ title: 'Loans' }} />
      </PanelHost>,
    );
    expect(screen.queryByTestId('header-back')).toBeNull();
    expect(screen.queryByTestId('header-menu')).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('header-title').props.style).fontSize).toBe(18);
    expect(StyleSheet.flatten(screen.getByTestId('header-title').parent!.props.style).backgroundColor).toBe(c.surface);
  });

  it('empty chrome renders an empty title', async () => {
    await wrap(
      <PanelHost>
        <Text>x</Text>
      </PanelHost>,
    );
    expect(screen.getByTestId('header-title')).toHaveTextContent('');
  });

  it('usePanelChrome outside a host is a no-op', async () => {
    await render(<Panel chrome={{ title: 'Nowhere' }} />);
    expect(screen.getByText('content')).toBeTruthy();
  });

  it('useChromeState holds the declared chrome', async () => {
    let state: PanelChrome | undefined;
    function Holder() {
      const [chrome] = useChromeState();
      state = chrome;
      return null;
    }
    await render(<Holder />);
    expect(state).toEqual({});
  });
});
