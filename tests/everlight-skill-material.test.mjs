import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import * as m from '@everlight/rendering/material'
import * as a from 'everlight-engine/observation/analysis'
import { lookup, readNotes } from '../skills/everlight/scripts/references.mjs'
import { sample, replay, observe, profile } from '../skills/everlight/scripts/material.mjs'

const root = resolve(import.meta.dirname, '..')
const script = 'skills/everlight/scripts/material.mjs'
function run(args, input) {
  const child = spawnSync(process.execPath, ['--import', 'tsx', ...args], {
    cwd: root,
    encoding: 'utf8',
    input,
    timeout: 30000,
  })
  assert.equal(child.status, 0, child.stderr || child.error?.message)
  return child.stdout
}

test('texture authoring, spatial observation and playback are discoverable from the single Everlight skill', () => {
  const notes = readNotes()
  const entry = readFileSync(resolve(root, 'skills/everlight/SKILL.md'), 'utf8')
  for (const [id, terms] of [
    ['guides/procedural-material', ['procedural material', '텍스처 IR', '텍스쳐 IR', 'Megascans']],
    ['guides/spatial-analysis', ['Spatial Analysis', '다중 스케일 잔차']],
    ['guides/composable-learning', ['Composable Learning', '휴리스틱']],
    ['patterns/material-composition', ['material composition', '조건부 PBR']],
    ['patterns/material-gpu-compute', ['materialPairBake', '셰이더 재컴파일']],
    ['verification/material-reconstruction', ['원본 없는 재생', 'materialPerception']],
  ]) {
    assert.ok(entry.includes('references/' + id + '.md'), id)
    for (const term of terms) assert.equal(lookup(notes, 'find', term)[0]?.id, id, term)
  }
})

test('the material bundle survives JSON and a new process and rejects a changed pin or dependency', async () => {
  const json = run([script, 'bundle'])
  const doc = JSON.parse(json)
  const features = JSON.parse(run([script, 'replay', doc.bundle.digest], json))
  assert.deepEqual(features, (await observe(replay(doc, doc.bundle.digest))).features)
  assert.equal(features.response.state, 'ok')
  assert.ok(Math.abs(features.response.value - 1) < 1e-10)
  assert.throws(() => replay(doc, 'other-revision'), /Bundle revision changed/)
  doc.bundle.host[0].revision = 'stale'
  assert.throws(() => replay(doc, doc.bundle.digest), /Dependency/)
})

test('even a valid material with a baked-in image mask fails the procedural-only check', () => {
  const doc = sample()
  const host = {
    functions: m.materialPrimitives,
    palette: m.materialPalette,
    environment: { 'room@1': '1', 'finish@1': '1' },
  }
  const graph = m.createMaterialGraph({ ...host, source: doc.bundle.graph })
  const edit = graph.apply([
    {
      op: 'add',
      as: 'pixels',
      use: 'imageMask@1',
      options: { width: 2, height: 2, values: [0, 1, 1, 0] },
    },
    { op: 'connect', as: 'film', input: 'roughness', from: { ref: 'pixels' } },
  ])
  assert.ok(edit.ok && edit.value.valid, JSON.stringify(edit.ok ? edit.value.issues : edit.error))
  const bundle = m.packMaterialGraph(graph.save(), host)
  assert.throws(() => replay({ ...doc, bundle }, bundle.digest), /self-contained/)
})

test('reversing just the PBR response preserves all three height scales and inverts conditional correlation', () => {
  const { rows, bands, region } = JSON.parse(run([script, 'compare']))
  assert.equal(rows[0].feature, 'response')
  assert.ok(Math.abs(rows[0].delta + 2) < 1e-10)
  assert.equal(rows.find((r) => r.feature === 'level').distance, 0)
  assert.deepEqual(
    bands.map((b) => b.id),
    ['micro', 'meso', 'macro'],
  )
  assert.ok(bands.every((b) => b.state === 'ok' && b.delta === 0))
  assert.equal(region.eligible, 1024)
  assert.ok(region.selected > 0 && region.selected < region.eligible)
  assert.ok(Math.abs(region.response.value + 1) < 1e-10)
})

test('the spatial profile selects exactly one supported GPU pair without rendering', () => {
  const { bundle, render } = sample()
  const graph = m.createMaterialGraph({
    source: bundle.graph,
    functions: m.materialPrimitives,
    palette: m.materialPalette,
  })
  const surface = graph.read().plan.surface
  const grid = { ...render, seed: { input: 'probe.seed', base: 7 } }
  const pair = m.materialPairBake('probe', surface, grid, a.request(profile, ['response']))
  assert.deepEqual(pair.names, ['height', 'roughness'])
  assert.equal(pair.stages, 2)
  assert.equal(pair.seedBinding.input, grid.seed.input)
  assert.throws(() => m.materialPairBake('probe', surface, grid, a.request(profile)), /one co-located/)
})

test('the documented material, composition, field and iteration examples execute verbatim', () => {
  const notes = readNotes()
  for (const [body, count] of [
    [readFileSync(resolve(root, 'docs/guides/rendering/material.ko.md'), 'utf8'), 1],
    [notes.get('guides/procedural-material').text, 1],
    [notes.get('patterns/material-composition').text, 1],
    [notes.get('guides/spatial-analysis').text, 2],
    [notes.get('guides/composable-learning').text, 1],
  ]) {
    const snippets = [
      ...body.matchAll(/^node --import tsx --input-type=module <<'JS'\n([\s\S]*?)^JS$/gm),
    ]
    assert.equal(snippets.length, count)
    for (const [, input] of snippets) assert.ok(run(['--input-type=module'], input).trim())
  }
})
