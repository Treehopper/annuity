import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import i18n from '@/i18n';

import { palettes } from '../theme/palettes';
import { ThemeProvider } from '../theme/useTheme';

import { DateField, type DateFieldProps } from './DateField';
import { DateField as WebDateField } from './DateField.web';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);

const onChange = jest.fn();
beforeEach(() => onChange.mockReset());
afterEach(async () => {
  if (i18n.language !== 'en') await act(() => i18n.changeLanguage('en'));
});

const props = (p: Partial<DateFieldProps> = {}): DateFieldProps => ({ label: 'Payout date', value: '2026-11-01', onChange, testID: 'date', ...p });
const input = () => screen.getByTestId('date');
const enter = async (text: string) => {
  await fireEvent.changeText(input(), text);
  await fireEvent(input(), 'blur');
};

describe('DateField (native text entry)', () => {
  it('shows and parses MM/DD/YYYY in English', async () => {
    await render(<DateField {...props()} />);
    expect(input().props.value).toBe('11/01/2026');
    expect(input().props.placeholder).toBe('MM/DD/YYYY');
    await enter('2/5/2027');
    expect(onChange).toHaveBeenLastCalledWith('2027-02-05');
  });

  it('shows and parses DD.MM.YYYY in German', async () => {
    await act(() => i18n.changeLanguage('de'));
    await render(<DateField {...props()} />);
    expect(input().props.value).toBe('01.11.2026');
    expect(input().props.placeholder).toBe('TT.MM.JJJJ');
    await enter('5.2.2027');
    expect(onChange).toHaveBeenLastCalledWith('2027-02-05');
  });

  it('accepts ISO dates', async () => {
    await render(<DateField {...props()} />);
    await enter(' 2028-03-01 ');
    expect(onChange).toHaveBeenLastCalledWith('2028-03-01');
  });

  it('reverts invalid input to the current value', async () => {
    await render(<DateField {...props()} />);
    await enter('02/30/2027');
    expect(onChange).not.toHaveBeenCalled();
    expect(input().props.value).toBe('11/01/2026');
    await enter('tomorrow');
    expect(input().props.value).toBe('11/01/2026');
  });

  it('required: blank reverts; optional: blank clears and shows "open"', async () => {
    const r = await render(<DateField {...props()} />);
    await enter('');
    expect(onChange).not.toHaveBeenCalled();
    expect(input().props.value).toBe('11/01/2026');

    await r.rerender(<DateField {...props({ optional: true })} />);
    await enter('  ');
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    await r.rerender(<DateField {...props({ optional: true, value: undefined })} />);
    expect(input().props.value).toBe('');
    expect(screen.getByText('open')).toBeTruthy();
  });

  it('re-syncs when the value or the language changes from outside', async () => {
    const r = await render(<DateField {...props()} />);
    await r.rerender(<DateField {...props({ value: '2030-12-24' })} />);
    expect(input().props.value).toBe('12/24/2030');
    await act(() => i18n.changeLanguage('de'));
    expect(input().props.value).toBe('24.12.2030');
  });

  it('disabled is not editable; errors are shown', async () => {
    await render(<DateField {...props({ disabled: true, error: 'Please enter the payout date.' })} />);
    expect(input().props.editable).toBe(false);
    expect(screen.getByText('Please enter the payout date.')).toBeTruthy();
    expect(screen.getByLabelText('Payout date')).toBe(input());
  });
});

describe('DateField.web (native date picker)', () => {
  const dateInput = () => screen.container.queryAll((n) => n.type === 'input')[0]!;
  const themed = (p: Partial<DateFieldProps>) =>
    render(
      <ThemeProvider override={{ palette: 'nord', mode: 'dark' }}>
        <WebDateField {...props(p)} />
      </ThemeProvider>,
    );

  it('renders an <input type="date"> with ISO value, bounds and label', async () => {
    await themed({ min: '2026-01-01', max: '2027-12-31' });
    const el = dateInput();
    expect(el.props).toMatchObject({ type: 'date', value: '2026-11-01', min: '2026-01-01', max: '2027-12-31', required: true, 'aria-label': 'Payout date', 'data-testid': 'date' });
    expect(el.props.style).toMatchObject({ colorScheme: 'dark', border: `1px solid ${palettes.nord.dark.border}`, background: palettes.nord.dark.surface });
    expect(screen.getByText('Payout date')).toBeTruthy();
  });

  it('reports changes; clearing reports undefined', async () => {
    await themed({});
    await fireEvent(dateInput(), 'change', { target: { value: '2027-01-15' } });
    expect(onChange).toHaveBeenLastCalledWith('2027-01-15');
    await fireEvent(dateInput(), 'change', { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('optional, empty, disabled, with error', async () => {
    await themed({ optional: true, value: undefined, disabled: true, error: 'End must not be before start.' });
    const el = dateInput();
    expect(el.props).toMatchObject({ value: '', required: false, disabled: true });
    expect(el.props.style).toMatchObject({ border: `1px solid ${palettes.nord.dark.danger}`, background: palettes.nord.dark.surfaceAlt });
    const err = screen.getByText('End must not be before start.');
    expect(StyleSheet.flatten(err.props.style).color).toBe(palettes.nord.dark.danger);
  });
});
