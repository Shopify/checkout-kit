import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, test} from 'vitest';

import {
  DOCUMENTS,
  PROTOCOL_DIR,
  comparePublished,
  localPath,
  sha256,
  sourceUrl,
  updateContract,
  verifyContract,
} from './contract.mjs';

const scratch = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map(dir => rm(dir, {recursive: true, force: true})));
});

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'embedded-protocol-contract-'));
  scratch.push(dir);
  return dir;
}

async function copyOfTheProtocol() {
  const dir = await tempDir();
  await cp(path.join(PROTOCOL_DIR, 'services'), path.join(dir, 'services'), {recursive: true});
  await cp(path.join(PROTOCOL_DIR, 'source-lock.json'), path.join(dir, 'source-lock.json'));
  return dir;
}

const document = (version, title) =>
  `${JSON.stringify({openrpc: '1.3.2', info: {title, version}, methods: []}, null, 2)}\n`;

function publisher(version, overrides = {}) {
  const documents = {
    [sourceUrl(version, DOCUMENTS.host)]: document(version, 'Host'),
    [sourceUrl(version, DOCUMENTS.element)]: document(version, 'Element'),
    ...overrides,
  };
  return async url => {
    const body = documents[url];
    return body === undefined
      ? {ok: false, status: 404}
      : {ok: true, status: 200, arrayBuffer: async () => Buffer.from(body)};
  };
}

describe('verifyContract', () => {
  test('accepts the vendored documents', async () => {
    expect(await verifyContract()).toEqual([]);
  });

  test('rejects a document changed by hand, a missing one, and a lock that names another file', async () => {
    const dir = await copyOfTheProtocol();
    const host = path.join(dir, localPath(DOCUMENTS.host));
    await writeFile(host, `${await readFile(host, 'utf8')} `);
    expect(await verifyContract(dir)).toEqual([
      expect.stringContaining('services/shop_pay.host.openrpc.json doesn\'t match its pinned sha256'),
    ]);

    await rm(host);
    expect(await verifyContract(dir)).toEqual(['services/shop_pay.host.openrpc.json is missing']);

    const lockPath = path.join(dir, 'source-lock.json');
    const lock = JSON.parse(await readFile(lockPath, 'utf8'));
    lock.files.push({local: 'services/other.json', source: 'https://example.com/other.json', sha256: '0'});
    await writeFile(lockPath, JSON.stringify(lock));
    expect(await verifyContract(dir)).toContain('source-lock.json pins an unknown file: services/other.json');
  });

  test('rejects a pin to another version, or to a source that is not the published document', async () => {
    const dir = await copyOfTheProtocol();
    const lockPath = path.join(dir, 'source-lock.json');
    const lock = JSON.parse(await readFile(lockPath, 'utf8'));
    lock.files[0].source = 'https://example.com/host.json';
    await writeFile(lockPath, JSON.stringify(lock));
    expect(await verifyContract(dir)).toEqual([
      expect.stringContaining('is pinned to https://example.com/host.json'),
    ]);

    lock.files[0].source = sourceUrl(lock.protocolVersion, DOCUMENTS.host);
    lock.protocolVersion = '2026-11-01';
    await writeFile(lockPath, JSON.stringify(lock));
    const problems = await verifyContract(dir);
    expect(problems.some(problem => problem.includes('is version 2026-08-25, not 2026-11-01'))).toBe(true);

    lock.protocolVersion = 'latest';
    await writeFile(lockPath, JSON.stringify(lock));
    expect((await verifyContract(dir))[0]).toContain('no YYYY-MM-DD protocolVersion');
  });
});

describe('updateContract', () => {
  test('vendors the published documents unmodified and pins them', async () => {
    const dir = await tempDir();

    const result = await updateContract({dir, version: '2026-11-01', fetchImpl: publisher('2026-11-01')});

    expect(result).toEqual({
      version: '2026-11-01',
      changed: ['services/shop_pay.host.openrpc.json', 'services/shop_pay.element.openrpc.json'],
    });
    expect(await readFile(path.join(dir, localPath(DOCUMENTS.host)), 'utf8')).toBe(document('2026-11-01', 'Host'));
    const lock = JSON.parse(await readFile(path.join(dir, 'source-lock.json'), 'utf8'));
    expect(lock).toEqual({
      protocolVersion: '2026-11-01',
      files: [
        {
          local: 'services/shop_pay.host.openrpc.json',
          source: sourceUrl('2026-11-01', DOCUMENTS.host),
          sha256: sha256(document('2026-11-01', 'Host')),
        },
        {
          local: 'services/shop_pay.element.openrpc.json',
          source: sourceUrl('2026-11-01', DOCUMENTS.element),
          sha256: sha256(document('2026-11-01', 'Element')),
        },
      ],
    });
    expect(await verifyContract(dir)).toEqual([]);
  });

  test('uses the pinned version unless told otherwise, and reports only what changed', async () => {
    const dir = await tempDir();
    await updateContract({dir, version: '2026-11-01', fetchImpl: publisher('2026-11-01')});

    expect(await updateContract({dir, fetchImpl: publisher('2026-11-01')})).toEqual({
      version: '2026-11-01',
      changed: [],
    });
    const revised = publisher('2026-11-01', {
      [sourceUrl('2026-11-01', DOCUMENTS.element)]: document('2026-11-01', 'Element, revised'),
    });
    expect((await updateContract({dir, fetchImpl: revised})).changed).toEqual([
      'services/shop_pay.element.openrpc.json',
    ]);
  });

  test('writes nothing for a dry run', async () => {
    const dir = await tempDir();

    const result = await updateContract({dir, version: '2026-11-01', dryRun: true, fetchImpl: publisher('2026-11-01')});

    expect(result.changed).toHaveLength(2);
    await expect(readFile(path.join(dir, 'source-lock.json'))).rejects.toThrow();
  });

  test('refuses what is not the requested version of the contract, writing nothing', async () => {
    const dir = await tempDir();
    const published = overrides => updateContract({dir, version: '2026-11-01', fetchImpl: publisher('2026-11-01', overrides)});
    const host = sourceUrl('2026-11-01', DOCUMENTS.host);

    await expect(published({[host]: document('2026-08-25', 'Host')})).rejects.toThrow('is not a 2026-11-01 OpenRPC document');
    await expect(published({[host]: '<html>'})).rejects.toThrow('is not JSON');
    await expect(
      updateContract({dir, version: '2099-01-01', fetchImpl: publisher('2026-11-01')}),
    ).rejects.toThrow('answered 404');
    await expect(updateContract({dir, version: 'next', fetchImpl: publisher('2026-11-01')})).rejects.toThrow(
      'Pass --version',
    );
    await expect(readFile(path.join(dir, 'source-lock.json'))).rejects.toThrow();
  });
});

describe('comparePublished', () => {
  test('finds no drift when the published documents are the vendored ones', async () => {
    const dir = await copyOfTheProtocol();
    const lock = JSON.parse(await readFile(path.join(dir, 'source-lock.json'), 'utf8'));
    const served = Object.fromEntries(
      await Promise.all(
        lock.files.map(async file => [file.source, await readFile(path.join(dir, file.local), 'utf8')]),
      ),
    );

    const fetchImpl = async url => ({ok: true, status: 200, arrayBuffer: async () => Buffer.from(served[url])});

    expect(await comparePublished({dir, fetchImpl})).toEqual([]);

    served[lock.files[1].source] += ' ';
    expect(await comparePublished({dir, fetchImpl})).toEqual([
      `${lock.files[1].local} differs from ${lock.files[1].source}`,
    ]);
  });
});
