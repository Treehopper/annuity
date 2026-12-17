import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import i18n from '@/i18n';
import { mockMeasureInWindow, setWindowWidth } from '@/test-utils/panelHarness';

import { AdaptiveSheet, ConfirmHost, Menu, Snackbar, askConfirm } from './overlays';
import { palettes } from './theme/palettes';
import { ThemeProvider } from './theme/useTheme';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const c = palettes.classic.light;
const wrap = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider override={{ palette: 'classic', mode: 'light' }}>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );
const modal = () => screen.container.queryAll((n) => n.type === 'Modal')[0]!;
const flat = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

afterEach(() => setWindowWidth(750, 1334));

describe('AdaptiveSheet (§4.12 rule 8)', () => {
  it('compact: full-width bottom sheet sliding in, with the bottom inset', async () => {
    await setWindowWidth(390);
    await wrap(
      <AdaptiveSheet visible title="Sheet" onClose={jest.fn()} testID="sheet" footer={<Text>Footer</Text>}>
        <Text>Body</Text>
      </AdaptiveSheet>,
    );
    expect(flat('sheet')).toMatchObject({ width: '100%', borderBottomLeftRadius: 0, paddingBottom: 34 });
    expect(modal().props.animationType).toBe('slide');
    expect(screen.getByRole('header', { name: 'Sheet' })).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
    expect(screen.getByText('Footer')).toBeTruthy();
  });

  it('two-pane: centered 520 px dialog fading in', async () => {
    await setWindowWidth(1000);
    await wrap(
      <AdaptiveSheet visible title="Dialog" onClose={jest.fn()} testID="sheet">
        <Text>Body</Text>
      </AdaptiveSheet>,
    );
    expect(flat('sheet')).toMatchObject({ width: 520, paddingBottom: 0 });
    expect(flat('sheet').borderBottomLeftRadius).toBeGreaterThan(0);
    expect(modal().props.animationType).toBe('fade');
    expect(screen.queryByText('Footer')).toBeNull();
  });

  it('closes via the ✕ button, the backdrop and the hardware back button', async () => {
    const onClose = jest.fn();
    await wrap(
      <AdaptiveSheet visible title="Sheet" onClose={onClose}>
        <Text>Body</Text>
      </AdaptiveSheet>,
    );
    // Only the ✕ is visible to screen readers; the backdrop sits outside the modal view.
    expect(screen.getAllByLabelText('Close')).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('Close'));
    const closers = screen.getAllByLabelText('Close', { includeHiddenElements: true });
    expect(closers).toHaveLength(2);
    await fireEvent.press(closers[0]!);
    await fireEvent(modal(), 'requestClose');
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

describe('askConfirm / ConfirmHost', () => {
  it('renders nothing without a request', async () => {
    await wrap(<ConfirmHost />);
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
  });

  it('resolves true on confirm; destructive uses the danger colour', async () => {
    await wrap(<ConfirmHost />);
    let answer: Promise<boolean> | undefined;
    await act(async () => {
      answer = askConfirm({ title: 'Delete?', text: 'Really', confirmLabel: 'Delete', cancelLabel: 'Keep', destructive: true });
    });
    expect(screen.getByText('Delete?')).toBeTruthy();
    expect(screen.getByText('Really')).toBeTruthy();
    expect(flat('confirm-ok')).toMatchObject({ backgroundColor: c.danger });
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await expect(answer).resolves.toBe(true);
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
  });

  it('resolves false on cancel and on the hardware back button', async () => {
    await wrap(<ConfirmHost />);
    let answer: Promise<boolean> | undefined;
    await act(async () => {
      answer = askConfirm({ title: 'Go?', confirmLabel: 'Yes', cancelLabel: 'No' });
    });
    expect(flat('confirm-ok')).toMatchObject({ backgroundColor: c.primary });
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('Go?NoYes');
    await fireEvent.press(screen.getByTestId('confirm-cancel'));
    await expect(answer).resolves.toBe(false);

    await act(async () => {
      answer = askConfirm({ title: 'Again?', confirmLabel: 'Yes', cancelLabel: 'No' });
    });
    await fireEvent(modal(), 'requestClose');
    await expect(answer).resolves.toBe(false);
  });
});

describe('Menu', () => {
  beforeEach(() => mockMeasureInWindow(300, 10));

  it('renders nothing without actions', async () => {
    await wrap(<Menu actions={[]} label="More" testID="m" />);
    expect(screen.queryByTestId('m')).toBeNull();
  });

  it('opens anchored below the button, runs an item and closes', async () => {
    await setWindowWidth(400);
    const a = jest.fn();
    const b = jest.fn();
    await wrap(
      <Menu
        label="More"
        testID="m"
        actions={[
          { key: 'a', label: 'Alpha', onPress: a },
          { key: 'b', label: 'Beta', onPress: b, destructive: true, testID: 'beta' },
          { key: 'c', label: 'Gamma', onPress: b, disabled: true },
        ]}
      />,
    );
    expect(screen.queryByText('Alpha')).toBeNull();
    await fireEvent.press(screen.getByLabelText('More'));
    // Anchor at x=300, y=10, 44×44 in a 400 px window.
    const menu = screen.container.queryAll((n) => n.props.accessibilityRole === 'menu')[0]!;
    expect(StyleSheet.flatten(menu.props.style)).toMatchObject({ top: 56, right: 56 });
    expect(StyleSheet.flatten(screen.getByText('Beta').props.style).color).toBe(c.danger);
    expect(screen.getByTestId('menu-c').props.accessibilityState).toMatchObject({ disabled: true });
    // A tap on a disabled item falls through to the backdrop, which closes the menu.
    await fireEvent.press(screen.getByTestId('menu-c'));
    expect(b).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('More'));

    await fireEvent.press(screen.getByTestId('menu-a'));
    expect(a).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Alpha')).toBeNull();

    await fireEvent.press(screen.getByLabelText('More'));
    await fireEvent.press(screen.getByTestId('beta'));
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('keeps a minimum margin at the right window edge; back button closes', async () => {
    mockMeasureInWindow(390, 0);
    await setWindowWidth(400);
    await wrap(<Menu label="More" icon="ellipsis-horizontal" actions={[{ key: 'a', label: 'Alpha', onPress: jest.fn() }]} />);
    await fireEvent.press(screen.getByLabelText('More'));
    expect(screen.getByText('[ellipsis-horizontal]')).toBeTruthy();
    const menu = screen.container.queryAll((n) => n.props.accessibilityRole === 'menu')[0]!;
    expect(StyleSheet.flatten(menu.props.style)).toMatchObject({ top: 46, right: 8 });
    await fireEvent(modal(), 'requestClose');
    expect(screen.queryByText('Alpha')).toBeNull();
  });
});

describe('Snackbar', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('times out after the duration; the action fires', async () => {
    const onTimeout = jest.fn();
    const onAction = jest.fn();
    await wrap(<Snackbar message="Deleted" actionLabel="Undo" onAction={onAction} onTimeout={onTimeout} />);
    expect(screen.getByTestId('snackbar')).toHaveTextContent('DeletedUndo');
    await fireEvent.press(screen.getByTestId('snackbar-action'));
    expect(onAction).toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(4999));
    expect(onTimeout).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(1));
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('without action; a new message restarts the timer; unmount clears it', async () => {
    const onTimeout = jest.fn();
    const r = await wrap(<Snackbar message="One" onTimeout={onTimeout} duration={1000} />);
    expect(screen.queryByTestId('snackbar-action')).toBeNull();
    await act(async () => jest.advanceTimersByTime(800));
    await r.rerender(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <Snackbar message="Two" onTimeout={onTimeout} duration={1000} />
      </SafeAreaProvider>,
    );
    await act(async () => jest.advanceTimersByTime(800));
    expect(onTimeout).not.toHaveBeenCalled();
    await r.unmount();
    await act(async () => jest.advanceTimersByTime(1000));
    expect(onTimeout).not.toHaveBeenCalled();
  });
});

// Regression: the close labels were hard-coded English.
it('localizes the sheet and menu close labels', async () => {
  mockMeasureInWindow(300, 10);
  await act(() => i18n.changeLanguage('de'));
  try {
    await wrap(
      <>
        <AdaptiveSheet visible title="T" onClose={jest.fn()}>
          <Text>x</Text>
        </AdaptiveSheet>
        <Menu label="More" actions={[{ key: 'a', label: 'Alpha', onPress: jest.fn() }]} />
      </>,
    );
    await fireEvent.press(screen.getByLabelText('More'));
    expect(screen.getAllByLabelText('Schließen').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByLabelText('Close')).toBeNull();
  } finally {
    await act(() => i18n.changeLanguage('en'));
  }
});
