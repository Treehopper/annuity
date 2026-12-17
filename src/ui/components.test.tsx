import type { TestInstance } from 'test-renderer';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { useAppStore } from '@/store/appStore';
import { testSettings } from '@/test-utils/panelHarness';

import { Banner, Button, Card, Chip, Divider, Field, Icon, IconButton, LinkRow, SectionTitle, Segmented, StatusBadge, Text, Toggle, ValueRow } from './components';
import { palettes } from './theme/palettes';
import { ThemeProvider } from './theme/useTheme';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);
jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));

const c = palettes.classic.light;
const style = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);
const themed = (ui: React.ReactElement) => render(<ThemeProvider override={{ palette: 'classic', mode: 'light' }}>{ui}</ThemeProvider>);

beforeEach(() => useAppStore.setState({ settings: testSettings() }));

describe('Text', () => {
  it('muted variants default to the muted colour; explicit colour, bold and italic apply', async () => {
    await themed(
      <>
        <Text testID="body">a</Text>
        <Text testID="muted" variant="muted">
          b
        </Text>
        <Text testID="section" variant="section">
          c
        </Text>
        <Text testID="danger" variant="small" color="danger" bold italic>
          d
        </Text>
      </>,
    );
    expect(style('body')).toMatchObject({ color: c.text, fontSize: 16 });
    expect(style('muted')).toMatchObject({ color: c.textMuted });
    expect(style('section')).toMatchObject({ color: c.textMuted, textTransform: 'uppercase' });
    expect(style('danger')).toMatchObject({ color: c.danger, fontWeight: '700', fontStyle: 'italic' });
  });
});

describe('layout primitives', () => {
  it('Card, SectionTitle and Divider', async () => {
    await themed(
      <Card testID="card">
        <SectionTitle right={<Text>right</Text>}>Title</SectionTitle>
        <Divider />
      </Card>,
    );
    expect(style('card')).toMatchObject({ backgroundColor: c.surface, borderColor: c.border });
    expect(screen.getByRole('header', { name: 'Title' })).toBeTruthy();
    expect(screen.getByText('right')).toBeTruthy();
  });

  it('ValueRow labels itself for screen readers when label and value are strings', async () => {
    await themed(
      <>
        <ValueRow label="Payment" value="€1.00" emphasis indent icon={<Icon name="checkmark" />} />
        <ValueRow label={<Text>Node</Text>} value="x" />
      </>,
    );
    expect(screen.getByLabelText('Payment €1.00')).toBeTruthy();
    expect(screen.getByText('Node')).toBeTruthy();
    expect(screen.queryByLabelText(/Node/)).toBeNull();
  });
});

describe('buttons', () => {
  it('Button: kinds, icon, press', async () => {
    const onPress = jest.fn();
    await themed(
      <>
        <Button label="Primary" onPress={onPress} testID="primary" icon="add" />
        <Button label="Secondary" kind="secondary" testID="secondary" compact />
        <Button label="Ghost" kind="ghost" testID="ghost" />
        <Button label="Danger" kind="danger" testID="danger" />
      </>,
    );
    await fireEvent.press(screen.getByTestId('primary'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText('[add]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Danger' })).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByText('Primary').props.style).color).toBe(c.onPrimary);
    expect(StyleSheet.flatten(screen.getByText('Secondary').props.style).color).toBe(c.primary);
  });

  it('Button: disabled and loading do not fire', async () => {
    const onPress = jest.fn();
    await themed(
      <>
        <Button label="Off" onPress={onPress} testID="off" disabled />
        <Button label="Busy" onPress={onPress} testID="busy" loading />
      </>,
    );
    await fireEvent.press(screen.getByTestId('off'));
    await fireEvent.press(screen.getByTestId('busy'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('off').props.accessibilityState).toEqual({ disabled: true });
    expect(screen.queryByText('[add]')).toBeNull();
  });

  it('IconButton is labelled; disabled does not fire', async () => {
    const onPress = jest.fn();
    await themed(
      <>
        <IconButton icon="close" label="Close it" onPress={onPress} />
        <IconButton icon="trash" label="Remove" onPress={onPress} disabled />
      </>,
    );
    await fireEvent.press(screen.getByLabelText('Close it'));
    await fireEvent.press(screen.getByLabelText('Remove'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('chips, badges, segmented', () => {
  it('Chip reports selection', async () => {
    const onPress = jest.fn();
    await themed(
      <>
        <Chip label="A" selected onPress={onPress} testID="a" />
        <Chip label="B" testID="b" />
      </>,
    );
    expect(screen.getByTestId('a').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('b').props.accessibilityState).toEqual({ selected: false });
    await fireEvent.press(screen.getByTestId('a'));
    expect(onPress).toHaveBeenCalled();
  });

  it('StatusBadge: filled dot only for active', async () => {
    await themed(
      <>
        <StatusBadge status="active" label="Active" />
        <StatusBadge status="offer" label="Offer" />
      </>,
    );
    const dot = (label: string) => StyleSheet.flatten((screen.getByLabelText(label).children[0] as TestInstance).props.style);
    expect(dot('Active')).toMatchObject({ backgroundColor: c.positive, borderColor: c.positive });
    expect(dot('Offer')).toMatchObject({ backgroundColor: 'transparent', borderColor: c.textMuted });
  });

  it('Segmented is a radio group', async () => {
    const onChange = jest.fn();
    await themed(
      <Segmented
        testID="seg"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />,
    );
    expect(screen.getByTestId('seg-a').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    await fireEvent.press(screen.getByTestId('seg-b'));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('Segmented without testID still renders options', async () => {
    await themed(<Segmented value="x" onChange={jest.fn()} options={[{ value: 'x', label: 'X' }]} />);
    expect(screen.getByRole('radio', { name: 'X' })).toBeTruthy();
  });
});

describe('form fields', () => {
  it('Field: label, suffix, error over hint, right slot', async () => {
    const onChangeText = jest.fn();
    await themed(
      <>
        <Field label="Amount" value="1" suffix="€" error="Too small" hint="ignored" onChangeText={onChangeText} testID="f1" right={<Text>R</Text>} align="right" />
        <Field label="Other" value="" hint="a hint" editable={false} testID="f2" />
      </>,
    );
    expect(screen.getByLabelText('Amount')).toBe(screen.getByTestId('f1'));
    expect(screen.getByText('€')).toBeTruthy();
    expect(screen.getByText('Too small')).toBeTruthy();
    expect(screen.queryByText('ignored')).toBeNull();
    expect(screen.getByText('a hint')).toBeTruthy();
    expect(screen.getByText('R')).toBeTruthy();
    expect(screen.getByTestId('f2').props.editable).toBe(false);
    await fireEvent.changeText(screen.getByTestId('f1'), '2');
    expect(onChangeText).toHaveBeenCalledWith('2');
  });

  it('Toggle: labelled switch with hint', async () => {
    const onChange = jest.fn();
    await themed(<Toggle label="Notify" value={false} onChange={onChange} hint="Monthly" />);
    expect(screen.getByText('Monthly')).toBeTruthy();
    await fireEvent(screen.getByLabelText('Notify'), 'valueChange', true);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('LinkRow with value and selection', async () => {
    const onPress = jest.fn();
    await themed(
      <>
        <LinkRow label="Theme" value="Nord" onPress={onPress} testID="l1" selected />
        <LinkRow label="Plain" testID="l2" />
      </>,
    );
    expect(screen.getByText('Nord')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('l1'));
    expect(onPress).toHaveBeenCalled();
    expect(StyleSheet.flatten(screen.getByTestId('l1').props.style)).toMatchObject({ backgroundColor: c.surfaceAlt });
    expect(StyleSheet.flatten(screen.getByTestId('l2').props.style)).toMatchObject({ backgroundColor: 'transparent' });
  });

  it('Banner is an alert in the tone colour', async () => {
    await themed(
      <>
        <Banner text="Careful" icon="warning" action={<Text>Act</Text>} />
        <Banner text="Fine" tone="positive" />
      </>,
    );
    const alerts = screen.container.queryAll((n) => n.props.accessibilityRole === 'alert');
    expect(alerts).toHaveLength(2);
    expect(StyleSheet.flatten(alerts[0]!.props.style)).toMatchObject({ borderColor: c.warning });
    expect(StyleSheet.flatten(alerts[1]!.props.style)).toMatchObject({ borderColor: c.positive });
    expect(screen.getByText('[warning]')).toBeTruthy();
    expect(screen.getByText('Act')).toBeTruthy();
  });
});
