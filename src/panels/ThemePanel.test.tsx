import { render, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Text, useColorScheme } from 'react-native';

import { getCore } from '@/composition';
import { useAppStore } from '@/store/appStore';
import { renderPanel, seed, testSettings } from '@/test-utils/panelHarness';
import { palettes } from '@/ui/theme/palettes';
import { ThemeProvider, useTheme } from '@/ui/theme/useTheme';

import { ThemePanel } from './ThemePanel';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const colorScheme = useColorScheme as jest.Mock;

beforeEach(async () => {
  colorScheme.mockReturnValue('light');
  await seed();
});

function Probe() {
  const { palette, mode, c } = useTheme();
  return <Text testID="probe">{`${palette}/${mode}/${c.primary}`}</Text>;
}

const palette = (id: string) => screen.getByTestId(`palette-${id}`);

describe('ThemePanel (§6.16)', () => {
  it('marks the selected palette and the variant in use', async () => {
    await renderPanel(<ThemePanel />);
    expect(palette('classic').props.accessibilityState).toEqual({ checked: true });
    expect(palette('nord').props.accessibilityState).toEqual({ checked: false });
    expect(within(palette('classic')).getByLabelText('light, in use')).toBeTruthy();
    expect(within(palette('classic')).getByLabelText('dark')).toBeTruthy();
    expect(within(palette('nord')).getByLabelText('light')).toBeTruthy();
    expect(screen.getByTestId('theme-preview')).toHaveTextContent(/DummyBank 10y/);
  });

  it('selecting a palette applies it immediately and persists it', async () => {
    await renderPanel(
      <>
        <ThemePanel />
        <Probe />
      </>,
    );
    await fireEvent.press(palette('gruvbox'));
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent(`gruvbox/light/${palettes.gruvbox.light.primary}`));
    expect(palette('gruvbox').props.accessibilityState).toEqual({ checked: true });
    expect(within(palette('gruvbox')).getByLabelText('light, in use')).toBeTruthy();
    expect((await getCore().settings.get()).palette).toBe('gruvbox');
  });

  it('appearance dark moves the "in use" outline to the dark variant', async () => {
    await renderPanel(<ThemePanel />);
    await fireEvent.press(screen.getByText('Dark'));
    await waitFor(() => expect(within(palette('classic')).getByLabelText('dark, in use')).toBeTruthy());
    expect(useAppStore.getState().settings!.appearance).toBe('dark');
  });

  it('uses the German preview amount in German', async () => {
    const i18n = jest.requireActual('@/i18n').default;
    await i18n.changeLanguage('de');
    try {
      await renderPanel(<ThemePanel />);
      expect(screen.getByTestId('theme-preview')).toHaveTextContent(/1\.690,28 €/);
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('renders nothing before the settings are loaded', async () => {
    useAppStore.setState({ settings: undefined });
    await renderPanel(<ThemePanel />);
    expect(screen.queryByTestId('theme-panel')).toBeNull();
  });
});

describe('ThemeProvider (§6.15)', () => {
  it('appearance "system" follows the OS colour scheme', async () => {
    colorScheme.mockReturnValue('dark');
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent(`classic/dark/${palettes.classic.dark.primary}`);
  });

  it('a null OS scheme means light', async () => {
    colorScheme.mockReturnValue(null);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent(/^classic\/light\//);
  });

  it('an explicit appearance wins over the OS', async () => {
    colorScheme.mockReturnValue('dark');
    useAppStore.setState({ settings: testSettings({ appearance: 'light', palette: 'solarized' }) });
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent(`solarized/light/${palettes.solarized.light.primary}`);
  });

  it('override props win (dev gallery), defaults without settings', async () => {
    useAppStore.setState({ settings: undefined });
    await render(
      <ThemeProvider override={{ palette: 'catppuccin', mode: 'dark' }}>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent(`catppuccin/dark/${palettes.catppuccin.dark.primary}`);
  });

  it('without a provider useTheme returns classic light', async () => {
    await render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent(`classic/light/${palettes.classic.light.primary}`);
  });
});
