import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCatalogs, type Declaration } from '../../packages/engine/src/game-data/declaration';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const gameDataBin = path.join(repoRoot, 'artifacts/game-data', process.platform === 'win32' ? 'everlight-data.exe' : 'everlight-data');

const hexSchema = (): Declaration => ({
  version: 1,
  objects: [
    {
      name: 'vec3',
      fields: [], // intentional test placeholder overwritten below
    },
  ],
});
void hexSchema;

const sampleSchema = (): Declaration => ({
  version: 1,
  objects: [
    {
      name: 'transform',
      fields: [
        {
          name: 'position',
          required: true,
          type: { shape: 'List', element: { scalar: 'float64' } },
          rules: [{ kind: 'MinCount', value: 3 }],
        },
        {
          name: 'rotation',
          default: [0, 0, 0],
          type: { shape: 'List', element: { scalar: 'float64' } },
          rules: [{ kind: 'MinCount', value: 3 }],
        },
      ],
    },
    {
      name: 'slotSpec',
      fields: [
        { name: 'id', required: true, type: { scalar: 'string' } },
        { name: 'maxSize', required: true, type: { scalar: 'int32' }, rules: [{ kind: 'Min', value: 1 }] },
        { name: 'transform', required: true, type: { value: 'transform' } },
      ],
    },
    {
      name: 'rewardGroup',
      collection: 'rewardGroups',
      key: ['id'],
      fields: [{ name: 'id', required: true, type: { scalar: 'string' } }],
    },
    {
      name: 'part',
      collection: 'parts',
      key: ['id'],
      fields: [
        { name: 'id', required: true, type: { scalar: 'string' } },
        { name: 'weight', default: 0, type: { scalar: 'float64' }, rules: [{ kind: 'Min', value: 0 }] },
        { name: 'active', default: false, type: { scalar: 'bool' } },
        { name: 'note', default: null, type: { scalar: 'string', nullable: true } },
        { name: 'slots', default: [], type: { shape: 'List', element: { value: 'slotSpec' } }, rules: [{ kind: 'UniqueBy', field: 'id' }] },
        { name: 'dropGroupId', type: { scalar: 'string', nullable: true } },
      ],
      relations: [
        {
          property: 'DropGroup',
          kind: 'ManyToOne',
          target: 'rewardGroup',
          foreignKeys: ['dropGroupId'],
          targetKeys: ['id'],
          required: false,
        },
      ],
      validation: [
        {
          kind: 'when',
          condition: { kind: 'equal', field: 'active', value: true },
          children: [
            {
              kind: 'field',
              field: 'weight',
              rules: [{ kind: 'GreaterThan', value: 0 }],
            },
          ],
        },
      ],
    },
  ],
});

test('nested value objects, numeric/object lists, defaults, and conditional validation work and stay frozen', () => {
  const source = {
    schemaVersion: 1,
    rewardGroups: [{ id: 'grp.alpha' }],
    parts: [
      {
        id: 'part.a',
        // weight defaults to 0, active defaults to false, note defaults to null, slots defaults to []
        dropGroupId: null,
      },
      {
        id: 'part.b',
        weight: 10,
        active: true,
        slots: [{ id: 's1', maxSize: 2, transform: { position: [1, 2, 3] } }],
        dropGroupId: 'grp.alpha',
      },
    ],
  };

  const catalogs = loadCatalogs(source, sampleSchema());
  const a = catalogs.parts.get('part.a');
  const b = catalogs.parts.get('part.b');
  assert.equal(a.weight, 0);
  assert.equal(a.active, false);
  assert.ok('note' in a);
  assert.equal(a.note, null);
  assert.deepEqual(a.slots, []);
  const transform = b.slots?.[0].transform;
  assert.ok(transform && 'rotation' in transform);
  assert.deepEqual(transform.rotation, [0, 0, 0]);
  assert.throws(() => {
    (transform.position as number[]).push(4);
  }, TypeError);

  // Conditional when validation fails when active=true and weight=0
  const invalidWhen = structuredClone(source);
  invalidWhen.parts[0].active = true;
  assert.throws(() => loadCatalogs(invalidWhen, sampleSchema()), /GreaterThan 0 failed/);

  // UniqueBy fails on duplicate nested slot id
  const dupSlot = structuredClone(source);
  (dupSlot.parts[1].slots as unknown[]).push({ id: 's1', maxSize: 1, transform: { position: [0, 0, 0] } });
  assert.throws(() => loadCatalogs(dupSlot, sampleSchema()), /UniqueBy id failed/);

  // Unknown field rejected
  const unknownField = structuredClone(source);
  (unknownField.parts[0] as Record<string, unknown>).extra = 123;
  assert.throws(() => loadCatalogs(unknownField, sampleSchema()), /unknown field/);

  // Optional ManyToOne fails when dangling non-null ref
  const badRef = structuredClone(source);
  badRef.parts[0].dropGroupId = 'missing';
  assert.throws(() => loadCatalogs(badRef, sampleSchema()), /dangling relation dropGroupId/);
});

test('unsupported declarations fail closed', () => {
  const circular: Declaration = {
    version: 1,
    objects: [
      { name: 'node', fields: [{ name: 'next', type: { value: 'node', nullable: true } }] },
      { name: 'entity', collection: 'entities', key: ['id'], fields: [{ name: 'id', required: true, type: { scalar: 'string' } }] },
    ],
  };
  assert.throws(() => loadCatalogs({ schemaVersion: 1, entities: [] }, circular), /circular value object/);

  const mapField = sampleSchema();
  (mapField.objects[3].fields as unknown[]).push({ name: 'bag', type: { shape: 'Map', element: { scalar: 'string' } } });
  assert.throws(() => loadCatalogs({ schemaVersion: 1, rewardGroups: [], parts: [] }, mapField), /unsupported web field shape/);

  const withAbstract: Declaration = {
    version: 1,
    objects: [
      { name: 'base', abstract: true, fields: [{ name: 'id', required: true, type: { scalar: 'string' } }] },
      { name: 'entity', collection: 'entities', key: ['id'], fields: [{ name: 'id', required: true, type: { scalar: 'string' } }] },
    ],
  };
  assert.throws(() => loadCatalogs({ schemaVersion: 1, entities: [] }, withAbstract), /unsupported object inheritance/);
});

test('Go CLI and game-data-web agree on valid and invalid fixture inputs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-parity-'));
  try {
    const schemaObj = sampleSchema();
    fs.writeFileSync(path.join(tmp, 'schema.json'), JSON.stringify(schemaObj, null, 2));
    fs.writeFileSync(
      path.join(tmp, 'game-data.yaml'),
      'schema:\n  declaration: json\n  file: ./schema.json\ninput:\n  include:\n    - ./data.json\n',
    );

    const validData = {
      schemaVersion: 1,
      rewardGroups: [{ id: 'grp.alpha' }],
      parts: [
        { id: 'p1', weight: 5, active: true, dropGroupId: 'grp.alpha', slots: [{ id: 's1', maxSize: 2, transform: { position: [1, 2, 3] } }] },
      ],
    };

    assert.equal(fs.existsSync(gameDataBin), true, 'game-data binary must exist');
    const runGo = (data: unknown): boolean => {
      fs.writeFileSync(path.join(tmp, 'data.json'), JSON.stringify(data, null, 2));
      try {
        execFileSync(gameDataBin, ['validate', '--config', path.join(tmp, 'game-data.yaml'), '--scope', 'data'], { stdio: 'pipe' });
        return true;
      } catch (err) {
        const status = (err as { status?: number }).status;
        assert.equal(status, 1, `Expected validation failure exit code 1, got ${status}`);
        return false;
      }
    };

    const runWeb = (data: Record<string, unknown>): boolean => {
      try {
        loadCatalogs(data, schemaObj);
        return true;
      } catch {
        return false;
      }
    };

    const invalidCases: Record<string, unknown>[] = [
      // Missing required transform.position
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1', slots: [{ id: 's1', maxSize: 1, transform: {} }] }] },
      // MinCount 3 violated
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1', slots: [{ id: 's1', maxSize: 1, transform: { position: [1, 2] } }] }] },
      // Dangling relation
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1', dropGroupId: 'missing' }] },
      // Conditional when rule violated
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1', active: true, weight: 0 }] },
      // Duplicate id
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1' }, { id: 'p1' }] },
      // Unknown field
      { schemaVersion: 1, rewardGroups: [], parts: [{ id: 'p1', bogus: 1 }] },
    ];

    assert.equal(runGo(validData), true);
    assert.equal(runWeb(validData), true);

    for (const bad of invalidCases) {
      assert.equal(runGo(bad), false, 'Go should reject invalid fixture');
      assert.equal(runWeb(bad), false, 'Web should reject invalid fixture');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
