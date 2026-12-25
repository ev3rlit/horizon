// Optional historical comparison. The regular suite also runs without Git.
// Bundle the original engine and its Village Lab together, so regressions in a
// shared scheduler or restore path cannot pass just because both APIs use it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { parse } from 'yaml'
import { Laboratory } from '../examples/multi-world-runtime/lab/laboratory.ts'
import { world, runtime, event, random, snapshot } from '../packages/engine/src/public.ts'

const revision = '6625676df3e01a254cea3163b84231f5068a8d91'
const examples = 'examples/multi-world-runtime'
const temp = mkdtempSync(join(tmpdir(), 'everlight-reference-'))
async function reference() {
  const input = execFileSync(
    'git',
    [
      'archive',
      '--format=tar',
      revision,
      'src/engine',
      examples + '/lab/laboratory.ts',
      examples + '/lab/settlement.ts',
      examples + '/project.yaml',
      examples + '/portals/project.yaml',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  execFileSync('tar', ['-x', '-C', temp, '-f', '-'], { input })
  for (const path of ['project.yaml', 'portals/project.yaml', 'lab/settlement.ts']) {
    assert.deepEqual(readFileSync(join(temp, examples, path)), readFileSync(join(examples, path)), path)
  }
  const outfile = join(temp, 'reference.mjs')
  const bundle = buildSync({
    absWorkingDir: temp,
    stdin: {
      contents:
        "export { Laboratory } from './examples/multi-world-runtime/lab/laboratory.ts'\nexport { compileWorlds } from './src/engine/worlds/index.ts'",
      resolveDir: temp,
    },
    alias: { 'everlight-engine/worlds': join(temp, 'src/engine/worlds/index.ts') },
    bundle: true,
    format: 'esm',
    platform: 'node',
    metafile: true,
    outfile,
    nodePaths: [resolve('node_modules')],
  })
  const files = Object.keys(bundle.metafile.inputs)
  assert.ok(files.includes('src/engine/worlds/runtime.ts'))
  assert.ok(files.includes('examples/multi-world-runtime/lab/laboratory.ts'))
  assert.ok(files.every((f) => !f.startsWith('../') || f.includes('/node_modules/')))
  return import(pathToFileURL(outfile).href)
}
const totals = { revision, games: 0, frames: 0, snapshots: 0, outputs: 0, branches: 0 }
function released(live) {
  assert.ok(Object.values(live.stats()).every((n) => n === 0))
}
function compareWorlds(old, demo, seed) {
  const battle = demo === 'project.yaml'
  const data = parse(readFileSync(join(examples, demo), 'utf8'))
  const plan = old.compileWorlds(data)
  const items = plan.ir.definitions.map(({ id }, i) =>
    world.instance('w' + i, id, random.seed((seed + i) >>> 0)),
  )
  const before = plan.create()
  const left = [],
    right = []
  const project = runtime.from(data, ...items)
  const session = runtime.run(runtime.parse(runtime.serialize(project)), {
    onOutput: (message) => right.push(message),
  })
  const live = runtime.host(session)
  try {
    const handles = items.map(({ definition, id, seed }) => before.instantiate(definition, id, seed))
    const find = (id) => handles[items.findIndex((d) => d.definition === id)]
    for (const h of handles) before.subscribe(h, (message) => left.push(message))
    for (const edge of plan.ir.routes) before.connect(edge.id, find(edge.from), find(edge.to))
    for (const h of handles) before.start(h)
    function post(i, key, value) {
      before.post(handles[i], key, value)
      runtime.execute(session, event.post(world.ref(handles[i].id), key, value))
    }
    function check() {
      assert.deepEqual(right, left)
      assert.deepEqual(runtime.observe(session).connections, before.connections())
      for (const h of handles) {
        assert.deepEqual(runtime.execute(session, snapshot.capture(world.ref(h.id))), before.snapshot(h))
        totals.snapshots++
      }
    }
    check()
    for (let i = 0; i < 180; i++) {
      if (i % 30 === 0) {
        if (battle) post(2, 'choose', ((i / 30) % 3) + 1)
        else post((i / 30) % 2, 'depart', 1)
      }
      if (battle && i % 30 === 8) post(1, 'confirm', 1)
      if (battle && i % 30 === 14) post(0, i % 60 === 14 ? 'attack' : 'defend', 1)
      if (i === 60 || i === 90) {
        if (i === 60) before.pause(handles[0])
        else before.resume(handles[0])
        runtime.apply(
          session,
          world.configure(world.ref(handles[0].id), i === 60 ? world.paused() : world.running()),
        )
      }
      const dt = [1 / 60, 1 / 120, 1 / 30, 0, 0.02][i % 5]
      assert.deepEqual(runtime.execute(session, runtime.advance(dt)), before.advance(dt))
      totals.frames++
      if (i % 30 === 29) check()
    }
    assert.ok(left.length > 0)
    totals.outputs += left.length
    totals.games++
  } finally {
    runtime.close(session)
    before.close()
    released(live)
    released(before)
  }
}

function compareVillages(old, control) {
  const labs = [new old.Laboratory(Infinity), new Laboratory(Infinity)]
  try {
    for (const lab of labs) {
      lab.advance(40)
      lab.split(100, control)
      lab.advance(10)
      lab.pause(2, true)
      lab.advance(3)
      lab.pause(2, false)
      lab.advance(7)
    }
    const [before, after] = labs
    assert.deepEqual(after.saved, before.saved)
    assert.equal(after.worlds.length, 100)
    for (let i = 0; i < 100; i++) {
      const a = before.worlds[i],
        b = after.worlds[i]
      // Generations belong to their respective owners. The new Lab keeps its
      // session on split, while the original moved branches to a fresh one.
      assert.equal(b.handle.id, a.handle.id)
      assert.deepEqual(b.state, a.state)
      assert.deepEqual(b.log, a.log)
      assert.equal(b.tick, a.tick)
      assert.deepEqual(after.live.snapshot(b.handle), before.live.snapshot(a.handle))
      totals.branches++
    }
    for (const lab of labs) lab.release(0)
    assert.deepEqual(after.live.stats(), before.live.stats())
  } finally {
    for (const lab of labs) {
      lab.close()
      released(lab.live)
    }
  }
}

try {
  const old = await reference()
  for (const demo of ['project.yaml', 'portals/project.yaml']) {
    for (const seed of [0, 1, 42, 71, 65535, 0xffffffff]) compareWorlds(old, demo, seed)
  }
  for (const control of [true, false]) compareVillages(old, control)
  console.log(JSON.stringify(totals, null, 2))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
