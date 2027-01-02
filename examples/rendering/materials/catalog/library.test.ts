import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import {
  createMaterialGraph,
  materialExportLoss,
  packMaterialGraph,
  planMaterial,
  restoreMaterialGraph,
  type MaterialGraphFile,
} from '@everlight/rendering/material'
import { materialTool } from '../tool'
import { catalogEntries, catalogEntry, catalogHost, listCatalog, openCatalogEntry } from '../../../../libraries/materials/catalog/index'

test('revisioned pages cover each exact key once and reject a stale continuation', () => {
  const keys: string[] = []
  let page = listCatalog({ limit: 27 })
  for (;;) {
    keys.push(...page.items.map((v) => v.use))
    if (!page.after) break
    page = listCatalog({ after: page.after, revision: page.revision, limit: 27 })
  }
  assert.deepEqual(
    keys,
    catalogEntries.map((e) => e.use),
  )
  assert.equal(new Set(keys).size, 903)
  assert.equal(listCatalog({ query: '황동' }).items[0].id, 'brass')
  assert.throws(() => listCatalog({ revision: 'old' }))
  assert.throws(() => listCatalog({ after: 'unknown' }))
  assert.throws(() => catalogEntry('denim_fabric_02'))
  assert.equal(catalogEntry('denmin_fabric_02').id, 'denmin_fabric_02')
  assert.throws(() => catalogEntry('catalog.ph.black_oak_veneer@2'))
})
test('package pins follow reachable calls, reject stale hosts, cycles, missing calls and conflicting names', () => {
  const file = openCatalogEntry('black_oak_veneer')
  const bundle = packMaterialGraph(file, catalogHost)
  const detached = restoreMaterialGraph(JSON.parse(JSON.stringify(bundle)), catalogHost, bundle.digest)
  const extra = openCatalogEntry('brass').definitions.at(-1)!
  assert.equal(
    packMaterialGraph(
      { ...file, definitions: [...file.definitions, ...file.definitions, extra] },
      catalogHost,
    ).digest,
    bundle.digest,
  )
  assert.throws(() =>
    packMaterialGraph({ ...file, definitions: file.definitions.slice(1) }, catalogHost),
  )
  assert.throws(() =>
    packMaterialGraph(
      { ...file, definitions: [...file.definitions, { ...extra, use: file.definitions[0].use }] },
      catalogHost,
    ),
  )
  assert.throws(() =>
    restoreMaterialGraph(
      bundle,
      { ...catalogHost, environment: { ...catalogHost.environment, 'room@1': '2' } },
      bundle.digest,
    ),
  )
  assert.throws(() =>
    restoreMaterialGraph(
      { ...bundle, graph: { ...file, catalog: { ...file.catalog!, extentM: [33, 33] } } },
      catalogHost,
      bundle.digest,
    ),
  )
  const root = file.definitions.at(-1)!
  const cycle = { ...root, body: { version: 1, compose: [{ use: root.use, options: { as: 'loop' } }] } }
  assert.throws(() => packMaterialGraph({ ...file, definitions: [cycle] }, catalogHost))
  const before = detached.read()
  assert.ok(detached.apply({ op: 'set', as: 'material', input: 'seed', value: 32 }).ok)
  assert.ok(!detached.apply({ op: 'inline', as: 'material' }, before.digest).ok)
  assert.deepEqual(openCatalogEntry('black_oak_veneer'), file)
  assert.ok(detached.apply({ op: 'set', as: 'material', input: 'seed', value: -1 }).ok)
  assert.equal(detached.read().valid, false)
  assert.notEqual(detached.read().lastGoodDigest, detached.read().digest)
  assert.throws(() => packMaterialGraph(detached.save(), catalogHost))
  assert.ok(detached.undo().ok)
  assert.equal(detached.save().catalog?.use, file.catalog!.use)
})
test('physical approval, typed optical file, edited definition and exact static loss approval', async () => {
  const file = openCatalogEntry('brass')
  const snapshot = (source: MaterialGraphFile) => createMaterialGraph({ ...catalogHost, source }).read()
  const verified = openCatalogEntry('byzantine_stone_wall')
  assert.deepEqual(snapshot(verified).catalog?.extentM, [2, 2])
  assert.ok(packMaterialGraph(verified, catalogHost))
  const draft = { ...verified, catalog: { ...verified.catalog!, extentM: null } }
  assert.equal(snapshot(draft).catalog?.extentM, null)
  assert.ok(!createMaterialGraph({ ...catalogHost, source: draft }).profile().ok)
  const { catalog: _dropped, ...stripped } = draft
  assert.throws(() => packMaterialGraph(stripped, catalogHost))
  assert.throws(() =>
    packMaterialGraph({ ...draft, catalog: { ...draft.catalog!, extentM: [1, 1] } }, catalogHost),
  )
  const replacement = createMaterialGraph({ ...catalogHost, source: openCatalogEntry('pane') })
  assert.ok(replacement.apply({ op: 'replace', use: 'surface@1', as: 'material' }).ok)
  assert.throws(() => packMaterialGraph(replacement.save(), catalogHost))
  assert.throws(() => packMaterialGraph(draft, catalogHost))
  assert.throws(() => snapshot({ ...file, catalog: { ...file.catalog!, extentM: [-1, 1] } }))
  const evaluate = (source: MaterialGraphFile, extentM?: readonly [number, number]) =>
    materialTool({ action: 'bake', source, finish: source.finish, call: [], resolution: 8, extentM })
  assert.equal((await evaluate(draft, [2, 2])).ok, false)
  assert.equal((await evaluate(file, [1.15, 1.15])).ok, false)
  const digest = snapshot(file).digest
  const loss = materialExportLoss(digest, 'png', 8, {}, file.catalog!.response!, 'brass.png')
  const output = {
    source: file,
    finish: file.finish,
    action: 'export',
    format: 'png',
    output: 'brass.png',
    resolution: 8,
    call: [],
    acceptLoss: loss.approval,
  } as const
  assert.notEqual(
    materialExportLoss(digest, 'png', 8, {}, file.catalog!.response!, 'brass.png', 16).approval,
    loss.approval,
  )
  assert.equal((await materialTool({ ...output, acceptLoss: undefined })).ok, false)
  assert.equal((await materialTool({ ...output, output: 'other.png' })).ok, false)
  const result = await materialTool(output)
  assert.ok(result.ok && result.value.bytes?.length)
  const model = { ...output, format: 'glb', output: 'brass.glb' } as const
  assert.equal((await materialTool(model)).ok, false)
  const exported = await materialTool({
    ...model,
    acceptLoss: materialExportLoss(digest, 'glb', 8, {}, file.catalog!.response!, 'brass.glb').approval,
  })
  assert.ok(exported.ok && exported.value.bytes)
  assert.equal(new TextDecoder().decode(exported.value.bytes.slice(0, 4)), 'glTF')
  const changed = { ...file, catalog: { ...file.catalog!, extentM: [0.13, 0.12] as const } }
  assert.equal((await materialTool({ ...output, source: changed })).ok, false)
  assert.equal(
    (await materialTool({ ...output, format: 'json', source: changed, expectedDigest: digest })).ok,
    false,
  )
})
test('full precision is an explicit execution constraint, with its own cache key and memory budget', () => {
  const state = createMaterialGraph({
    ...catalogHost,
    source: openCatalogEntry('rocky_terrain_02'),
  }).read()
  const request = {
    mode: 'baked',
    capabilities: createRecordingDevice().capabilities,
    width: 32,
    height: 32,
    extentM: state.catalog!.extentM!,
    visiblePixels: 1024,
    frames: 2,
    budgetBytes: 65536,
  } as const
  const plan = (precision: 'half' | 'full', budgetBytes: number) =>
    planMaterial(state.finish, state.plan!.surface, { ...request, budgetBytes, precision })
  assert.notEqual(plan('half', 32768).key, plan('full', 65536).key)
  assert.throws(() => plan('full', 65535))
})
