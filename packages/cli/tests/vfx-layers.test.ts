import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  compileVfx,
  impactVfx,
  removeLayer,
  replaceLayer,
  shockwave,
  sparks,
  decal,
  vfx,
} from '../../../src/engine/vfx/index.js'
import { declarationSource } from '../../../src/engine/authoring.js'
import { unwrap } from '../src/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const base = impactVfx()
const metal = vfx(
  'Metal',
  base,
  removeLayer('dust'),
  removeLayer('flash'),
  replaceLayer(sparks('sparks', 6)),
  removeLayer('shockwave'),
  shockwave(),
)
const wire = JSON.stringify(metal)
const file = 'packages/cli/examples/spray.vfx.yaml'
test('list and complete only surviving layers in compiler slot order including remove and re-add', async (t) => {
  const { dir, flags } = await project(t)
  await writeFile(join(dir, 'metal.json'), wire)
  const args = ['-f', 'metal.json', ...flags]
  const active = cli(['get', 'vfx-layers', ...args]).value
  assert.deepEqual(active, [sparks('sparks', 6), decal(), shockwave()])
  assert.deepEqual(cli(['get', 'vfx-layers', '--stdin'], 0, JSON.stringify(vfx('Empty'))).value, [])
  const layer = z.fromJSONSchema(cli(['get', 'schema', 'vfx-layer']).value)
  for (const item of active) assert.ok(layer.safeParse(item).success)
  assert.equal(
    processRun(['complete', ...flags, '--', 'export', 'vfx-layer', '-f', 'metal.json', '']).stdout,
    'decal\nshockwave\nsparks\n',
  )
  const missing = cli(['export', 'vfx-layer', 'dust', ...args], 1)
  assert.equal(missing.error.code, 'vfx.layer.missing')
  assert.deepEqual(missing.error.path, ['resource', 'id'])
  assert.equal(await readFile(join(dir, 'metal.json'), 'utf8'), wire)
})
test('extract motion, paint and tracks from the effective definition and sample them on the existing track service', () => {
  const ref = sparks('sparks', 6)
  const command = ['export', 'vfx-layer', 'sparks', '--stdin']
  assert.deepEqual(cli(command, 0, wire).value, ref)
  for (const [emit, expected] of [
    ['layer', ref],
    ['motion', ref.motion],
    ['appearance', ref.appearance],
    ['opacity', ref.appearance.opacity],
    ['radius', ref.appearance.radius],
  ] as const)
    assert.deepEqual(cli([...command, '--emit', emit], 0, wire).value, expected)
  const curve = processRun([
    'export',
    'vfx-layer',
    'water',
    '-f',
    file,
    '--emit',
    'radius',
    '--read-only',
    '--pass-through',
  ])
  assert.equal(curve.status, 0, curve.stderr)
  const sample = cli(['query', 'track', '--stdin', '--at', '250ms'], 0, curve.stdout).value
  assert.deepEqual(sample, { kind: 'quantity', value: 0.08, unit: 'm' })
  const data = cli(['get', 'vfx-layers', '-f', file]).value
  assert.deepEqual(
    data.map((x: { id: string }) => x.id),
    ['ripple', 'water'],
  )
})
test('explain spans follow nested layers, override instructions and their previous definitions in JSON and YAML', () => {
  const plan = compileVfx(metal)
  for (const [format, text] of [
    ['json', wire],
    ['yaml', '\uFEFF# 💡 금속\r\n' + stringify(metal).replaceAll('\n', '\r\n')],
  ] as const) {
    const doc = declarationSource(text, format, '-')
    const info = cli(['explain', 'vfx', '--stdin', '--input-format', format], 0, text).value
    assert.equal(info.id, 'Metal')
    assert.deepEqual(info.order, plan.order)
    assert.deepEqual(
      info.steps,
      plan.steps.map(({ source, previous, ...step }) => ({
        ...step,
        source: unwrap(doc.span(source)),
        ...(previous && { previous: unwrap(doc.span(previous)) }),
      })),
    )
    assert.deepEqual(
      info.layers,
      plan.layers.map(({ source, ...layer }) => ({ ...layer, source: unwrap(doc.span(source)) })),
    )
    const latest = info.layers[0].source
    assert.deepEqual(latest.source, ['parts', 3, 'layer'])
    assert.deepEqual(info.steps[7].previous.source, ['parts', 0, 'parts', 0, 'parts', 0])
    if (format === 'json')
      assert.deepEqual(parse(text.slice(latest.start.offset, latest.end.offset)), sparks('sparks', 6))
  }
})
