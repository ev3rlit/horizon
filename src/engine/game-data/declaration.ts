/** Browser adapter for the existing game-data declaration format and Catalog.cs contract. */
export class Catalog<T extends { id: string }> implements Iterable<Readonly<T>> {
  private readonly rows: Map<string, Readonly<T>>;
  private readonly values: readonly Readonly<T>[];
  constructor(records: readonly T[]) {
    this.rows = new Map();
    for (const record of records) {
      if (typeof record.id !== 'string' || !record.id.trim() || this.rows.has(record.id)) {
        throw Error(`Duplicate/empty catalog key: ${record.id}`);
      }
      this.rows.set(record.id, freeze(structuredClone(record)));
    }
    this.values = Object.freeze([...this.rows.values()]);
  }
  get count() { return this.rows.size; }
  get(id: string): Readonly<T> {
    const row = this.rows.get(id);
    if (!row) throw Error(`Missing catalog key: ${id}`);
    return row;
  }
  tryGet(id: string): Readonly<T> | undefined { return this.rows.get(id); }
  all(): readonly Readonly<T>[] { return this.values; }
  [Symbol.iterator]() { return this.values[Symbol.iterator](); }
}

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export interface DeclarationType {
  scalar?: string;
  shape?: string;
  value?: string;
  nullable?: boolean;
  enum?: { name: string; underlying?: string; members: Record<string, string | undefined> };
  element?: DeclarationType;
}

export interface DeclarationRule {
  kind: string;
  value?: unknown;
  field?: string;
  offset?: number;
  tolerance?: number;
  definition?: DeclarationValidation;
}

export interface DeclarationCondition {
  kind: string;
  field?: string;
  value?: unknown;
  children?: readonly DeclarationCondition[];
}

export interface DeclarationValidation {
  kind: string;
  field?: string;
  condition?: DeclarationCondition;
  rules?: readonly DeclarationRule[];
  children?: readonly DeclarationValidation[];
  otherwise?: DeclarationValidation;
}

export interface DeclarationField {
  name: string;
  property?: string;
  required?: boolean;
  default?: unknown;
  converter?: string;
  projection?: string;
  assetType?: string;
  addressTarget?: string;
  type: DeclarationType;
  rules?: readonly DeclarationRule[];
}

export interface DeclarationRelation {
  property?: string;
  kind: string;
  target: string;
  foreignKeys?: readonly string[];
  targetKeys?: readonly string[];
  mappedBy?: string;
  orderBy?: string;
  required?: boolean;
}

export interface DeclarationObject {
  name: string;
  collection?: string;
  key?: readonly string[];
  extends?: string;
  embeds?: readonly string[];
  implements?: readonly string[];
  abstract?: boolean;
  interface?: boolean;
  fields: readonly DeclarationField[];
  relations?: readonly DeclarationRelation[];
  indexes?: readonly unknown[];
  validation?: readonly DeclarationValidation[];
}

export interface Declaration {
  version: number;
  objects: readonly DeclarationObject[];
}

type Catalogs<T> = {
  [K in keyof T as T[K] extends readonly { id: string }[] ? K : never]:
    T[K] extends readonly (infer R extends { id: string })[] ? Catalog<R> : never;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fail(location: string, message: string): never {
  throw Error(`game-data ${location}: ${message}`);
}

const INT_BOUNDS: Record<string, readonly [number, number]> = {
  int8: [-128, 127],
  'System.SByte': [-128, 127],
  uint8: [0, 255],
  'System.Byte': [0, 255],
  int16: [-32768, 32767],
  'System.Int16': [-32768, 32767],
  uint16: [0, 65535],
  'System.UInt16': [0, 65535],
  int32: [-2147483648, 2147483647],
  'System.Int32': [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  'System.UInt32': [0, 4294967295],
};

const SAFE_INT64_SCALARS = new Set(['int64', 'System.Int64', 'uint64', 'System.UInt64']);
const FLOAT_SCALARS = new Set(['float32', 'System.Single', 'float64', 'System.Double']);
const STRING_SCALARS = new Set(['string', 'System.String']);
const BOOL_SCALARS = new Set(['bool', 'System.Boolean']);

function inferShape(type: DeclarationType): 'Scalar' | 'Object' | 'List' | string {
  if (type.shape) return type.shape;
  if (type.element) return 'List';
  if (type.value) return 'Object';
  return 'Scalar';
}

function isSupportedScalar(type: DeclarationType): boolean {
  if (type.enum) return true;
  const s = type.scalar ?? '';
  return (
    STRING_SCALARS.has(s) ||
    BOOL_SCALARS.has(s) ||
    Object.hasOwn(INT_BOUNDS, s) ||
    SAFE_INT64_SCALARS.has(s) ||
    FLOAT_SCALARS.has(s)
  );
}

function resolvePath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const seg of path.split('.')) {
    if (!isObject(cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function resolveSchemaType(objectsByName: Map<string, DeclarationObject>, obj: DeclarationObject, path: string): DeclarationType | undefined {
  let cur: DeclarationObject | undefined = obj;
  const parts = path.split('.');
  for (let i = 0; i < parts.length; i++) {
    const field = cur?.fields.find(f => f.name === parts[i]);
    if (!field) return undefined;
    if (i === parts.length - 1) return field.type;
    const shape = inferShape(field.type);
    if (shape !== 'Object' || !field.type.value) return undefined;
    cur = objectsByName.get(field.type.value);
  }
  return undefined;
}

const SCALAR_ALIASES: Record<string, string> = {
  string: 'System.String',
  bool: 'System.Boolean',
  char: 'System.Char',
  int8: 'System.SByte',
  uint8: 'System.Byte',
  int16: 'System.Int16',
  uint16: 'System.UInt16',
  int32: 'System.Int32',
  uint32: 'System.UInt32',
  int64: 'System.Int64',
  uint64: 'System.UInt64',
  float32: 'System.Single',
  float64: 'System.Double',
  decimal: 'System.Decimal',
};

function normalizeScalar(scalar: string | undefined): string {
  if (!scalar) return '';
  return SCALAR_ALIASES[scalar] ?? scalar;
}

function sameType(a: DeclarationType | undefined, b: DeclarationType | undefined): boolean {
  if (!a || !b) return false;
  return inferShape(a) === inferShape(b) && normalizeScalar(a.scalar) === normalizeScalar(b.scalar) && (a.value ?? '') === (b.value ?? '');
}

function isMissing(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'string' && !value.trim();
}

function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalValue).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return '{' + entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalValue(v)}`).join(',') + '}';
}

function validateScalar(at: string, value: unknown, type: DeclarationType): void {
  if (type.enum) {
    if (typeof value !== 'string' || !Object.hasOwn(type.enum.members, value)) {
      fail(at, 'undefined enum member');
    }
    return;
  }
  const s = type.scalar ?? '';
  if (STRING_SCALARS.has(s)) {
    if (typeof value !== 'string') fail(at, 'expected string');
    return;
  }
  if (BOOL_SCALARS.has(s)) {
    if (typeof value !== 'boolean') fail(at, 'expected boolean');
    return;
  }
  if (Object.hasOwn(INT_BOUNDS, s)) {
    const [min, max] = INT_BOUNDS[s];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      fail(at, `expected ${s}`);
    }
    return;
  }
  if (SAFE_INT64_SCALARS.has(s)) {
    if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
      fail(at, `expected safe integer for ${s}`);
    }
    if ((s === 'uint64' || s === 'System.UInt64') && value < 0) {
      fail(at, `expected nonnegative ${s}`);
    }
    return;
  }
  if (FLOAT_SCALARS.has(s)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail(at, 'expected finite number');
    }
    return;
  }
  fail(at, `unsupported scalar ${type.scalar}`);
}

function evaluateCondition(root: Record<string, unknown>, cond: DeclarationCondition, at: string): boolean {
  switch (cond.kind) {
    case 'equal':
      if (!cond.field) fail(at, 'condition equal requires field');
      return resolvePath(root, cond.field) === cond.value;
    case 'exists':
      if (!cond.field) fail(at, 'condition exists requires field');
      return !isMissing(resolvePath(root, cond.field));
    case 'all':
      if (!cond.children?.length) fail(at, 'condition all requires children');
      return cond.children.every(c => evaluateCondition(root, c, at));
    case 'any':
      if (!cond.children?.length) fail(at, 'condition any requires children');
      return cond.children.some(c => evaluateCondition(root, c, at));
    case 'not':
      if (cond.children?.length !== 1) fail(at, 'condition not requires 1 child');
      return !evaluateCondition(root, cond.children[0], at);
    default:
      fail(at, `unsupported condition ${cond.kind}`);
  }
}

function applyRules(root: Record<string, unknown>, value: unknown, rules: readonly DeclarationRule[] | undefined, at: string): void {
  for (const rule of rules ?? []) {
    if (rule.kind !== 'Required' && rule.kind !== 'Null' && (value === null || value === undefined)) {
      continue;
    }
    switch (rule.kind) {
      case 'Required':
        if (isMissing(value)) fail(at, 'Required rule failed');
        break;
      case 'Null':
        if (value !== null && value !== undefined) fail(at, 'Null rule failed');
        break;
      case 'Min':
      case 'Max':
      case 'GreaterThan': {
        if (typeof value !== 'number' || typeof rule.value !== 'number') {
          fail(at, 'numeric rule requires numbers');
        }
        if (
          (rule.kind === 'Min' && value < rule.value) ||
          (rule.kind === 'Max' && value > rule.value) ||
          (rule.kind === 'GreaterThan' && value <= rule.value)
        ) {
          fail(at, `${rule.kind} ${rule.value} failed`);
        }
        break;
      }
      case 'Equal':
        if (value !== rule.value) fail(at, `Equal ${String(rule.value)} failed`);
        break;
      case 'LessThanField':
      case 'GreaterThanOrEqualToField': {
        if (!rule.field) fail(at, `${rule.kind} requires field`);
        const other = resolvePath(root, rule.field);
        if (typeof value !== 'number' || typeof other !== 'number') {
          fail(at, `${rule.kind} requires numeric values`);
        }
        if (rule.kind === 'LessThanField' && !(value < other)) {
          fail(at, `${rule.kind} ${rule.field} failed`);
        }
        if (rule.kind === 'GreaterThanOrEqualToField' && !(value >= other)) {
          fail(at, `${rule.kind} ${rule.field} failed`);
        }
        break;
      }
      case 'EqualToField': {
        if (!rule.field) fail(at, 'EqualToField requires field');
        const other = resolvePath(root, rule.field);
        const offset = rule.offset ?? 0;
        if (offset === 0) {
          if (value !== other) fail(at, `EqualToField ${rule.field} failed`);
        } else {
          if (typeof value !== 'number' || typeof other !== 'number' || value !== other + offset) {
            fail(at, `EqualToField ${rule.field} failed`);
          }
        }
        break;
      }
      case 'MinCount': {
        if (typeof rule.value !== 'number' || !Number.isInteger(rule.value) || rule.value < 0) {
          fail(at, 'MinCount requires non-negative integer value');
        }
        const count = Array.isArray(value) ? value.length : typeof value === 'string' ? value.length : -1;
        if (count < rule.value) fail(at, `MinCount ${rule.value} failed`);
        break;
      }
      case 'Distinct': {
        if (!Array.isArray(value)) fail(at, 'Distinct requires list');
        const seen = new Set<string>();
        for (const item of value) {
          const key = canonicalValue(item);
          if (seen.has(key)) fail(at, 'Distinct failed');
          seen.add(key);
        }
        break;
      }
      case 'UniqueBy': {
        if (!Array.isArray(value) || !rule.field) fail(at, 'UniqueBy requires list and field');
        const seen = new Set<string>();
        for (const item of value) {
          const key = canonicalValue(resolvePath(item, rule.field));
          if (seen.has(key)) fail(at, `UniqueBy ${rule.field} failed`);
          seen.add(key);
        }
        break;
      }
      case 'SumEquals': {
        if (!Array.isArray(value) || !rule.field || typeof rule.value !== 'number') {
          fail(at, 'SumEquals requires list, field, and numeric value');
        }
        let sum = 0;
        for (const item of value) {
          const v = resolvePath(item, rule.field);
          if (typeof v !== 'number') fail(at, 'SumEquals field must be numeric');
          sum += v;
        }
        const tol = rule.tolerance ?? 0;
        if (Math.abs(sum - rule.value) > tol) fail(at, `SumEquals ${rule.value} failed`);
        break;
      }
      case 'Each':
      case 'AllExceptLast':
      case 'Last': {
        if (!Array.isArray(value) || !rule.definition) {
          fail(at, `${rule.kind} requires list and definition`);
        }
        const selected =
          rule.kind === 'AllExceptLast' ? value.slice(0, -1) :
          rule.kind === 'Last' ? value.slice(-1) :
          value;
        for (let idx = 0; idx < selected.length; idx++) {
          const elem = selected[idx];
          if (!isObject(elem)) fail(`${at}[${idx}]`, 'expected object element');
          applyValidation(elem, rule.definition, `${at}[${idx}]`);
        }
        break;
      }
      default:
        fail(at, `unsupported rule ${rule.kind}`);
    }
  }
}

function applyValidation(root: Record<string, unknown>, def: DeclarationValidation, at: string): void {
  switch (def.kind) {
    case 'when': {
      if (!def.condition || def.children?.length !== 1) {
        fail(at, 'when validation requires condition and 1 child');
      }
      if (evaluateCondition(root, def.condition, at)) {
        applyValidation(root, def.children[0], at);
      } else if (def.otherwise) {
        applyValidation(root, def.otherwise, at);
      }
      return;
    }
    case 'field':
      if (!def.field) fail(at, 'field validation requires field path');
      applyRules(root, resolvePath(root, def.field), def.rules, `${at}.${def.field}`);
      break;
    case 'object':
      break;
    default:
      fail(at, `unsupported validation kind ${def.kind}`);
  }
  for (const child of def.children ?? []) {
    applyValidation(root, child, at);
  }
}

/** Runtime validation uses a deliberately supported declaration subset; unsupported contracts fail closed.
 * Full schema/data validation and generation remain owned by tools/game-data's Go CLI. */
export function loadCatalogs<T extends Record<string, unknown>>(source: T, schema: Declaration): Catalogs<T> {
  if (schema.version !== 1 || source.schemaVersion !== 1) {
    fail('schemaVersion', 'expected version 1');
  }
  if (!Array.isArray(schema.objects) || !schema.objects.length) {
    fail('schema', 'expected non-empty objects');
  }

  const objectsByName = new Map<string, DeclarationObject>();
  const entities: DeclarationObject[] = [];

  for (const definition of schema.objects) {
    if (!definition?.name || objectsByName.has(definition.name)) {
      fail(definition?.name ?? 'object', 'duplicate or empty object name');
    }
    if (definition.abstract || definition.interface || definition.extends || definition.embeds?.length || definition.implements?.length) {
      fail(definition.name, 'unsupported object inheritance/embeds/interface in web adapter');
    }
    if (definition.indexes?.length) {
      fail(definition.name, 'unsupported indexes in web adapter');
    }
    if (definition.collection) {
      if (definition.key?.length !== 1 || definition.key[0] !== 'id') {
        fail(definition.name, 'web adapter requires collection with id key');
      }
      entities.push(definition);
    } else if (definition.key?.length) {
      fail(definition.name, 'value object must not declare key');
    }
    objectsByName.set(definition.name, definition);
  }

  if (!entities.length) {
    fail('schema', 'expected at least one entity collection');
  }

  // Validate schema field shapes and check for circular value objects upfront.
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const validateSchemaType = (objName: string, field: DeclarationField, type: DeclarationType): void => {
    const at = `${objName}.${field.name}`;
    if (field.required && type.nullable) fail(at, 'required conflicts with nullable');
    if (field.converter || field.projection || field.assetType || field.addressTarget) {
      fail(at, 'unsupported converter/projection/asset metadata in web adapter');
    }
    const shape = inferShape(type);
    if (shape === 'List') {
      const element = type.element;
      if (!element) fail(at, 'unsupported web list element');
      const elShape = inferShape(element);
      if (elShape === 'Scalar') {
        if (!isSupportedScalar(element)) fail(at, 'unsupported web list element');
      } else if (elShape === 'Object') {
        const targetObj = element.value ? objectsByName.get(element.value) : undefined;
        if (!targetObj || targetObj.collection) fail(at, 'unsupported web list element');
      } else {
        fail(at, 'unsupported web list element');
      }
    } else if (shape === 'Object') {
      const targetObj = type.value ? objectsByName.get(type.value) : undefined;
      if (!targetObj || targetObj.collection) fail(at, `unknown value object ${type.value}`);
    } else if (shape === 'Scalar') {
      if (!isSupportedScalar(type)) fail(at, `unsupported scalar ${type.scalar}`);
    } else {
      fail(at, 'unsupported web field shape');
    }
  };

  const checkValueObjectCycles = (obj: DeclarationObject): void => {
    if (visited.has(obj.name)) return;
    if (visiting.has(obj.name)) fail(obj.name, 'circular value object reference');
    visiting.add(obj.name);
    for (const field of obj.fields) {
      validateSchemaType(obj.name, field, field.type);
      const shape = inferShape(field.type);
      if (shape === 'Object' && field.type.value) {
        checkValueObjectCycles(objectsByName.get(field.type.value)!);
      } else if (shape === 'List' && field.type.element && inferShape(field.type.element) === 'Object' && field.type.element.value) {
        checkValueObjectCycles(objectsByName.get(field.type.element.value)!);
      }
    }
    visiting.delete(obj.name);
    visited.add(obj.name);
  };

  for (const definition of schema.objects) {
    checkValueObjectCycles(definition);
    for (const relation of definition.relations ?? []) {
      if (!['ManyToOne', 'ManyToMany'].includes(relation.kind) || relation.mappedBy || relation.foreignKeys?.length !== 1 || relation.targetKeys?.length !== 1) {
        fail(definition.name, 'unsupported relation');
      }
      const targetDef = objectsByName.get(relation.target);
      if (!targetDef || !targetDef.collection) {
        fail(definition.name, `missing relation target ${relation.target}`);
      }
      const kt = resolveSchemaType(objectsByName, targetDef, relation.targetKeys[0]);
      const ftRaw = resolveSchemaType(objectsByName, definition, relation.foreignKeys[0]);
      if (!kt || !ftRaw) fail(definition.name, `missing relation key field on ${relation.property ?? relation.foreignKeys[0]}`);
      const ft = relation.kind === 'ManyToMany' ? (inferShape(ftRaw) === 'List' ? ftRaw.element : undefined) : ftRaw;
      if (!sameType(ft, kt)) {
        fail(definition.name, `foreign key type mismatch on ${relation.foreignKeys[0]}`);
      }
    }
  }

  const collections = new Map<string, Record<string, unknown>[]>();
  const instances: { definition: DeclarationObject; row: Record<string, unknown>; location: string }[] = [];

  const mapObject = (definition: DeclarationObject, raw: unknown, location: string): Record<string, unknown> => {
    if (!isObject(raw)) fail(location, 'expected row object');
    const knownFields = new Set(definition.fields.map(f => f.name));
    for (const key of Object.keys(raw)) {
      if (!knownFields.has(key)) fail(`${location}.${key}`, 'unknown field');
    }

    const mapped: Record<string, unknown> = {};
    for (const field of definition.fields) {
      const at = `${location}.${field.name}`;
      const type = field.type;
      const shape = inferShape(type);
      const hasOwn = Object.hasOwn(raw, field.name) && raw[field.name] !== undefined;
      let value: unknown;
      if (hasOwn) {
        value = raw[field.name];
      } else if (Object.hasOwn(field, 'default')) {
        value = structuredClone(field.default);
      } else {
        value = undefined;
      }

      if (value === undefined || value === null) {
        if (field.required || !type.nullable) fail(at, 'missing required/nonnullable value');
        if (value === null) mapped[field.name] = null;
        continue;
      }
      if (field.required && typeof value === 'string' && !value.trim()) {
        fail(at, 'required string is empty');
      }

      if (shape === 'List') {
        const element = type.element!;
        const elShape = inferShape(element);
        if (!Array.isArray(value)) fail(at, 'expected list');
        const listOut: unknown[] = [];
        for (let idx = 0; idx < value.length; idx++) {
          const entry = value[idx];
          const elAt = `${at}[${idx}]`;
          if (entry === undefined || entry === null) {
            if (!element.nullable) fail(elAt, 'null list element');
            listOut.push(null);
            continue;
          }
          if (elShape === 'Scalar') {
            validateScalar(elAt, entry, element);
            listOut.push(entry);
          } else {
            const subDef = objectsByName.get(element.value!)!;
            listOut.push(mapObject(subDef, entry, elAt));
          }
        }
        mapped[field.name] = listOut;
      } else if (shape === 'Object') {
        const subDef = objectsByName.get(type.value!)!;
        mapped[field.name] = mapObject(subDef, value, at);
      } else {
        validateScalar(at, value, type);
        mapped[field.name] = value;
      }
    }

    for (const field of definition.fields) {
      applyRules(mapped, mapped[field.name], field.rules, `${location}.${field.name}`);
    }
    for (const valDef of definition.validation ?? []) {
      applyValidation(mapped, valDef, location);
    }

    instances.push({ definition, row: mapped, location });
    return mapped;
  };

  for (const definition of entities) {
    const col = definition.collection!;
    const input = source[col];
    if (!Array.isArray(input)) fail(col, 'expected collection array');
    const rows: Record<string, unknown>[] = [];
    const keys = new Set<unknown>();
    for (const [i, rawRow] of input.entries()) {
      const location = `${col}[${i}]`;
      const mapped = mapObject(definition, rawRow, location);
      if (keys.has(mapped.id)) fail(location, 'duplicate id');
      keys.add(mapped.id);
      rows.push(mapped);
    }
    collections.set(definition.name, rows);
  }

  for (const { definition, row, location } of instances) {
    for (const relation of definition.relations ?? []) {
      const target = collections.get(relation.target)!;
      const targetKey = relation.targetKeys![0];
      const targetIds = new Set(target.map(r => r[targetKey]));
      const fkPath = relation.foreignKeys![0];
      const value = resolvePath(row, fkPath);
      const at = definition.collection ? `${definition.collection}.${String(row.id)}` : location;
      if (relation.kind === 'ManyToMany') {
        if (!Array.isArray(value)) fail(at, 'ManyToMany relation requires list');
        const seen = new Set<unknown>();
        for (const id of value) {
          if (!targetIds.has(id)) fail(at, `dangling relation ${fkPath}`);
          if (seen.has(id)) fail(at, `duplicate relation ${fkPath}`);
          seen.add(id);
        }
      } else {
        if (value === null || value === undefined) {
          if (relation.required) fail(at, `missing required relation ${fkPath}`);
          continue;
        }
        if (!targetIds.has(value)) fail(at, `dangling relation ${fkPath}`);
      }
    }
  }

  return Object.fromEntries(
    entities.map(definition => [
      definition.collection!,
      new Catalog(collections.get(definition.name)! as { id: string }[]),
    ]),
  ) as Catalogs<T>;
}
