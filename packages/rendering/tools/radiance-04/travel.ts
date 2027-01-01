/** Vary spatial movement independently from the percentage-edited tile fixture. */
import assert from 'node:assert/strict'
import * as radiance from '@everlight/rendering/radiance'
import { bytes, context, shift, time } from './measure'

const trial = Number(process.argv[2]),
  count = Number(process.argv[3])
assert([1000, 10000, 100000, 1000000, 10000000].includes(count))
const moving = count / 100
const options = { band: 'visible.500-600nm.v1', unit: 'W/(m^2*sr)', leafSize: 32 } as const
const meta = context(trial, { count, moving, options })
const source = (id: number, step: number): radiance.BandElement => ({
  position: [id + (id < moving ? step / 4 : 0), 0, 0],
  area: 1,
  radiance: 1 + ((id + 703 + (id < moving ? step : 0)) % 7),
})
const build = time(() => radiance.bandHierarchy(count, (i) => source(i, 0), options))
const h = build.value,
  view = h.residency()
const policy = (x: number) =>
  ({
    strategy: 'sparse',
    regions: [{ minimum: [x - 2, -1, -1] as const, maximum: [x + 550, 1, 1] as const }],
  }) as const
const viewports = [0, 0, count - 100, 0, 0]
const history = viewports.map((x, i) => {
  const edits = time(() =>
    i === 2 || i === 3
      ? Array.from({ length: moving }, (_, index) => ({ index, ...source(index, i - 1) }))
      : [],
  )
  const update = time(() => h.update(edits.value))
  if (edits.value.length) assert.throws(() => view.query())
  const copy = time(() => view.prepare(policy(x)))
  const direction = i === 2 ? ([1, 0, 0] as const) : ([0, 0, 1] as const)
  const cut = time(() => view.query({ direction, trace: true }))
  const ref = time(() => h.query({ mode: 'full', direction }))
  const q = cut.value
  assert.equal(q.status, 'ready')
  assert.equal(q.value, ref.value.value)
  assert.equal(q.skipped + q.evaluated, count)
  if (i === 1 || i === 4) assert.equal(copy.value.incoming, 0)
  if (i === 2) assert.equal(view.query({ from: 0, to: 1 }).reason, 'residency')
  if (i === 3) {
    assert(copy.value.incoming > 0)
    const local = {
      receiver: { position: [0, 0, 4] as const, normal: [0, 0, -1] as const },
      from: 0,
      to: 10,
    }
    const direct = view.query(local)
    assert.equal(direct.status, 'ready')
    let expected = 0
    for (let id = 0; id < 10; id++) {
      const item = source(id, 2)
      expected += (item.radiance * 16) / (16 + item.position[0] ** 2) ** 2
    }
    assert(Math.abs(direct.value - expected) < 1e-9)
  }
  return {
    x,
    direction,
    formChangesMs: edits.ms,
    update,
    copy,
    cut,
    referenceMs: ref.ms,
    expected: ref.value.value,
  }
})
const profile = meta.cpu + '/alternating'
const hard = {
  direction: [0, 0, 1] as const,
  visibility: ({ from, to }: radiance.EmitterRange) => (to - from === 1 ? from % 2 : null),
}
const methods = ['full', 'tree'] as const
const compare = () =>
  shift(methods, trial - 1).map((mode) => {
    const result = time(() => h.query({ ...hard, mode }))
    assert.equal(result.value.status, 'ready')
    assert.equal(result.value.skipped, 0)
    assert.equal(result.value.evaluated, count)
    return { mode, ms: result.ms, value: result.value.value, tests: result.value.visibilityTests }
  })
const calibration = compare()
const cost = (key: string) => ({
  profile,
  cpuMs: calibration.find((r) => r.mode === key)!.ms,
  setupMs: 0,
  gpuMs: 0,
})
const costs = { profile, full: cost('full'), tree: cost('tree') }
const verify = compare()
const selected = time(() => h.query({ ...hard, mode: 'auto', costs }))
assert.equal(selected.value.mode, costs.tree.cpuMs <= costs.full.cpuMs ? 'tree' : 'full')
for (const r of [...verify, ...calibration]) assert.equal(r.value, selected.value.value)
console.log(
  JSON.stringify({
    ...meta,
    buildMs: build.ms,
    treeBytes: h.bytes,
    history,
    calibration,
    verify,
    selected,
    memory: bytes(),
  }),
)
