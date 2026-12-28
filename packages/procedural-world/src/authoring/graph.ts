import { executionOrder } from 'everlight-engine/composition'
import {
  budget,
  deepFreeze,
  operations,
  parse,
  reject,
  versions,
  type Limits,
  type Node,
  type Recipe,
  compare,
} from './schema.js'
import type { SourcePath } from 'everlight-engine/result'

function unique(keys: string[], path: SourcePath) {
  const seen = new Set()
  for (const [i, key] of keys.entries()) {
    if (seen.has(key)) reject('duplicate', [...path, i], { key })
    seen.add(key)
  }
}
function parameters(node: Node, index: number, policy: Limits) {
  const path = ['nodes', index, 'args']
  const a = node.args
  const check = (condition: boolean, field: string, code = 'schema') => {
    if (!condition) reject(code, [...path, field], { node: node.id }, 'compile')
  }
  const ascending = (values: number[]) => values.every((v, i) => i === 0 || v > values[i - 1])
  switch (node.op) {
    case 'relief@1':
      check(ascending(a.layersM), 'layersM')
      break
    case 'erode@1':
      budget(policy, 'passes', a.cells.length, path)
      check(ascending(a.cells) && a.cells.length === a.steps.length, 'cells')
      for (const n of a.cells) budget(policy, 'terrainSamples', n + 1, path)
      for (const n of a.steps) budget(policy, 'iterations', n, path)
      break
    case 'align@1': {
      budget(policy, 'anchors', a.anchors.length, path)
      const keys = a.anchors.map((p: { id: string }) => p.id)
      unique(keys, [...path, 'anchors'])
      check(keys.includes(a.culvertAt), 'culvertAt', 'reference')
      check(keys.includes(a.reserve.from), 'reserve', 'reference')
      check(keys.includes(a.access.at), 'access', 'reference')
      break
    }
    case 'parcel@1':
      for (const i of [0, 1]) check(a.maxXZ[i] - a.minXZ[i] > 2 * a.setbackM, 'maxXZ', 'parcel')
      break
    case 'build@1':
      budget(policy, 'buildings', a.buildings.length, path)
      unique(
        a.buildings.map((b: { id: string }) => b.id),
        [...path, 'buildings'],
      )
      unique(
        a.overrides.map((o: { key: string[] }) => JSON.stringify(o.key)),
        [...path, 'overrides'],
      )
      for (const b of a.buildings) budget(policy, 'modules', Math.floor(b.sizeXZ[1] / b.bayM), path)
      break
    case 'distribute@1':
      unique(a.families, [...path, 'families'])
      break
    case 'tiles@1':
      budget(policy, 'detailSamples', a.cells + 1, path)
      check(
        Number.isInteger(Math.log2(a.baseStepM / a.detailStepM)) &&
          a.baseStepM >= a.detailStepM &&
          Number.isInteger(a.sizeM / a.baseStepM),
        'detailStepM',
      )
      check((a.cells / 2 - a.edgeCells) * a.detailStepM > a.protectedM, 'protectedM')
      break
  }
}
export function link(recipe: Recipe, policy: Limits) {
  const nodes = recipe.nodes
  budget(policy, 'nodes', nodes.length, ['nodes'])
  unique(
    nodes.map((n) => n.id),
    ['nodes'],
  )
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const graph = new Map<string, string[]>()
  const assets = new Set<string>()
  const contracts = new Map<string, string>()
  let edges = 0
  for (const [i, n] of nodes.entries()) {
    const path = ['nodes', i]
    if (!Object.hasOwn(operations, n.op)) reject('operation', [...path, 'op'], { op: n.op }, 'compile')
    const d = operations[n.op]
    contracts.set(n.op, versions[n.op])
    n.args = parse(d.args, n.args, [...path, 'args']) as Node['args']
    parameters(n, i, policy)
    const keys = Object.keys(n.read)
    budget(policy, 'edges', (edges += keys.length), path, 'compile')
    for (const slot of new Set([...keys, ...Object.keys(d.read)])) {
      const target = n.read[slot]
      if (!Object.hasOwn(d.read, slot) || !Object.hasOwn(n.read, slot) || !byId.has(target))
        reject('reference', [...path, 'read', slot], { node: n.id, actual: target ?? null }, 'compile')
    }
    graph.set(n.id, Object.values(n.read))
    if (n.op === 'rig@1') {
      if (!Object.hasOwn(recipe.assets, n.args.asset))
        reject('reference', [...path, 'args', 'asset'], {}, 'compile')
      assets.add(n.args.asset)
    }
  }
  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (e) {
    const cycle = (e as { cycle?: string[] }).cycle ?? []
    reject('cycle', ['nodes'], { cycle }, 'compile')
  }
  const depths = new Map<string, number>()
  for (const key of order) {
    const n = byId.get(key)!
    const path = ['nodes', nodes.indexOf(n)]
    const d = operations[n.op]
    for (const [slot, id] of Object.entries(n.read)) {
      const actual = operations[byId.get(id)!.op].out
      if (d.read[slot] !== actual)
        reject('type', [...path, 'read', slot], { actual, expected: d.read[slot] }, 'compile')
    }
    const depth = 1 + Math.max(0, ...graph.get(key)!.map((p) => depths.get(p)!))
    budget(policy, 'depth', depth, path, 'compile')
    depths.set(key, depth)
  }
  const emit = byId.get(recipe.emit)
  if (!emit) reject('reference', ['emit'], {}, 'compile')
  if (operations[emit.op].out !== 'Drive') reject('type', ['emit'], { expected: 'Drive' }, 'compile')
  const used = new Set([recipe.emit])
  for (const id of used) for (const dep of graph.get(id)!) used.add(dep)
  for (const [i, n] of nodes.entries())
    if (!used.has(n.id)) reject('reference', ['nodes', i], { unused: n.id }, 'compile')
  for (const id of Object.keys(recipe.assets))
    if (!assets.has(id)) reject('reference', ['assets', id], { unused: id }, 'compile')
  const get = (op: string) => nodes.find((n) => n.op === op)!.args
  const tiles = get('tiles@1'),
    terrain = get('relief@1')
  // The first profile has a single ground stack. A second producer read only by
  // one downstream node cannot be silently replaced with the first producer by op.
  const producers = new Set<string>()
  for (const [i, node] of nodes.entries()) {
    if (producers.has(node.op))
      reject('reference', ['nodes', i, 'op'], { reason: 'ambiguous producer', op: node.op }, 'compile')
    producers.add(node.op)
  }
  const location = (op: string, key: string) => [
    'nodes',
    nodes.findIndex((n) => n.op === op),
    'args',
    key,
  ]
  // Grade, window and streaming all use this profile. Reject unsupported scales
  // before accepting an input that would schedule a different footprint.
  if (tiles.baseStepM !== 4 || tiles.sizeM !== 128 || tiles.detailStepM !== 0.125)
    reject('schema', location('tiles@1', 'baseStepM'), { reason: 'world@1 grid' }, 'compile')
  budget(
    policy,
    'baseSamples',
    terrain.spanM / tiles.baseStepM + 1,
    location('relief@1', 'spanM'),
    'compile',
  )
  if (terrain.spanM < 2 * tiles.sizeM || !Number.isInteger(terrain.spanM / tiles.sizeM))
    reject('schema', location('relief@1', 'spanM'), { reason: 'tile alignment' }, 'compile')
  const road = get('align@1'),
    yard = get('parcel@1'),
    grade = get('grade@1')
  const inside = (x: number, z: number) =>
    [x, z].every((p, i) => Math.abs(p - terrain.centerXZ[i]) <= terrain.spanM / 2)
  if (
    terrain.centerXZ.some(
      (p: number) => !Number.isSafeInteger(Math.trunc((Math.abs(p) + terrain.spanM) * 10000)),
    )
  )
    reject('space', location('relief@1', 'centerXZ'), { reason: 'coordinate precision' }, 'compile')
  for (const [i, a] of road.anchors.entries()) {
    if (!inside(a.xyz[0], a.xyz[2]) || Math.abs(a.offsetM ?? 0) > terrain.spanM)
      reject('space', [...location('align@1', 'anchors'), i], { reason: 'outside basin' }, 'compile')
  }
  if (
    !inside(road.access.to[0], road.access.to[2]) ||
    !inside(yard.minXZ[0], yard.minXZ[1]) ||
    !inside(yard.maxXZ[0], yard.maxXZ[1])
  )
    reject('space', location('parcel@1', 'minXZ'), { reason: 'outside basin' }, 'compile')
  const reach = Math.max(road.laneM, road.access.widthM / 2) + road.shoulderM + grade.tieLimitM
  if (reach > tiles.sizeM)
    reject(
      'budget',
      location('grade@1', 'tieLimitM'),
      { reason: 'footprint exceeds tile margin' },
      'compile',
    )
  const radius = (tiles.cells / 2 - tiles.edgeCells) * tiles.detailStepM
  if (tiles.cells % 2 !== 0 || tiles.protectedM + (Math.SQRT2 * tiles.detailStepM) / 2 > radius)
    reject('schema', location('tiles@1', 'protectedM'), { reason: 'unaligned detail window' }, 'compile')
  const span = terrain.spanM / get('erode@1').cells.at(-1)
  const outlet = terrain.outletXZ.map((v: number, i: number) => v - terrain.centerXZ[i])
  if (
    !outlet.every(
      (v: number) =>
        Math.abs(v) <= terrain.spanM / 2 && Number.isInteger((v + terrain.spanM / 2) / span),
    ) ||
    !outlet.some((v: number) => Math.abs(v) === terrain.spanM / 2)
  )
    reject(
      'drainage',
      location('relief@1', 'outletXZ'),
      { reason: 'expected outer grid sample' },
      'compile',
    )
  if (emit.args.spawn.sM > policy.sections || Math.abs(emit.args.spawn.tM) > road.laneM + road.shoulderM)
    reject('contact', location('drive@1', 'spawn'), { reason: 'outside road profile' }, 'compile')
  const edge = emit.args.spawn.edge
  const anchors = get('align@1').anchors as { id: string }[]
  if (!anchors.some((a, i) => a.id === edge[0] && anchors[i + 1]?.id === edge[1]))
    reject('reference', ['nodes', nodes.indexOf(emit), 'args', 'spawn', 'edge'], {}, 'compile')
  return deepFreeze({
    order,
    operations: Object.fromEntries([...contracts].sort(([a], [b]) => compare(a, b))),
  })
}
