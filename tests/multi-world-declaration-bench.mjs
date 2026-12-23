// Compare the two public boundaries against exactly the same linked Battle
// game. No timing thresholds. Always compare checkpoints and release counts.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { parse } from 'yaml'
import * as runtime from 'everlight-engine/runtime'
import * as world from 'everlight-engine/world'
import * as random from 'everlight-engine/random'
import * as snapshot from 'everlight-engine/snapshot'
import { compileWorlds } from 'everlight-engine/worlds'

const sample = parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8'))
const source = {
  ...sample,
  routes: [],
  definitions: sample.definitions.filter((d) => d.id === 'battle'),
}
const config = { counts: [1, 10, 100], seed: 71, warmup: 6, repeats: 31, frames: 60, edits: 40 }
const output = {
  node: process.version,
  cpu: cpus()[0].model,
  arch: process.arch,
  config,
  unit: 'microseconds',
  rows: [],
}
const summarize = (values) => {
  const sorted = values.slice().sort((a, b) => a - b)
  const quantile = (p) => Math.round(sorted[Math.ceil(p * sorted.length) - 1] * 100) / 100
  return { p50: quantile(0.5), p95: quantile(0.95) }
}
for (const count of config.counts) {
  const ids = Array.from({ length: count }, (_, i) => 'Game' + String(i).padStart(3, '0'))
  const project = runtime.from(
    source,
    ids.map((id) => world.instance(id, 'battle', random.seed(config.seed))),
  )
  const ref = world.ref(ids[0])
  const samples = new Map()
  for (let round = -config.warmup; round < config.repeats; round++) {
    const checkpoints = []
    for (const declared of round % 2 ? [true, false] : [false, true]) {
      function measure(name, fn, divisor = 1) {
        const start = performance.now()
        const result = fn()
        const us = ((performance.now() - start) * 1000) / divisor
        if (round >= 0) {
          const key = (declared ? 'declaration.' : 'legacy.') + name
          if (!samples.has(key)) samples.set(key, [])
          samples.get(key).push(us)
        }
        return result
      }
      const plan = measure('compile', () =>
        declared ? runtime.compile(project) : compileWorlds(source),
      )
      let session
      const live = measure('start', () => {
        if (declared) {
          session = runtime.run(plan)
          return runtime.host(session)
        }
        const live = plan.create()
        const handles = ids.map((id) => live.instantiate('battle', id, config.seed))
        for (const h of handles) live.start(h)
        return live
      })
      try {
        let errors = 0
        measure(
          'frame',
          () => {
            for (let i = 0; i < config.frames; i++) {
              errors += (
                declared ? runtime.execute(session, runtime.advance(1 / 60)) : live.advance(1 / 60)
              ).length
            }
          },
          config.frames,
        )
        assert.equal(errors, 0)
        const [first] = live.list()
        measure(
          'singleChange',
          () => {
            for (let i = 0; i < config.edits; i++) {
              if (declared)
                runtime.apply(session, world.configure(ref, i % 2 ? world.running() : world.paused()))
              else if (i % 2) live.resume(first)
              else live.pause(first)
            }
          },
          config.edits,
        )
        if (declared) assert.equal(runtime.describe(session).revision, config.edits)
        // Hash collisions or equal totals must not hide a state difference.
        const handles = live.list()
        assert.equal(handles.length, count)
        checkpoints.push(handles.map((h) => live.snapshot(h)))
      } finally {
        if (session) runtime.close(session)
        else live.close()
        assert.ok(Object.values(live.stats()).every((value) => value === 0))
      }
    }
    assert.deepEqual(checkpoints[0], checkpoints[1])
  }
  output.rows.push({
    count,
    ...Object.fromEntries([...samples].map(([key, list]) => [key, summarize(list)])),
  })
}

// Deliberately retain the closed session tokens and their shared plan.
// Ownership counters are contractual. Collection is a separate observation
// because the JS engine is free to delay reclaiming weakly referenced values.
async function lifetime() {
  const room = JSON.parse(await readFile('examples/multi-world-runtime/room.runtime.json', 'utf8'))
  const plan = runtime.compile(room)
  const owners = { runtime: [], callback: [], snapshot: [] }
  const capture = snapshot.capture(world.ref('A'), 'save')
  const fork = snapshot.restore(snapshot.ref('save'), world.instance('branch', 'room'))
  const resume = world.configure(world.ref('B'), world.running())
  function cycle() {
    const onOutput = () => assert.fail('No outputs expected in an empty room')
    const session = runtime.run(plan, { onOutput })
    const live = runtime.host(session)
    try {
      runtime.execute(session, runtime.advance(0.5))
      const checkpoint = runtime.execute(session, capture)
      runtime.execute(session, fork)
      runtime.apply(session, resume)
      assert.deepEqual(
        runtime.observe(session).worlds.map((w) => w.steps),
        [30, 0, 30],
      )
      owners.runtime.push(new WeakRef(live))
      owners.callback.push(new WeakRef(onOutput))
      owners.snapshot.push(new WeakRef(checkpoint))
    } finally {
      runtime.close(session)
      runtime.close(session)
      assert.ok(Object.values(live.stats()).every((n) => n === 0))
    }
    return session
  }
  const closed = Array.from({ length: 256 }, cycle)
  const collections = 5
  for (let i = 0; i < collections; i++) {
    await new Promise((resolve) => setImmediate(resolve))
    global.gc()
  }
  const retained = Object.fromEntries(
    Object.entries(owners).map(([name, refs]) => [
      name,
      refs.filter((r) => r.deref() !== undefined).length,
    ]),
  )
  for (const session of closed) assert.throws(() => runtime.observe(session), /closed/)
  return { closedSessions: closed.length, worlds: closed.length * 3, collections, retained }
}
if (global.gc) output.lifetime = await lifetime()
console.log(JSON.stringify(output, null, 2))
