#!/usr/bin/env node
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

import {PROTOCOL_DIR} from './contract.mjs';
import {loadContract} from './openrpc.mjs';

export const GENERATED_DIR = 'languages/typescript/src/generated';
const SCRIPT = 'protocols/universal-commerce-protocol/embedded-protocol/scripts/generate_typescript.mjs';

// The UCP schemas the contract refers to, by their path under
// https://ucp.dev/<version>/schemas/, and the wire types src/ucp.ts gives them.
// The generator refuses a reference it doesn't know, so a contract that starts
// to use another UCP schema is a decision here, not a silent `unknown`.
export const UCP_TYPES = Object.freeze({
  'shopping/checkout.json': {name: 'Checkout'},
  'common/types/error_response.json': {name: 'ErrorResponse'},
  'common/types/message.json': {name: 'Message'},
  'ucp.json#/$defs/success': {name: 'UcpSuccess'},
  'ucp.json#/$defs/version': {inline: 'string'},
});

// Validation and annotation keywords TypeScript cannot express (or doesn't
// need): they never change the emitted type.
const IGNORED_KEYWORDS = new Set([
  '$comment',
  '$schema',
  'additionalProperties',
  'contains',
  'default',
  'deprecated',
  'description',
  'examples',
  'format',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'pattern',
  'title',
  'uniqueItems',
]);
const ANNOTATIONS = new Set(['$comment', 'description', 'title']);
const HANDLED_KEYWORDS = new Set([
  '$ref',
  'allOf',
  'anyOf',
  'const',
  'enum',
  'items',
  'not',
  'oneOf',
  'properties',
  'required',
  'type',
]);

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function quote(value) {
  return JSON.stringify(String(value));
}

function literal(value) {
  return typeof value === 'string' ? quote(value) : JSON.stringify(value);
}

function propertyKey(name) {
  return IDENTIFIER.test(name) ? name : quote(name);
}

export function pascalCase(name) {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function doc(description, indent) {
  if (typeof description !== 'string' || description.trim() === '') return '';
  const lines = description.replace(/\*\//g, '*\\/').trim().split('\n').map(line => line.trimEnd());
  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`;
  return `${indent}/**\n${lines.map(line => `${indent} * ${line}`.trimEnd()).join('\n')}\n${indent} */\n`;
}

function indented(text, indent) {
  return text.split('\n').join(`\n${indent}`);
}

// Joins members into a union or an intersection. A union member that is an
// intersection is parenthesized for the reader, an intersection member that is
// a union because it must be.
function group(parts, separator) {
  const union = separator === ' | ';
  return parts
    .map(part => ((union ? part.precedence === 1 : part.precedence === 0) ? `(${part.text})` : part.text))
    .join(separator);
}

// A type expression and how tightly it binds: 0 union, 1 intersection, 2 atom.
const atom = text => ({text, precedence: 2});

class SchemaConverter {
  constructor({version, document}) {
    this.version = version;
    this.document = document;
    this.imports = new Set();
  }

  reference(ref, where) {
    if (ref.startsWith('#/components/schemas/')) {
      return atom(pascalCase(ref.slice('#/components/schemas/'.length)));
    }
    const prefix = `https://ucp.dev/${this.version}/schemas/`;
    const known = ref.startsWith(prefix) ? UCP_TYPES[ref.slice(prefix.length)] : undefined;
    if (!known) {
      throw new Error(
        `${this.document}: ${where} refers to ${ref}, which the generator has no TypeScript type for. ` +
          'Map it in UCP_TYPES (scripts/generate_typescript.mjs) and src/ucp.ts.',
      );
    }
    if (known.inline) return atom(known.inline);
    this.imports.add(known.name);
    return atom(known.name);
  }

  schema(schema, where) {
    if (schema === true) return atom('unknown');
    if (schema === false) return atom('never');
    if (typeof schema !== 'object' || schema === null) {
      throw new Error(`${this.document}: ${where} is not a schema`);
    }
    const unsupported = Object.keys(schema).filter(
      key => !HANDLED_KEYWORDS.has(key) && !IGNORED_KEYWORDS.has(key) && !key.startsWith('x-'),
    );
    if (unsupported.length > 0) {
      throw new Error(`${this.document}: ${where} uses the unsupported keyword ${unsupported.join(', ')}`);
    }
    if (schema.$ref !== undefined) return this.reference(schema.$ref, where);

    const parts = [];
    for (const [index, member] of (schema.allOf ?? []).entries()) {
      parts.push(this.schema(member, `${where}.allOf[${index}]`));
    }
    const own = this.structure(schema, where);
    if (own) parts.push(own);
    if (schema.not !== undefined) parts.push(this.negation(schema.not, `${where}.not`));
    if (parts.length === 0) return atom('unknown');
    if (parts.length === 1) return parts[0];
    return {text: group(parts, ' & '), precedence: 1};
  }

  structure(schema, where) {
    if (schema.const !== undefined) return atom(literal(schema.const));
    if (schema.enum) return this.union(schema.enum.map(value => atom(literal(value))));
    for (const keyword of ['oneOf', 'anyOf']) {
      if (schema[keyword]) {
        return this.union(schema[keyword].map((member, index) => this.schema(member, `${where}.${keyword}[${index}]`)));
      }
    }
    const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
    if (types.length === 0) {
      if (schema.properties || schema.required) return this.object(schema, where);
      if (schema.items) return this.array(schema, where);
      return undefined;
    }
    const members = types.map(type => {
      switch (type) {
        case 'string':
          return atom('string');
        case 'integer':
        case 'number':
          return atom('number');
        case 'boolean':
          return atom('boolean');
        case 'null':
          return atom('null');
        case 'array':
          return this.array(schema, where);
        case 'object':
          return this.object(schema, where);
        default:
          throw new Error(`${this.document}: ${where} has the unsupported type ${type}`);
      }
    });
    return members.length === 1 ? members[0] : this.union(members);
  }

  union(members) {
    if (members.length === 1) return members[0];
    return {text: group(members, ' | '), precedence: 0};
  }

  array(schema, where) {
    const element = schema.items === undefined ? atom('unknown') : this.schema(schema.items, `${where}.items`);
    return atom(`readonly ${element.precedence < 2 ? `(${element.text})` : element.text}[]`);
  }

  object(schema, where) {
    const properties = Object.entries(schema.properties ?? {});
    const required = new Set(schema.required ?? []);
    // A name required here but defined by another allOf branch: present, with that branch's type.
    const definedElsewhere = [...required].filter(name => !Object.hasOwn(schema.properties ?? {}, name));
    if (properties.length === 0 && definedElsewhere.length === 0) return atom('object');
    return atom(
      this.fields(
        [
          ...properties.map(([name, property]) => ({
            name,
            schema: property,
            description: typeof property === 'object' ? property.description : undefined,
            required: required.has(name),
          })),
          ...definedElsewhere.map(name => ({name, schema: true, required: true})),
        ],
        where,
      ),
    );
  }

  // not: {required: [a, b]} (never both) becomes {a?: never} | {b?: never}; other forms are refused.
  negation(schema, where) {
    const names = typeof schema === 'object' && schema !== null ? schema.required : undefined;
    const others = Object.keys(schema ?? {}).filter(key => key !== 'required' && !ANNOTATIONS.has(key));
    if (!Array.isArray(names) || names.length === 0 || others.length > 0) {
      throw new Error(
        `${this.document}: ${where} uses a form of not the generator cannot express; it supports only {required: [names]}`,
      );
    }
    return this.union(names.map(name => atom(this.fields([{name, schema: false, required: false}], where))));
  }

  /** An object type from named fields; the fields of an object schema and the by-name params of a method. */
  fields(fields, where) {
    if (fields.length === 0) return '{readonly [key: string]: never}';
    const lines = fields.map(field => {
      const type = this.schema(field.schema, `${where}.${field.name}`);
      const optional = field.required ? '' : '?';
      return `${doc(field.description, '  ')}  readonly ${propertyKey(field.name)}${optional}: ${indented(type.text, '  ')};`;
    });
    return `{\n${lines.join('\n')}\n}`;
  }
}

function header(extra = []) {
  return [`// This file is generated by ${SCRIPT}.`, ...extra, '// Do not edit directly.', ''].join('\n');
}

function sideModule(contract, name) {
  const side = contract[name];
  const converter = new SchemaConverter({version: contract.version, document: side.document});
  const components = Object.entries(side.schemas).map(([schemaName, schema]) => {
    const type = converter.schema(schema, `#/components/schemas/${schemaName}`);
    return `${doc(schema.description, '')}export type ${pascalCase(schemaName)} = ${type.text};\n`;
  });

  const fieldsOf = method =>
    converter.fields(
      method.params.map(param => ({
        name: param.name,
        schema: param.schema,
        description: param.description,
        required: param.required,
      })),
      method.name,
    );
  const requests = side.methods
    .filter(method => method.kind === 'request')
    .map(method => {
      const result = converter.schema(method.result, `${method.name}.result`);
      return (
        `${doc(method.description, '  ')}  readonly ${quote(method.name)}: {\n` +
        `    readonly params: ${indented(fieldsOf(method), '    ')};\n` +
        `    readonly result: ${indented(result.text, '    ')};\n` +
        '  };'
      );
    });
  const notifications = side.methods
    .filter(method => method.kind === 'notification')
    .map(method => `${doc(method.description, '  ')}  readonly ${quote(method.name)}: ${indented(fieldsOf(method), '  ')};`);

  const imports = [...converter.imports].sort();
  const lines = [
    header([`// Contract: ${side.source}`]),
    ...(imports.length > 0 ? [`import type { ${imports.join(', ')} } from "../ucp";\n`] : []),
    ...components,
    `${doc(`The requests the ${name} receives.`, '')}export type Requests = {\n${requests.join('\n')}\n};\n`,
    `${doc(`The notifications the ${name} receives.`, '')}export type Notifications = {\n${notifications.join('\n')}\n};\n`,
    `${doc(`Everything the ${name} receives.`, '')}export type Contract = {\n  readonly requests: Requests;\n  readonly notifications: Notifications;\n};\n`,
  ];
  return lines.join('\n');
}

/** The generated TypeScript sources for a contract, by path relative to the protocol directory. */
export function generateTypescript(contract) {
  return {
    [`${GENERATED_DIR}/version.ts`]: `${header()}\nexport const SPEC_VERSION = ${quote(contract.version)};\n`,
    [`${GENERATED_DIR}/host.ts`]: sideModule(contract, 'host'),
    [`${GENERATED_DIR}/element.ts`]: sideModule(contract, 'element'),
  };
}

async function main(argv) {
  const check = argv.includes('--check');
  if (argv.some(arg => arg !== '--check')) {
    throw new Error('Usage: node scripts/generate_typescript.mjs [--check]');
  }
  const files = generateTypescript(await loadContract());
  const stale = [];
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(PROTOCOL_DIR, relative);
    const current = await readFile(file, 'utf8').catch(() => undefined);
    if (current === content) continue;
    stale.push(relative);
    if (!check) {
      await mkdir(path.dirname(file), {recursive: true});
      await writeFile(file, content);
    }
  }
  if (check && stale.length > 0) {
    throw new Error(`Generated files are stale: ${stale.join(', ')}. Run the TypeScript codegen.`);
  }
  console.log(check ? 'The generated TypeScript is up to date.' : `Generated ${Object.keys(files).length} TypeScript files.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
