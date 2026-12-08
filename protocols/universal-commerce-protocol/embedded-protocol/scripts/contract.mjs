#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// The contract is a pair of published OpenRPC documents: what the host receives
// and what the element receives. Both documents are vendored byte for byte and
// pinned by digest in source-lock.json.
export const PROTOCOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DOCUMENTS = Object.freeze({
  host: 'shop_pay.host.openrpc.json',
  element: 'shop_pay.element.openrpc.json',
});

const VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const USAGE = `Usage:
  node scripts/contract.mjs check [--remote]
  node scripts/contract.mjs update [--version <YYYY-MM-DD>] [--dry-run]

Commands:
  check   Verify the vendored documents against source-lock.json. With --remote,
          also compare them with the published documents. Writes nothing.
  update  Download the published documents for a version (the pinned one by
          default), vendor them unmodified and record their digests.
`;

export function sourceUrl(version, document) {
  return `https://shopify.dev/ucp/shop-pay-handler/${version}/${document}`;
}

export function localPath(document) {
  return `services/${document}`;
}

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

export async function readLock(dir = PROTOCOL_DIR) {
  return JSON.parse(await readFile(path.join(dir, 'source-lock.json'), 'utf8'));
}

function lockEntry(lock, document) {
  return lock.files?.find(entry => entry.local === localPath(document));
}

/** Everything that keeps the vendored contract from matching its pin; empty when it matches. */
export async function verifyContract(dir = PROTOCOL_DIR) {
  const lock = await readLock(dir);
  const problems = [];
  if (!VERSION_PATTERN.test(lock.protocolVersion ?? '')) {
    problems.push(`source-lock.json has no YYYY-MM-DD protocolVersion: ${lock.protocolVersion}`);
  }
  const expected = Object.values(DOCUMENTS).map(localPath);
  for (const entry of lock.files ?? []) {
    if (!expected.includes(entry.local)) {
      problems.push(`source-lock.json pins an unknown file: ${entry.local}`);
    }
  }
  for (const document of Object.values(DOCUMENTS)) {
    const entry = lockEntry(lock, document);
    if (!entry) {
      problems.push(`source-lock.json has no entry for ${localPath(document)}`);
      continue;
    }
    if (entry.source !== sourceUrl(lock.protocolVersion, document)) {
      problems.push(`${entry.local} is pinned to ${entry.source}, not the ${lock.protocolVersion} document`);
    }
    let content;
    try {
      content = await readFile(path.join(dir, entry.local));
    } catch {
      problems.push(`${entry.local} is missing`);
      continue;
    }
    if (sha256(content) !== entry.sha256) {
      problems.push(`${entry.local} doesn't match its pinned sha256; vendored documents change only through update`);
      continue;
    }
    const version = JSON.parse(content.toString('utf8')).info?.version;
    if (version !== lock.protocolVersion) {
      problems.push(`${entry.local} is version ${version}, not ${lock.protocolVersion}`);
    }
  }
  return problems;
}

async function download(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The vendored files that differ from what is published at their pinned sources. */
export async function comparePublished({dir = PROTOCOL_DIR, fetchImpl = fetch} = {}) {
  const lock = await readLock(dir);
  const drift = [];
  for (const entry of lock.files) {
    const published = await download(entry.source, fetchImpl);
    if (sha256(published) !== entry.sha256) {
      drift.push(`${entry.local} differs from ${entry.source}`);
    }
  }
  return drift;
}

/** Vendors the published documents for a version and pins them. Returns the files whose content changed. */
export async function updateContract({dir = PROTOCOL_DIR, version, fetchImpl = fetch, dryRun = false} = {}) {
  const current = await readLock(dir).catch(() => undefined);
  const target = version ?? current?.protocolVersion;
  if (!VERSION_PATTERN.test(target ?? '')) {
    throw new Error(`Pass --version <YYYY-MM-DD>; got ${target}`);
  }
  const files = [];
  for (const document of Object.values(DOCUMENTS)) {
    const source = sourceUrl(target, document);
    const content = await download(source, fetchImpl);
    let parsed;
    try {
      parsed = JSON.parse(content.toString('utf8'));
    } catch {
      throw new Error(`${source} is not JSON`);
    }
    if (typeof parsed.openrpc !== 'string' || parsed.info?.version !== target) {
      throw new Error(`${source} is not a ${target} OpenRPC document`);
    }
    files.push({local: localPath(document), source, sha256: sha256(content), content});
  }
  const changed = files
    .filter(file => lockEntry(current ?? {}, path.basename(file.local))?.sha256 !== file.sha256)
    .map(file => file.local);
  if (!dryRun) {
    for (const file of files) {
      await mkdir(path.dirname(path.join(dir, file.local)), {recursive: true});
      await writeFile(path.join(dir, file.local), file.content);
    }
    const lock = {
      protocolVersion: target,
      files: files.map(({local, source, sha256: digest}) => ({local, source, sha256: digest})),
    };
    await writeFile(path.join(dir, 'source-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  }
  return {version: target, changed};
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {command, remote: false, dryRun: false, version: undefined};
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--remote' && command === 'check') options.remote = true;
    else if (arg === '--dry-run' && command === 'update') options.dryRun = true;
    else if (arg === '--version' && command === 'update' && rest[index + 1]) options.version = rest[++index];
    else throw new Error(`Unknown argument: ${arg}\n\n${USAGE}`);
  }
  if (command !== 'check' && command !== 'update') throw new Error(USAGE);
  return options;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.command === 'check') {
    const problems = await verifyContract();
    if (options.remote && problems.length === 0) problems.push(...(await comparePublished()));
    if (problems.length > 0) throw new Error(problems.join('\n'));
    console.log(
      options.remote
        ? 'The vendored contract matches its pin and the published documents.'
        : 'The vendored contract matches its pin.',
    );
    return;
  }
  const {version, changed} = await updateContract(options);
  const verb = options.dryRun ? 'would change' : 'changed';
  console.log(
    changed.length === 0
      ? `The ${version} contract is already vendored.`
      : `The ${version} contract ${verb}: ${changed.join(', ')}. Run the TypeScript codegen next.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
