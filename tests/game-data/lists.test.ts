import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs, type Declaration } from '../../packages/engine/src/game-data/declaration';
const declaration = (): Declaration => ({ version: 1, objects: [
  { name: 'character', collection: 'characters', key: ['id'], fields: [
    { name: 'id', required: true, type: { scalar: 'string' } },
    { name: 'abilityIds', required: true, type: { shape: 'List', element: { scalar: 'string' } } },
  ], relations: [{ kind: 'ManyToMany', target: 'ability', foreignKeys: ['abilityIds'], targetKeys: ['id'] }] },
  { name: 'ability', collection: 'abilities', key: ['id'], fields: [{ name: 'id', required: true, type: { scalar: 'string' } }] },
] });
const records = () => ({ schemaVersion: 1, characters: [{ id: 'hero', abilityIds: ['strike', 'heal'] }], abilities: [{ id: 'strike' }, { id: 'heal' }] });
test('string lists validate element shape, resolve references, and retain catalog immutability', () => {
  for (const scalar of ['string', 'System.String']) {
    const schema = declaration(); schema.objects[0].fields[1].type.element!.scalar = scalar;
    const source = records(), catalogs = loadCatalogs(source, schema);
    assert.deepEqual(catalogs.characters.get('hero').abilityIds, ['strike', 'heal']);
    source.characters[0].abilityIds.push('source edit');
    assert.deepEqual(catalogs.characters.get('hero').abilityIds, ['strike', 'heal']);
    assert.throws(() => catalogs.characters.get('hero').abilityIds.push('runtime edit'));
  }
  for (const entries of [['missing'], [7], null, 'strike']) {
    const source = records() as unknown as Record<string, unknown>;
    (source.characters as { abilityIds: unknown }[])[0].abilityIds = entries;
    assert.throws(() => loadCatalogs(source, declaration()));
  }
  for (const element of [{ shape: 'List', element: { scalar: 'string' } }, {}]) {
    const schema = declaration(); schema.objects[0].fields[1].type.element = element;
    assert.throws(() => loadCatalogs(records(), schema), /unsupported web list element/);
  }
  const mismatchSchema = declaration();
  mismatchSchema.objects[0].fields[1].type.element = { scalar: 'int32' };
  assert.throws(() => loadCatalogs(records(), mismatchSchema), /foreign key type mismatch/);
});
