/**
 * createCore().init() writes migrated documents back (§4.5). The schema is still v1, so there is no real
 * migration step yet; the migration module is replaced by a stub to check the write-back contract.
 */
import { createCore, defaultSettings, type Loan } from '../src';
import { migrateDocuments } from '../src/migrations';
import { inMemoryPorts } from './inMemoryPorts';
import { loan } from './fixtures';

jest.mock('../src/migrations', () => ({ migrateDocuments: jest.fn() }));
const migrate = migrateDocuments as jest.MockedFunction<typeof migrateDocuments>;

describe('init with pending migrations', () => {
  beforeEach(() => migrate.mockReset());

  it('passes stored documents and version, saves the migrated loans and settings, bumps the version', async () => {
    const ports = inMemoryPorts();
    const old = loan();
    await ports.store.loans.save(old);
    await ports.store.settings.save(defaultSettings());
    await ports.store.meta.set('schemaVersion', '0');
    migrate.mockImplementation((docs) => ({
      loans: (docs.loans as Loan[]).map((l) => ({ ...l, name: `${l.name} (v1)` })),
      settings: { ...(docs.settings as object), palette: 'nord' },
    }));

    await createCore(ports).init();

    expect(migrate).toHaveBeenCalledWith({ loans: [old], settings: defaultSettings() }, 0);
    expect((await ports.store.loans.get(old.id))?.name).toBe('Test (v1)');
    expect((await ports.store.settings.get())?.palette).toBe('nord');
    expect(await ports.store.meta.get('schemaVersion')).toBe('1');
  });

  it('does not write settings when there are none', async () => {
    const ports = inMemoryPorts();
    await ports.store.meta.set('schemaVersion', '0');
    migrate.mockReturnValue({ loans: [], settings: undefined });
    await createCore(ports).init();
    expect(await ports.store.settings.get()).toBeUndefined();
    expect(await ports.store.meta.get('schemaVersion')).toBe('1');
  });

  it('skips migrations on a fresh store', async () => {
    const ports = inMemoryPorts();
    await createCore(ports).init();
    expect(migrate).not.toHaveBeenCalled();
    expect(await ports.store.meta.get('schemaVersion')).toBe('1');
  });
});
