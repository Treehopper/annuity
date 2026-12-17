/** Document migrations (§4.5). */
import { CURRENT_SCHEMA_VERSION, migrateDocuments } from '../src';
import { loan } from './fixtures';

describe('migrateDocuments', () => {
  const docs = { loans: [loan()], settings: undefined };

  it('is the identity at the current version', () => {
    expect(migrateDocuments(docs, CURRENT_SCHEMA_VERSION)).toBe(docs);
  });

  it('rejects documents from a newer schema', () => {
    expect(() => migrateDocuments(docs, CURRENT_SCHEMA_VERSION + 1)).toThrow(`Unsupported schema version ${CURRENT_SCHEMA_VERSION + 1}`);
  });

  it('fails loudly when a step is missing instead of passing data through', () => {
    expect(() => migrateDocuments(docs, 0)).toThrow('Missing migration v0 -> v1');
  });
});
