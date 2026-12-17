import { act, renderHook } from '@testing-library/react-native';

import i18n from '@/i18n';

import { createFormatter, parseDecimalInput, parseMoneyInput, parsePercentInput, useFormat } from './format';

const nb = (s: string) => s.replace(/[  ]/g, ' ');

describe('formatter (§4.1)', () => {
  const de = createFormatter('de');
  const en = createFormatter('en');

  it('exposes locale and decimal separator', () => {
    expect([de.locale, de.decimalSep, en.locale, en.decimalSep]).toEqual(['de-DE', ',', 'en', '.']);
  });

  it('rounded money, plain amounts and integers', () => {
    expect(en.moneyRound('1234.5')).toBe('€1,235');
    expect(nb(de.moneyRound('148717.49'))).toBe('148.717 €');
    expect(de.amount('1234.5')).toBe('1.234,50');
    expect(en.amount(0)).toBe('0.00');
    expect(de.integer(1234567)).toBe('1.234.567');
    expect(en.integer(117)).toBe('117');
  });

  it('signed deltas: plus, minus sign (U+2212) and ± within half a cent', () => {
    expect(en.moneyDelta(-75.95)).toBe('−€75.95');
    expect(nb(de.moneyDelta(12.5))).toBe('+12,50 €');
    expect(en.moneyDelta(0)).toBe('±€0.00');
    expect(en.moneyDelta(0.004)).toBe('±€0.00');
    expect(en.moneyDelta(-0.004)).toBe('±€0.00');
  });

  it('percent with up to three decimals', () => {
    expect(de.percent('0.03085')).toBe('3,085 %');
    expect(en.percent('0.2')).toBe('20.00%');
    expect(en.percent(0)).toBe('0.00%');
  });

  it('input formats: percent without grouping, money with two decimals', () => {
    expect(de.percentInput('0.0308')).toBe('3,08');
    expect(en.percentInput('0.02')).toBe('2');
    expect(en.percentInput('12')).toBe('1200');
    expect(de.moneyInput('1234567.8')).toBe('1.234.567,80');
    expect(en.moneyInput('0')).toBe('0.00');
  });

  it('dates', () => {
    expect(en.date('2026-10-01')).toBe('10/01/2026');
    expect(de.date('2024-07-01')).toBe('01.07.2024');
  });

  it('years and months of a duration', () => {
    expect(en.yearsMonths(70)).toEqual({ years: 5, months: 10 });
    expect(en.yearsMonths(12)).toEqual({ years: 1, months: 0 });
    expect(en.yearsMonths(-14)).toEqual({ years: 1, months: 2 });
    expect(en.yearsMonths(0)).toEqual({ years: 0, months: 0 });
  });
});

describe('useFormat follows the UI language', () => {
  afterAll(() => i18n.changeLanguage('en'));

  it('switches formatter on a language change', async () => {
    await i18n.changeLanguage('en');
    const { result } = await renderHook(() => useFormat());
    const first = result.current;
    expect(first.lang).toBe('en');
    await act(() => i18n.changeLanguage('de'));
    expect(result.current.lang).toBe('de');
    expect(result.current.date('2026-10-01')).toBe('01.10.2026');
  });

  it('any non-German language formats as English', async () => {
    await i18n.changeLanguage('fr');
    const { result } = await renderHook(() => useFormat());
    expect(result.current.lang).toBe('en');
  });
});

describe('decimal input parsing', () => {
  it('signs, spaces, symbols and grouping', () => {
    expect(parseMoneyInput('-1.234,50', 'de')).toBe('-1234.50');
    expect(parseMoneyInput('1 234,5 €', 'de')).toBe('1234.50');
    // Same, with no-break spaces as Intl.NumberFormat('de') produces them.
    expect(parseMoneyInput('1 234,5 €', 'de')).toBe('1234.50');
    expect(parseMoneyInput('1.000.000', 'de')).toBe('1000000.00');
    expect(parseMoneyInput('1,000,000', 'en')).toBe('1000000.00');
    expect(parseMoneyInput('1.5', 'de')).toBe('1.50'); // "other" separator, not a 3-digit group: decimal point
    expect(parseMoneyInput('1,5', 'en')).toBe('1.50');
    expect(parseMoneyInput('   ', 'en')).toBeUndefined();
  });

  it('percent fields never treat a separator as grouping', () => {
    expect(parseDecimalInput('1,000', 'en', false)).toBe('1.000');
    expect(parsePercentInput('3,085', 'en')).toBe('0.03085');
    expect(parsePercentInput('3.5 %', 'de')).toBe('0.035');
  });

  it('percent edge values', () => {
    expect(parsePercentInput('-3,5', 'de')).toBe('-0.035');
    expect(parsePercentInput('0,0', 'de')).toBe('0');
    expect(parsePercentInput('100', 'en')).toBe('1');
    expect(parsePercentInput('3.0855', 'en')).toBe('0.030855');
    expect(parsePercentInput('0.001', 'en')).toBe('0.00001');
    expect(parsePercentInput('x', 'en')).toBeUndefined();
  });

  it('rejects malformed numbers', () => {
    expect(parseDecimalInput('1.2.3', 'en')).toBeUndefined();
    expect(parseDecimalInput('12.34.567', 'de')).toBeUndefined();
    expect(parseDecimalInput('1e5', 'en')).toBeUndefined();
    expect(parseDecimalInput('--1', 'en')).toBeUndefined();
  });

  // Half-up like the core's round2, without binary float artefacts.
  it('rounds money input with more than two decimals half-up (1.005 → 1.01)', () => {
    expect(parseMoneyInput('1.005', 'en')).toBe('1.01');
    expect(parseMoneyInput('2,675', 'de')).toBe('2.68');
    expect(parseMoneyInput('-0,001', 'de')).toBe('0.00');
  });
});

describe('input parsing edge cases (bug hunt)', () => {
  it("rejects numbers in the other language's format instead of misreading them", () => {
    expect(parseMoneyInput('1,000.50', 'de')).toBeUndefined();
    expect(parseMoneyInput('1.000,5', 'en')).toBeUndefined();
    expect(parseMoneyInput('1.000,50', 'de')).toBe('1000.50');
    expect(parseMoneyInput('1,000,000.50', 'en')).toBe('1000000.50');
    expect(parseMoneyInput('1,00.50', 'en')).toBeUndefined();
  });

  it('normalises negative zero percent to 0', () => {
    expect(parsePercentInput('-0', 'en')).toBe('0');
    expect(parsePercentInput('-0,000', 'de')).toBe('0');
    expect(parsePercentInput('-1,5', 'de')).toBe('-0.015');
  });
});
