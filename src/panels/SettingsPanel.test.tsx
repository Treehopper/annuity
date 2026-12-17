import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import { getCore } from '@/composition';
import { useAppStore } from '@/store/appStore';
import { renderPanel, seed, testSettings } from '@/test-utils/panelHarness';
import { PanelHost } from '@/ui/layout/PanelHost';
import { useTheme } from '@/ui/theme/useTheme';

import { SettingsPanel } from './SettingsPanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const onOpenTheme = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  await seed();
});

function ModeProbe() {
  const { mode, palette } = useTheme();
  return <Text>{`${palette}/${mode}`}</Text>;
}

const renderSettings = (selected?: 'theme') =>
  renderPanel(
    <PanelHost>
      <SettingsPanel onOpenTheme={onOpenTheme} selected={selected} />
    </PanelHost>,
  );

describe('SettingsPanel (§6.13)', () => {
  it('shows the sections and the current values', async () => {
    await renderSettings();
    expect(screen.getByTestId('header-title')).toHaveTextContent('Settings');
    for (const s of ['Language', 'Appearance', 'Notifications', 'Data', 'About']) expect(screen.getByText(s)).toBeTruthy();
    expect(screen.getByTestId('language-system').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('appearance-system').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('open-theme')).toHaveTextContent(/Theme.*Classic/);
    expect(screen.getByText('Notifications are available in the iOS and Android app.')).toBeTruthy();
    expect(screen.getByText('Privacy: no data leaves your device')).toBeTruthy();
    expect(screen.getByText(/^Version \d+\.\d+\.\d+$/)).toBeTruthy();
  });

  it('native: data is part of the OS backup, no install hint', async () => {
    await renderSettings();
    expect(screen.getByText('Your data is included automatically in iCloud / Google backups on this platform.')).toBeTruthy();
    expect(screen.queryByText(/Add to Home Screen/)).toBeNull();
  });

  it('web: browser storage note and install hint', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    await renderSettings();
    expect(screen.getByText(/Your data is stored in this browser only/)).toBeTruthy();
    expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
  });

  it('changes the language and persists it', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByTestId('language-de'));
    await waitFor(() => expect(useAppStore.getState().settings!.language).toBe('de'));
    expect((await getCore().settings.get()).language).toBe('de');
    expect(screen.getByTestId('language-de').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByTestId('language-en'));
    await waitFor(() => expect(useAppStore.getState().settings!.language).toBe('en'));
  });

  it('changes the appearance, which the theme follows', async () => {
    await renderPanel(
      <>
        <SettingsPanel onOpenTheme={onOpenTheme} />
        <ModeProbe />
      </>,
    );
    expect(screen.getByText('classic/light')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('appearance-dark'));
    await waitFor(() => expect(screen.getByText('classic/dark')).toBeTruthy());
    expect((await getCore().settings.get()).appearance).toBe('dark');
    await fireEvent.press(screen.getByTestId('appearance-light'));
    await waitFor(() => expect(screen.getByText('classic/light')).toBeTruthy());
  });

  it('opens the theme chooser; shows the selected palette name', async () => {
    await seed(undefined, testSettings({ palette: 'nord' }));
    await renderSettings('theme');
    expect(screen.getByTestId('open-theme')).toHaveTextContent(/Nord/);
    await fireEvent.press(screen.getByTestId('open-theme'));
    expect(onOpenTheme).toHaveBeenCalledTimes(1);
  });

  it('shows disclaimer and licenses in a sheet', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByText('Disclaimer'));
    let sheet = within(screen.getByRole('header', { name: 'Disclaimer' }).parent!.parent!);
    expect(sheet.getByText(/^Estimates only, not financial advice\./)).toBeTruthy();
    await fireEvent.press(sheet.getAllByLabelText('Close').at(-1)!);
    expect(screen.queryByText(/^Estimates only/)).toBeNull();

    await fireEvent.press(screen.getByText('Licenses'));
    sheet = within(screen.getByRole('header', { name: 'Licenses' }).parent!.parent!);
    expect(sheet.getByText(/Solarized \(Ethan Schoonover\)/)).toBeTruthy();
  });

  it('renders nothing before the settings are loaded', async () => {
    useAppStore.setState({ settings: undefined });
    await renderPanel(<SettingsPanel onOpenTheme={onOpenTheme} />);
    expect(screen.queryByTestId('settings')).toBeNull();
  });
});
