import { getLocales } from 'expo-localization';

import { formatLocale, resolveLanguage } from './index';

jest.mock('expo-localization', () => ({ getLocales: jest.fn(() => [{ languageCode: 'en' }]) }));
const locales = getLocales as jest.Mock;

describe('resolveLanguage (D4, DL-21)', () => {
  it('explicit settings win', () => {
    locales.mockReturnValue([{ languageCode: 'de' }]);
    expect(resolveLanguage('en')).toBe('en');
    locales.mockReturnValue([{ languageCode: 'en' }]);
    expect(resolveLanguage('de')).toBe('de');
  });

  it.each([
    [[{ languageCode: 'de', regionCode: 'AT' }], 'de'],
    [[{ languageCode: 'de', regionCode: 'CH' }], 'de'],
    [[{ languageCode: 'DE' }], 'de'],
    [[{ languageCode: 'fr' }, { languageCode: 'de' }], 'en'], // only the first preference counts
    [[{ languageCode: 'en' }], 'en'],
    [[{ languageCode: null }], 'en'],
    [[], 'en'],
  ])('system %j → %s', (list, lang) => {
    locales.mockReturnValue(list);
    expect(resolveLanguage('system')).toBe(lang);
  });
});

it('formatLocale follows the resolved language', () => {
  expect(formatLocale('de')).toBe('de-DE');
  expect(formatLocale('en')).toBe('en');
});

describe('i18next setup', () => {
  const load = (code: string) => {
    locales.mockReturnValue([{ languageCode: code }]);
    let mod!: typeof import('./index');
    jest.isolateModules(() => {
      mod = jest.requireActual('./index');
    });
    return mod.default;
  };

  it('starts in the system language with English fallback', () => {
    const de = load('de');
    expect(de.language).toBe('de');
    expect(de.t('menu.delete')).toBe('Löschen');
    const fr = load('fr');
    expect(fr.language).toBe('en');
    expect(fr.t('menu.delete')).toBe('Delete');
  });

  it('interpolates without HTML escaping', () => {
    const i18n = load('en');
    expect(i18n.t('lifecycle.deleteTitle', { name: 'A & B <1>' })).toBe('Delete “A & B <1>”?');
  });
});
