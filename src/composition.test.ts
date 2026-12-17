import { memoryStore } from '@/test-utils/memoryPorts';

const mockCreateDataStore = jest.fn(() => memoryStore());
jest.mock('@/platform/storage', () => ({ createDataStore: () => mockCreateDataStore() }));

// eslint-disable-next-line import/first -- must load after the mock
import { getCore } from './composition';

describe('composition root (§4.2)', () => {
  it('creates the core once and wires the platform adapters', async () => {
    const core = getCore();
    expect(getCore()).toBe(core);
    expect(mockCreateDataStore).toHaveBeenCalledTimes(1);
    const { deviceClock } = jest.requireActual<typeof import('@/platform/clock')>('@/platform/clock');
    expect(core.ports.clock).toBe(deviceClock);
    expect(core.ports.ids).toBe(jest.requireActual<typeof import('@/platform/ids')>('@/platform/ids').ids);
    expect(core.ports.files).toBe(jest.requireActual<typeof import('@/platform/files')>('@/platform/files').files);
    expect(core.ports.notifications).toBe(jest.requireActual<typeof import('@/platform/notifications')>('@/platform/notifications').notifications);
    await core.init();
    expect(await core.ports.store.meta.get('schemaVersion')).toBe('1');
  });
});
