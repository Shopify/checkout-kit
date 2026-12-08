import {readFile} from 'node:fs/promises';
import path from 'node:path';

import {DOCUMENTS, PROTOCOL_DIR, localPath, readLock, verifyContract} from './contract.mjs';

const METHOD_NAME = /^ep(\.[a-z_]+)+$/;

function fail(document, message) {
  throw new Error(`${document}: ${message}`);
}

/**
 * Reads one OpenRPC document into the language-neutral model every generator
 * works from: the methods, split into requests and notifications, and the
 * component schemas.
 */
export function parseDocument(document, name) {
  if (typeof document.openrpc !== 'string') fail(name, 'is not an OpenRPC document');
  const seen = new Set();
  const methods = (document.methods ?? []).map(method => {
    if (!METHOD_NAME.test(method.name ?? '')) fail(name, `has the method name ${method.name}`);
    if (seen.has(method.name)) fail(name, `declares ${method.name} twice`);
    seen.add(method.name);
    if (method.paramStructure !== 'by-name') {
      fail(name, `${method.name} must use by-name params`);
    }
    const params = (method.params ?? []).map(param => {
      if (typeof param.name !== 'string' || param.schema === undefined) {
        fail(name, `${method.name} has a param without a name or schema`);
      }
      return {
        name: param.name,
        description: param.description,
        required: param.required === true,
        schema: param.schema,
      };
    });
    if (method.result !== undefined && method.result.schema === undefined) {
      fail(name, `${method.name} has a result without a schema`);
    }
    return {
      name: method.name,
      description: method.description,
      kind: method.result === undefined ? 'notification' : 'request',
      params,
      result: method.result?.schema,
    };
  });
  if (methods.length === 0) fail(name, 'declares no methods');
  return {
    title: document.info?.title ?? name,
    description: document.info?.description,
    version: document.info?.version,
    methods,
    schemas: document.components?.schemas ?? {},
  };
}

/** The pinned contract: its version and each side's model. */
export async function loadContract(dir = PROTOCOL_DIR) {
  const problems = await verifyContract(dir);
  if (problems.length > 0) {
    throw new Error(`The vendored contract doesn't match its pin:\n${problems.join('\n')}`);
  }
  const lock = await readLock(dir);
  const side = async document => {
    const content = JSON.parse(await readFile(path.join(dir, localPath(document)), 'utf8'));
    const {source} = lock.files.find(file => file.local === localPath(document));
    return {...parseDocument(content, document), document, source};
  };
  return {
    version: lock.protocolVersion,
    host: await side(DOCUMENTS.host),
    element: await side(DOCUMENTS.element),
  };
}
