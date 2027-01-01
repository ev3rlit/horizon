// A bounded authoring host for existing Everlight IR. No recommendations, texture lookup or search.
import { z } from 'zod'
import {
  materialPalette,
  materialPrimitives,
  materialRef,
  packMaterialGraph,
  restoreMaterialGraph,
} from '@everlight/rendering/material'

const vocabulary = [
  'axis',
  'blend',
  'brickPattern',
  'cells',
  'checker',
  'combine',
  'distance',
  'fractal',
  'gabor',
  'noise',
  'number',
  'pigment',
  'point',
  'power',
  'remap',
  'repeat',
  'shape',
  'smooth',
  'stripes',
  'tilePattern',
  'transform',
  'warp',
].map((x) => x + '@1')
const host = {
  functions: Object.fromEntries(
    [...vocabulary, 'surface@1'].map((use) => [use, materialPrimitives[use]]),
  ),
  environment: { 'room@1': '1', 'finish@1': '1' },
}
const kind = (port) => port.kind + '/' + port.unit
const types = (ports) => Object.fromEntries(Object.entries(ports).map(([key, p]) => [key, kind(p)]))
export function discover(use) {
  if (!use) return Object.fromEntries(vocabulary.map((key) => [key, materialPalette[key].label]))
  if (!vocabulary.includes(use)) throw Error('Unsupported function')
  const entry = materialPalette[use],
    fn = materialPrimitives[use]
  const defaults = { ...entry.defaults }
  delete defaults.seed
  return {
    use,
    description: entry.description,
    exampleOptions: defaults,
    inputs: types(entry.inputs),
    outputs: types(fn.outputs),
    required: Object.entries(fn.schema.shape)
      .filter(([k, v]) => !['as', 'seed'].includes(k) && !v.safeParse(undefined).success)
      .map(([k]) => k),
    enums: Object.fromEntries(
      Object.entries(fn.schema.shape)
        .filter(([, v]) => v.options?.every((x) => typeof x === 'string'))
        .map(([k, v]) => [k, v.options]),
    ),
  }
}
const node = z.strictObject({ use: z.enum(vocabulary), options: z.record(z.string(), z.json()) })
const ratio = z.number().min(0).max(1)
export const skeleton = z.strictObject({
  compose: z.array(node).min(1).max(16),
  relief: materialRef,
})
export const finish = z.strictObject({
  compose: z.array(node).max(8),
  color: z.union([z.tuple([ratio, ratio, ratio]), materialRef]),
  roughness: z.union([ratio, materialRef]),
  depthM: z.number().positive().max(1),
})
const base = { color: [0.18, 0.18, 0.18], roughness: 0.5, metallic: 0, depthM: 0.01 }

function calls(nodes, seed) {
  return nodes.map(({ use, options }) => {
    const fn = host.functions[use]
    if ('seed' in options) throw Error('seed is supplied by the evaluator')
    if (options.as === 'base') throw Error('base is reserved for the surface output')
    const seeded = fn.schema.shape.seed ? { ...options, seed } : options
    fn.schema.parse(seeded)
    return { use, options: seeded }
  })
}

// Reachability is checked separately from the engine's port, type and physical-unit checks.
// This prevents an unused decorative node from being counted as a chosen structural operation.
function connected(nodes, roots) {
  const refs = new Set()
  function visit(value) {
    if (value && typeof value === 'object') {
      if (Object.hasOwn(value, 'ref')) refs.add(value.ref)
      else Object.values(value).forEach(visit)
    }
  }
  visit(roots)
  for (const node of [...nodes].reverse()) {
    if (!refs.delete(node.options.as)) throw Error('Unconnected node: ' + node.options.as)
    visit(node.options)
  }
  if (refs.size) throw Error('Unbound node: ' + [...refs].join(','))
}
export function assemble(shape, appearance, seed) {
  const { compose, relief } = skeleton.parse(shape)
  const body = calls(compose, seed)
  connected(body, relief)
  const { compose: extra, ...coat } = appearance ? finish.parse(appearance) : { compose: [] }
  const output = { as: 'base', ...base, ...coat, relief }
  const all = [...body, ...calls(extra, seed)]
  connected(all, output)
  all.push({ use: 'surface@1', options: output })
  const graph = {
    kind: 'material.graph',
    version: 1,
    finish: 'neutral',
    definitions: [],
    source: {
      kind: 'rendering.source',
      version: 1,
      id: 'neutral',
      bindings: [],
      program: {
        version: 1,
        compose: [
          { use: 'room@1', options: {} },
          {
            use: 'finish@1',
            options: {
              id: 'neutral',
              body: { version: 1, compose: all },
              out: { ref: 'base', port: 'value' },
            },
          },
        ],
      },
    },
  }
  const bundle = packMaterialGraph(graph, host)
  const restored = restoreMaterialGraph(bundle, host, bundle.digest).read()
  if (
    !restored.valid ||
    !restored.plan ||
    restored.plan.steps.some((n) => n.reads.length || n.op === 'imageMask')
  )
    throw Error('Expected a closed material graph')
  return bundle
}
