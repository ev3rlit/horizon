// 02 design witnesses. Run on main@5123b631 without opening a device.
// These exercise existing building blocks, not an implementation of Procedural World.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readModelProjectSync } from '../../../../packages/engine/src/authoring.js'
import { frequency } from '../../../../packages/engine/src/composition/index.js'
import { compileExecution, type Bindings } from '../../../../packages/engine/src/execution/index.js'
import {
  axis,
  compileField,
  lattice,
  scalarField,
  space,
} from '../../../../packages/engine/src/field/index.js'
import { geometry } from '../../../../packages/engine/src/geometry/index.js'
import {
  compileModelProject,
  projectElement,
  resolveModelSites,
} from '../../../../packages/engine/src/modeling/index.js'
import { EngineFault, ok, type Result } from '../../../../packages/engine/src/result.js'
import {
  createRaster,
  groundDocument,
  groundOf,
  moveGroundWindow,
  planGround,
  type GroundWindow,
} from '../../../../packages/rendering/src/features/index.js'
// Internal assertion used by the host. The proposed example must go through the public host.
import {
  checkDetailRaster,
  terrainSettings,
} from '../../../../packages/rendering/src/features/terrain/window.js'

function read<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function error(r: Result<unknown>) {
  if (r.ok) assert.fail('Expected rejection')
  return r.error.code
}

function clocks() {
  const scope = { id: 'road', generation: 1 }
  const plan = read(
    compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'travel',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: [
            {
              kind: 'unit',
              id: 'advance',
              clock: 'sim',
              work: 'drive',
              when: frequency(120),
              reads: {},
            },
          ],
        },
      },
      {
        contracts: {},
        work: { drive: { inputs: {}, outputs: {}, writes: ['pose'], effects: [], executor: 'cpu' } },
      },
    ),
  )
  const ready = { status: 'ready', outputs: [] } as const
  const log: number[] = []
  let drops = 0
  const bindings: Bindings = {
    scope,
    sources: {},
    initial: {},
    authorize: () => ok({ pose: 'vehicle' }),
    prepare: () => ready,
    commit(turn) {
      log.push(turn[0].ticket.at)
      return { status: 'committed', warnings: [] }
    },
    discard() {
      drops++
    },
  }
  const request = (through: number, seq: number) => ({
    scope,
    seq,
    through,
    clock: 'sim',
    inputs: [],
    cuts: {},
  })
  function run(times: number[]) {
    log.length = 0
    const session = read(plan.open(bindings))
    try {
      times.forEach((at, i) => read(session.advance(request(at, i + 1))))
      return log.slice()
    } finally {
      session.dispose()
    }
  }
  const all = run([12000000])
  assert.deepEqual(all, run([8332, 8333, 16666, 380007, 1751111, 11999999, 12000000]))
  assert.deepEqual(
    all,
    Array.from({ length: 1440 }, (_, i) => Math.round(((i + 1) * 1000000) / 120)),
  )
  log.length = 0
  const s = read(plan.open({ ...bindings, prepare: () => ({ status: 'pending' }) }))
  const [ticket] = read(s.advance(request(8333, 1))).pending
  assert.deepEqual(read(s.advance(request(8333, 1))).pending, [ticket])
  const stale = error(s.complete({ ticket: { ...ticket, attempt: ticket.attempt + 1 }, result: ready }))
  read(s.complete({ ticket, result: ready }))
  const duplicate = error(s.complete({ ticket, result: ready }))
  assert.equal(stale, 'execution.staleCompletion')
  assert.equal(duplicate, stale)
  read(s.advance(request(16667, 2)))
  s.dispose()
  s.dispose()
  assert.deepEqual([log.length, drops], [1, 1])
  return {
    ticks: all.length,
    firstUs: all.slice(0, 3),
    lastUs: all.at(-1),
    stale,
    duplicate,
    commits: log.length,
    drops,
  }
}

function surfaces() {
  const domain = space('basin', 'm')
  const bedAt = (x: number, z: number) => 64 + x / 32 + z / 64
  const field = (cx: number, cz: number, cells: number, step: number, delta: number) => {
    const half = (cells * step) / 2
    const line = (c: number) => axis(c - half, c + half, cells + 1)
    return compileField(
      scalarField(
        lattice(domain, line(cx), line(cz)),
        'm',
        Array.from(
          { length: (cells + 1) ** 2 },
          (_, i) =>
            bedAt(cx - half + (i % (cells + 1)) * step, cz - half + Math.floor(i / (cells + 1)) * step) +
            delta,
        ),
        { edge: 'clamp' },
      ),
    )
  }
  const original: GroundWindow = {
    space: domain.id,
    revision: 1,
    centerXZ: [0, 0],
    cells: 240,
    edgeCells: 8,
    stepM: 0.125,
    protectedRadiusM: 13,
  }
  const window = moveGroundWindow(original, -0.001, 1024.123, 2)
  assert.deepEqual(window.centerXZ, [-0.125, 1024])
  // This crop, including its border, samples the very same lattice as the full rendering bed.
  const base = field(0, 1024, 64, 4, 0)
  const fine = field(window.centerXZ[0], window.centerXZ[1], 240, 0.125, 0.0625)
  const args = { base, fine, window, relief: 1 }
  const cut = read(planGround(args))
  const fail = error(planGround({ ...args, window: { ...window, protectedRadiusM: 14 } }))
  assert.equal(fail, 'render.groundWindow')
  const n = 2049
  const global = createRaster({ origin: [-4096, -4096], columns: n, rows: n, spacing: 4 })
  for (let i = 0; i < global.data.length; i++)
    global.data[i] = bedAt(-4096 + 4 * (i % n), -4096 + 4 * Math.floor(i / n))
  const offset = createRaster(
    { origin: cut.originXZ, columns: 241, rows: 241, spacing: 0.125 },
    Float32Array.from(cut.detail.ir.values),
  )
  const settings = terrainSettings(
    groundDocument({ size: [n, n], quads: 32, refinement: 5, filter: 'linear', relief: 1 }, window),
  )
  assert.ok(settings)
  checkDetailRaster(global, offset, settings)
  const bed = groundOf(global, { filter: 'linear' })
  const detail = groundOf(offset, { filter: 'linear' })
  let samples = 0,
    maxErrorM = 0
  for (let j = -120; j <= 120; j++)
    for (let i = -120; i <= 120; i++) {
      if (Math.hypot(i, j) * 0.125 > 13) continue
      const x = window.centerXZ[0] + i * 0.125,
        z = window.centerXZ[1] + j * 0.125
      maxErrorM = Math.max(
        maxErrorM,
        Math.abs(bed.height(x, z) + detail.height(x, z) - fine.ir.values[(j + 120) * 241 + i + 120]),
      )
      samples++
    }
  assert.equal(maxErrorM, 0)
  return {
    centerXZ: window.centerXZ,
    samples,
    maxErrorM,
    baseSamples: base.ir.values.length,
    renderSamples: global.data.length,
    rejected14m: fail,
  }
}

function layered() {
  const positions = [
    [0, 0, 0],
    [0, 0, 2],
    [2, 0, 0],
  ]
  const make = (topology: number, h: number) =>
    geometry.create({
      key: 'lane',
      topology,
      positions: positions.map(([x, , z]) => [x, h, z]),
      corners: [0, 1, 2],
      faceKeys: ['road-a'],
    })
  const hit = geometry.raycast([0.5, 6, 0.5], [0, -1, 0], make(1, 4))
  assert.ok(hit)
  const raised = geometry.follow(hit.anchor, make(1, 4.25))
  assert.deepEqual(raised.position, [0.5, 4.25, 0.5])
  assert.throws(() => geometry.follow(hit.anchor, make(2, 4.25)), /geometry.topology/)
  const lower = geometry.raycast([0.5, 1, 0.5], [0, -1, 0], make(3, 0))
  assert.equal(lower?.position[1], 0)
  return {
    upper: hit.position[1],
    lower: lower.position[1],
    raised: raised.position[1],
    changedTopology: 'rejected',
  }
}

function placements() {
  const cut = 'seed731'
  const regions = [0, 1, 2, 3].map((i) => ({
    id: 'r' + i,
    cut,
    candidates: [
      {
        i,
        j: 0,
        x: 0.75 * i,
        z: 0,
        priority: 10 - i,
        key: ['rock', String(i)],
        ...(i === 0 ? { excluded: 'forbidden' as const } : {}),
      },
    ],
  }))
  const rules = { cut, regions: regions.map((r) => r.id), spacing: 1, budget: 1 }
  const a = read(resolveModelSites(regions, rules))
  assert.deepEqual(a, read(resolveModelSites([...regions].reverse(), rules)))
  const reasons = a.map((r) => r.reason)
  assert.deepEqual(reasons, ['forbidden', 'selected', 'spacing', 'budget'])
  assert.deepEqual(a[2].blockedBy, ['rock', '1'])
  const missing = error(resolveModelSites(regions.slice(1), rules))
  assert.equal(missing, 'model.incomplete')
  return { reasons, missing }
}

function runningGear() {
  const file = new URL(
    '../../../../examples/procedural-modeling/pickup/talus.model.json',
    import.meta.url,
  )
  const project = read(
    compileModelProject(read(readModelProjectSync({ packageText: readFileSync(file, 'utf8') }))),
  )
  const samples = []
  for (const bedLength of [1580, 2080])
    for (const preview of [false, true]) {
      const { artifact } = read(project.evaluate({ ...project.defaults, bedLength }, preview))
      const sites = ['FrontL', 'FrontR', 'RearL', 'RearR']
      const perSite = sites.map((site) => {
        const instance = artifact.instances.find((i) => i.id === 'axle_dark' + site)
        assert.ok(instance)
        const { mesh } = instance
        const count: Record<string, number> = {}
        const keys = new Set<string>()
        for (let i = 0; i < mesh.indices.length / 3; i++) {
          const part = projectElement(mesh, i)
          assert.ok(part)
          assert.deepEqual(part.key.slice(-3, -1), ['runninggear.json', 'form_axle'])
          const op = String(part.key.at(-1))
          count[op] = (count[op] ?? 0) + 1
          keys.add(JSON.stringify(part.key))
        }
        assert.equal(keys.size, 59)
        assert.deepEqual(count, preview ? { 2: 112, 9: 672, 12: 24 } : { 2: 224, 9: 672, 12: 312 })
        return count
      })
      samples.push({ bedLength, preview, perSite: perSite[0], sites: sites.length })
    }
  return { contentId: project.contentId, samples }
}
console.log(
  JSON.stringify(
    {
      clock: clocks(),
      ground: surfaces(),
      anchors: layered(),
      sites: placements(),
      axle: runningGear(),
    },
    null,
    2,
  ),
)
