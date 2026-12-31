// From repo root: node --import tsx docs/features/rendering/offline-path-tracing/evidence/01/discovery.mjs
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import * as materials from '@everlight/rendering/material'
import { render } from '@everlight/rendering'
import * as host from '@everlight/rendering/host'
import * as production from '@everlight/cinematic-production'
import * as features from '@everlight/rendering/features'

const moduleId = '@everlight/rendering/material'
function lookup(...args) {
  const argv = ['--import', 'tsx', 'packages/cli/src/main.ts', ...args, '--json']
  const output = spawnSync(process.execPath, argv, {
    encoding: 'utf8',
    maxBuffer: 8 << 20,
    timeout: 30000,
  })
  if (!output.stdout || output.error) throw output.error ?? new Error(output.stderr)
  const { ok, value, error } = JSON.parse(output.stdout.replaceAll(process.cwd() + '/', ''))
  return { args, status: output.status, ok, value, error }
}
function types(source, names) {
  return Object.fromEntries(names.map((key) => [key, typeof source[key]]))
}
const added = ['materialSource', 'createMaterialGraph', 'createGraphEvaluator']
const guide = lookup('find', 'guide', 'path tracing', '--limit', '3')
const example = lookup('find', 'example', '--api', moduleId + '#defineMaterial', '--limit', '2')
const detail = lookup('describe', 'api', moduleId + '#defineMaterial')
const recent = lookup('describe', 'api', added.join(','), '--module', moduleId)
const fields = lookup(
  'find',
  'example',
  '--api',
  '@everlight/rendering/features#declareField',
  '--limit',
  '2',
)
const live = {
  render: types(render, ['define', 'compose', 'extend', 'override', 'remove', 'serialize', 'parse']),
  material: types(materials, [
    'defineMaterial',
    ...added,
    'materialRecipe',
    'sampleMaterial',
    'materialMeshAttributes',
    'projectMaterialChannel',
    'displaceMaterialMesh',
  ]),
  surface: types(materials.surface, ['layers', 'with', 'settle', 'displace']),
  host: types(host, ['createRenderer', 'cullInstances', 'cameraPlanes']),
  features: types(features, ['declareField', 'evaluateField', 'fields']),
  production: types(production, ['render', 'shutter', 'outputInputs']),
}
const file = 'dist/core/api.json'
const contents = existsSync(file) ? readFileSync(file, 'utf8') : null
const indexedIds =
  contents &&
  Object.fromEntries(
    Object.keys(live.material).map((name) => [name, contents.includes(moduleId + '#' + name)]),
  )
console.log(JSON.stringify({ guide, example, detail, recent, fields, live, indexedIds }, null, 2))
