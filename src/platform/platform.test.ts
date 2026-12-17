import * as Crypto from 'expo-crypto';

import { deviceClock } from './clock';
import { files as nativeFiles } from './files.native';
import { ids as nativeIds } from './ids.native';
import { ids as webIds } from './ids.web';
import { notifications } from './notifications';

describe('device clock (§5.10)', () => {
  afterEach(() => jest.useRealTimers());

  it('today is the local calendar date, zero-padded', () => {
    jest.useFakeTimers({ now: new Date(2026, 0, 5, 0, 0, 1) });
    expect(deviceClock.today()).toBe('2026-01-05');
    jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    expect(deviceClock.today()).toBe('2026-12-31');
  });

  it('now is ISO 8601 UTC without milliseconds', () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 8, 28, 9, 50, 7, 123) });
    expect(deviceClock.now()).toBe('2026-09-28T09:50:07Z');
  });
});

describe('id generators', () => {
  it('native uses expo-crypto', () => {
    const spy = jest.spyOn(Crypto, 'randomUUID').mockReturnValue('11111111-2222-4333-8444-555555555555');
    expect(nativeIds.uuid()).toBe('11111111-2222-4333-8444-555555555555');
    expect(spy).toHaveBeenCalled();
  });

  it('web uses crypto.randomUUID and yields distinct v4 UUIDs', () => {
    const a = webIds.uuid();
    const b = webIds.uuid();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('native placeholders (M4/M5)', () => {
  it('file export rejects with a clear error and picking yields nothing', async () => {
    await expect(nativeFiles.share({ name: 'a.csv', mimeType: 'text/csv', content: 'x', bom: false })).rejects.toThrow(/not available/);
    await expect(nativeFiles.pick()).resolves.toBeUndefined();
  });

  it('notifications are a no-op', async () => {
    await expect(notifications.replaceAll([])).resolves.toBeUndefined();
  });
});
