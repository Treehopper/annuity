import { files } from './files.web';

type FakeEl = Record<string, unknown> & { tag: string; click: jest.Mock; remove: jest.Mock };

let created: FakeEl[];
let appended: FakeEl[];

beforeEach(() => {
  created = [];
  appended = [];
  (globalThis as unknown as { document: unknown }).document = {
    createElement: (tag: string) => {
      const el: FakeEl = { tag, click: jest.fn(), remove: jest.fn() };
      created.push(el);
      return el;
    },
    body: { appendChild: (el: FakeEl) => appended.push(el) },
  };
});

afterEach(() => {
  delete (globalThis as unknown as { document?: unknown }).document;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('web share: Blob download (§4.7)', () => {
  it('downloads the content under the given name and revokes the URL later', async () => {
    jest.useFakeTimers();
    const blobs: Blob[] = [];
    jest.spyOn(URL, 'createObjectURL').mockImplementation((b) => (blobs.push(b as Blob), 'blob:x'));
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    await files.share({ name: 'plan.csv', mimeType: 'text/csv', content: 'a;b\n1;2', bom: false });

    const a = created[0]!;
    expect(a.tag).toBe('a');
    expect(a).toMatchObject({ href: 'blob:x', download: 'plan.csv' });
    expect(appended).toEqual([a]);
    expect(a.click).toHaveBeenCalledTimes(1);
    expect(a.remove).toHaveBeenCalledTimes(1);
    expect(blobs[0]!.type).toBe('text/csv;charset=utf-8');
    expect(Buffer.from(await blobs[0]!.arrayBuffer()).toString('utf8')).toBe('a;b\n1;2');

    expect(revoke).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('prefixes a UTF-8 BOM when requested (Excel, §5.8)', async () => {
    const blobs: Blob[] = [];
    jest.spyOn(URL, 'createObjectURL').mockImplementation((b) => (blobs.push(b as Blob), 'blob:y'));
    jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    await files.share({ name: 'p.csv', mimeType: 'text/csv', content: 'ä', bom: true });
    expect([...Buffer.from(await blobs[0]!.arrayBuffer())]).toEqual([0xef, 0xbb, 0xbf, 0xc3, 0xa4]);
  });
});

describe('web pick: <input type=file>', () => {
  it('opens a CSV file chooser and resolves with the chosen file', async () => {
    const p = files.pick();
    const input = created[0]!;
    expect(input).toMatchObject({ tag: 'input', type: 'file', accept: '.csv,text/csv,text/plain' });
    expect(input.click).toHaveBeenCalled();
    input.files = [{ name: 'backup.csv', text: async () => 'content' }];
    (input.onchange as () => void)();
    await expect(p).resolves.toEqual({ name: 'backup.csv', content: 'content' });
  });

  it('resolves undefined when the change carries no file', async () => {
    const p = files.pick();
    const input = created[0]!;
    input.files = [];
    (input.onchange as () => void)();
    await expect(p).resolves.toBeUndefined();
  });

  it('resolves undefined when the user cancels the file dialog', async () => {
    const p = files.pick();
    (created[0]!.oncancel as () => void)();
    await expect(p).resolves.toBeUndefined();
  });
});
