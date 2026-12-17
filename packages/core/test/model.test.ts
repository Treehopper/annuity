/** Model helpers: dates, decimals and defaults (§4.1, §4.4, §5.11). */
import {
  compareDates,
  CSV_PRESETS,
  defaultFirstPaymentDate,
  defaultLoanDates,
  defaultSettings,
  firstOfMonth,
  isISODate,
  isMoney,
  isRate,
  monthsBetween,
  parseISODate,
  percentToRate,
  toMoney,
  toRate,
  yearMonth,
} from '../src';
import { daysInMonth, formatISODate, isLeapYear } from '../src/model/dates';
import { dec, dmax, dmin, rateToPercent, round2 } from '../src/model/decimal';

describe('dates (§4.1)', () => {
  it('parseISODate parses and rejects malformed strings', () => {
    expect(parseISODate('2024-07-01')).toEqual({ y: 2024, m: 7, d: 1 });
    expect(() => parseISODate('2024-7-1')).toThrow('Invalid ISO date: 2024-7-1');
    expect(() => parseISODate('01.07.2024')).toThrow();
  });

  it('isISODate checks format, month range and month length', () => {
    expect(isISODate('2024-02-29')).toBe(true);
    expect(isISODate('2023-02-29')).toBe(false);
    expect(isISODate('2024-04-31')).toBe(false);
    expect(isISODate('2024-12-31')).toBe(true);
    expect(isISODate('2024-13-01')).toBe(false);
    expect(isISODate('2024-00-10')).toBe(false);
    expect(isISODate('2024-01-00')).toBe(false);
    expect(isISODate('2024-1-01')).toBe(false);
    expect(isISODate('')).toBe(false);
    expect(isISODate(undefined)).toBe(false);
    expect(isISODate(20240101)).toBe(false);
  });

  it('leap years follow the Gregorian rule', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2023)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(2024, 4)).toBe(30);
  });

  it('formatISODate zero-pads', () => {
    expect(formatISODate({ y: 987, m: 3, d: 5 })).toBe('0987-03-05');
  });

  it('yearMonth, firstOfMonth', () => {
    expect(yearMonth('2026-10-15')).toBe('2026-10');
    expect(firstOfMonth('2026-10-15')).toBe('2026-10-01');
  });

  it('monthsBetween counts calendar months and ignores the day', () => {
    expect(monthsBetween('2024-07-31', '2024-08-01')).toBe(1);
    expect(monthsBetween('2024-07-01', '2034-06-01')).toBe(119);
    expect(monthsBetween('2025-03-15', '2024-12-15')).toBe(-3);
    expect(monthsBetween('2024-07-01', '2024-07-31')).toBe(0);
  });

  it('compareDates orders lexicographically', () => {
    expect(compareDates('2024-01-01', '2024-01-02')).toBe(-1);
    expect(compareDates('2024-01-02', '2024-01-01')).toBe(1);
    expect(compareDates('2024-01-01', '2024-01-01')).toBe(0);
  });
});

describe('decimal helpers (§4.4)', () => {
  it('round2 rounds half up', () => {
    expect(round2(dec('1.005')).toFixed(2)).toBe('1.01');
    expect(round2(dec('1.004999')).toFixed(2)).toBe('1.00');
  });

  it('dmin / dmax', () => {
    expect(dmin(dec(1), dec(2)).toString()).toBe('1');
    expect(dmin(dec(3), dec(2)).toString()).toBe('2');
    expect(dmax(dec(1), dec(2)).toString()).toBe('2');
    expect(dmax(dec(3), dec(2)).toString()).toBe('3');
  });

  it('toMoney is canonical with two fraction digits and never "-0.00"', () => {
    expect(toMoney(dec('1690.284157'))).toBe('1690.28');
    expect(toMoney(dec('5'))).toBe('5.00');
    expect(toMoney(dec('-0.004'))).toBe('0.00');
    expect(toMoney(dec('-1.5'))).toBe('-1.50');
  });

  it('toRate trims trailing zeros, max 6 fraction digits, never "-0"', () => {
    expect(toRate(dec('0.0308'))).toBe('0.0308');
    expect(toRate(dec('0.03'))).toBe('0.03');
    expect(toRate(dec('1'))).toBe('1');
    expect(toRate(dec('10'))).toBe('10');
    expect(toRate(dec('0'))).toBe('0');
    expect(toRate(dec('0.12345678'))).toBe('0.123457');
    expect(toRate(dec('-0.0000001'))).toBe('0');
    expect(toRate(dec('-0.025'))).toBe('-0.025');
  });

  it('percent ↔ rate', () => {
    expect(percentToRate('3.08')).toBe('0.0308');
    expect(percentToRate(8.6)).toBe('0.086');
    expect(percentToRate(0)).toBe('0');
    expect(rateToPercent('0.0308').toString()).toBe('3.08');
  });

  it('isMoney / isRate accept only canonical strings', () => {
    expect(isMoney('280000.00')).toBe(true);
    expect(isMoney('-1.00')).toBe(true);
    expect(isMoney('280000')).toBe(false);
    expect(isMoney('280000.0')).toBe(false);
    expect(isMoney('280,000.00')).toBe(false);
    expect(isMoney(280000)).toBe(false);
    expect(isRate('0.0308')).toBe(true);
    expect(isRate('0')).toBe(true);
    expect(isRate('0.1234567')).toBe(false);
    expect(isRate('3,08')).toBe(false);
    expect(isRate(0.03)).toBe(false);
  });
});

describe('defaults (§5.11, §5.8)', () => {
  it('defaultSettings uses the CSV preset of the language and the current schema', () => {
    const en = defaultSettings();
    expect(en.csvDefaults).toEqual({ ...CSV_PRESETS.en, granularity: 'monthly', projection: 'current', includeParams: true });
    const de = defaultSettings('de');
    expect(de.csvDefaults.delimiter).toBe(';');
    expect(de.csvDefaults.decimal).toBe(',');
    expect(de.csvDefaults.encoding).toBe('utf8bom');
    expect(de.schemaVersion).toBe(1);
    expect(de.overviewSort).toEqual({ key: 'payoffDate', direction: 'asc' });
  });

  it('defaultLoanDates: payout 1st of next month, first payment one month later', () => {
    expect(defaultLoanDates('2026-12-31')).toEqual({ payoutDate: '2027-01-01', firstPaymentDate: '2027-02-01' });
  });

  it('defaultFirstPaymentDate: 1st of the month after payout (F4)', () => {
    expect(defaultFirstPaymentDate('2024-06-15')).toBe('2024-07-01');
    expect(defaultFirstPaymentDate('2024-12-01')).toBe('2025-01-01');
  });
});
