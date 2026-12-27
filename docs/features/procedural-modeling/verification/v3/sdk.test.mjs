// Build core and @everlight/cli first. No TypeScript loader or example registry on this path.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  applyModelRequests,
  compileModelSource,
  evaluateModel,
  inspectModelArguments,
  materializeModel,
  modelSurfaceAddress,
  modelWorkshop,
  offsetSurface,
  openModelSource,
  proposeModelEdit,
  repickModelFace,
  resolveModelSurface,
  surfaceNetworkSchema,
  surfaceNetworkSolid,
  surfaceOffsetSchema,
  workshop,
  workshopV2,
  workshopV3,
  workshopV4,
} from 'everlight-engine/modeling'

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const joint = text('./design/joint.source.json')
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}
function rejected(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'model.' + code)
  return result.error
}

test('V0 SDK: installed libraries open their original documents and keep the new definitions explicit', () => {
  const corridor = text('../p2/frames.jsonl')
    .trim()
    .split('\n')
    .map(JSON.parse)
    .find((frame) => frame.source).source
  for (const [library, source, assets] of [
    [workshop, JSON.parse(text('../../armor.source.json'))],
    [workshopV2, corridor],
    [
      workshopV3,
      JSON.parse(text('../p34/plant.source.json')),
      JSON.parse(text('../p34/plant.assets.json')),
    ],
    [workshopV4, JSON.parse(joint)],
  ]) {
    assert.equal(modelWorkshop(source), library)
    const model = value(openModelSource(source, library, 0, assets))
    assert.equal(model.plan.contentId, library.contentId)
    assert.ok(model.parts.length)
  }
  assert.equal(workshopV4.contentId, 'everlight.modeling/4')
  assert.deepEqual(
    workshopV4
      .search('surface.')
      .map((entry) => entry.use)
      .sort(),
    ['surface.network@1', 'surface.offset@1'],
  )
  rejected(compileModelSource(JSON.parse(joint), workshopV3), 'library')
})

test('V0 SDK: direct composition and authored 12 mm offset preserve the same 64 and 256 triangles', () => {
  const source = JSON.parse(joint)
  const [network, offset] = source.program.compose
  const skin = surfaceNetworkSchema.parse(network.options)
  const flared = offsetSurface(skin, surfaceOffsetSchema.parse(offset.options))
  assert.equal(flared.points.a00[0], skin.points.a00[0] - 0.012)
  assert.deepEqual(flared.points.seam0, skin.points.seam0)
  const plan = value(compileModelSource(source, workshopV4))
  for (const preview of [true, false]) {
    const model = value(evaluateModel(plan, undefined, { preview }))
    const solid = model.parts[0].solid
    assert.deepEqual([solid.vertices.length, solid.faces.length], preview ? [45, 64] : [153, 256])
    const direct = surfaceNetworkSolid(flared, preview)
    assert.deepEqual(direct.vertices, solid.vertices)
    assert.deepEqual(direct.faces, solid.faces)
    assert.ok(solid.faces.every((f) => f.cornerNormals.length === 3 && f.chart.source === 'flared'))
  }
  network.options.points.b20[2] += 0.002
  const why = rejected(openModelSource(source, workshopV4), 'continuity')
  assert.deepEqual(why.path, ['program', 'compose', 0, 'options', 'seams', 0])
  assert.equal(why.context.failed, 'G1')
})

test('V0 SDK: chart location follows a new display while stale hits and replacement owners fail', () => {
  const plan = value(compileModelSource(JSON.parse(joint), workshopV4))
  const preview = value(evaluateModel(plan, undefined, { preview: true }))
  const mesh = value(materializeModel(preview.parts, 1))
  const ray = {
    origin: [-0.4, 0.57, 2],
    direction: [0, 0, -1],
    instance: mesh.instances[0].id,
    revision: 1,
  }
  const pick = value(repickModelFace(mesh, ray))
  const address = JSON.parse(JSON.stringify(value(modelSurfaceAddress(preview, pick))))
  assert.equal(address.part, 'panel')
  assert.equal(address.patch, 'left')
  const detail = value(evaluateModel(plan))
  const display = value(materializeModel(detail.parts, 2))
  rejected(repickModelFace(display, ray), 'staleDisplay')
  const resolved = value(resolveModelSurface(detail, address))
  assert.equal(resolved.faces.length, 1)
  assert.equal(resolved.faces[0].chart.patch, address.patch)
  assert.notDeepEqual(pick.face, resolved.faces[0].key)
  rejected(resolveModelSurface(detail, { ...address, part: 'other' }), 'selectionOwner')
})

test('V3 SDK: built CLI locates the real input, validates the same edit and leaves the original unchanged', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'everlight-joint-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = 'joint.source.json'
  writeFileSync(join(folder, file), joint)
  const cli = fileURLToPath(new URL('../../../../../artifacts/cli/dist/everlight.mjs', import.meta.url))
  const run = (...args) =>
    value(
      JSON.parse(
        execFileSync(process.execPath, [cli, ...args, '--project', folder, '-f', file, '--json'], {
          encoding: 'utf8',
        }),
      ),
    )
  const inspected = run('inspect', 'model', '--part', 'panel')
  assert.equal(inspected.contentId, workshopV4.contentId)
  const field = (a) => a.call === 'flared' && a.field === 'delta'
  const { source } = inspected.arguments.find(field)
  const model = value(openModelSource(JSON.parse(joint), workshopV4))
  const arg = inspectModelArguments(model, 'panel').find(field)
  assert.deepEqual(JSON.parse(joint.slice(source.start.offset, source.end.offset)), arg.before)
  const request = proposeModelEdit(model.plan, inspected.scope, arg, [0, 0, 0], inspected.revision)
  const dry = run(
    'edit',
    'model',
    '--call',
    'flared',
    '--field',
    'delta',
    '--value',
    '[0,0,0]',
    '--dry-run',
  )
  assert.equal(dry.dryRun, true)
  assert.notEqual(dry.nextRevision, dry.revision)
  assert.deepEqual(dry.requests, [request])
  assert.equal(readFileSync(join(folder, file), 'utf8'), joint)
  const changed = value(
    applyModelRequests(
      model,
      { scope: inspected.scope, fileRevision: inspected.revision },
      request,
      workshopV4,
    ),
  )
  assert.equal(Math.min(...changed.model.parts[0].solid.vertices.map((v) => v[0])), -1)
})
