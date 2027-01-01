/** Separate diagnostic. V8 sampling estimates exclusive shares, not a speed target. */
import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import * as radiance from '@everlight/rendering/radiance'
import { context, shift } from './measure'
import { make, count, start, stable, updates, element } from './movement'

const trial = Number(process.argv[2])
const cells = 131072,
  eye = [0, 0, 4] as const
const box = { minimum: [4, -1, 2], maximum: [257, 1, 2] } as const
const meta = context(trial, { cells, eye, box, count, durationMs: 700, sampleUs: 125 })
const cut = radiance.bandHierarchy(
  cells,
  (i) => ({
    position: [i, 0, 0],
    area: 1,
    radiance: 1 + (i % 7),
    normal: Math.floor(i / 512) % 3 === 1 ? [1, 0, 0] : [0, 0, 1],
  }),
  { unit: 'W/(m^2*sr)', band: 'visible.500-600nm.v1' },
)
const visible = radiance.visibilityFrom(eye, [box])
function certify(q: radiance.EmitterRange) {
  return visible(q)
}
function alternating({ from, to }: radiance.EmitterRange) {
  return to - from === 1 ? from % 2 : null
}
const receiver = { position: eye, normal: [0, 0, -1] } as const
const direction = [0, 0, 1] as const
const mobile = make(start),
  view = mobile.residency()
const field = (replace: boolean) => () => {
  let value = 0
  for (const off of [true, false]) {
    const f = { extent: stable, tick: off ? 420 : 480, off }
    if (replace) mobile.replace((id) => element(id, f))
    else mobile.update(updates(f))
    view.prepare({ strategy: 'clipmap', eye: [20, 25, 10], radius: 64 }, 8 * 1024 * 1024)
    const answer = view.query({ direction: [1, 0, 1] })
    if (answer.status !== 'ready' || answer.active !== (off ? 0 : count)) throw Error('Wrong movement')
    value += answer.value
  }
  return value
}
const fixed = (q: radiance.HierarchyQuery) => {
  const reference = cut.query({ ...q, mode: 'full' })
  return () => {
    const x = cut.query(q)
    if (
      x.status !== 'ready' ||
      Math.abs(x.value - reference.value) > x.error + 1e-9 ||
      x.error > (q.tolerance ?? 0)
    )
      throw Error('Wrong cut')
    return x.value
  }
}
const jobs = {
  wallFull: fixed({ receiver, visibility: certify, mode: 'full' }),
  wallExact: fixed({ receiver, visibility: certify, tolerance: 0 }),
  wallBounded: fixed({ receiver, visibility: certify, tolerance: 0.005 }),
  simple: fixed({ direction, visibility: certify }),
  alternating: fixed({ direction, visibility: alternating }),
  patch: field(false),
  replace: field(true),
}
const session = new Session()
session.connect()
try {
  await session.post('Profiler.enable')
  await session.post('Profiler.setSamplingInterval', { interval: meta.input.sampleUs })
  const cases = []
  for (const name of shift(
    Object.keys(jobs) as (keyof typeof jobs)[],
    trial === 2 ? 3 : trial === 3 ? 5 : 0,
  )) {
    const run = jobs[name]
    const expected = run()
    assert.equal(run(), expected)
    await session.post('Profiler.start')
    const begin = performance.now()
    let calls = 0
    do {
      if (run() !== expected) throw Error('Drift during profile')
      calls++
    } while (performance.now() - begin < meta.input.durationMs)
    const elapsedMs = performance.now() - begin
    const { profile } = await session.post('Profiler.stop')
    assert(profile.samples && profile.timeDeltas && profile.samples.length === profile.timeDeltas.length)
    const nodes = profile.nodes.map(
      ({ id, children, callFrame: { functionName, url, lineNumber } }) => ({
        id,
        children: children ?? [],
        name: functionName,
        file: url.split('/').at(-1)?.split('?')[0],
        line: lineNumber,
      }),
    )
    cases.push({
      name,
      expected,
      calls,
      elapsedMs,
      nodes,
      samples: profile.samples,
      deltas: profile.timeDeltas,
    })
  }
  console.log(JSON.stringify({ ...meta, cases }))
} finally {
  session.disconnect()
}
