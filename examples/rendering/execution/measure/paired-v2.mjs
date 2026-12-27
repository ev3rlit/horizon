// Start from two isolated trees with the same inputs and toolchain. No warm VM is shared.
// The audit reads the journal instead of inferring which run occupied a given slot.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { withGpuLock } from '../../../../packages/rendering/tools/gpu-guard.ts'

const [directory, a, b, metric] = process.argv.slice(2)
assert(directory && a && b, 'paired-v2.mjs OUT BASE CANDIDATE [primary | profile]')
const roots = { A: resolve(a), B: resolve(b) }
const root = resolve(directory)
const tools = 'examples/rendering/execution/measure'
const counts = { realtime: 160, cpu: 160, budget: 1600, deadline: 1600 }
const profile = metric === 'profile'
const loadLimit = cpus().length * 0.75
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const tsconfig = 'examples/rendering/tsconfig.joint.json'
const files = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  tsconfig,
  'examples/rendering/tsconfig.json',
  ...['packages/engine/src', 'packages/rendering/src', 'examples/rendering/execution'].flatMap((dir) =>
    readdirSync(join(roots.A, dir), { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => join(d.parentPath, d.name).slice(roots.A.length + 1)),
  ),
].sort()

function identity(cwd) {
  const h = createHash('sha256')
  for (const name of files) h.update(name + '\0' + sha(readFileSync(join(cwd, name))) + '\n')
  return h.digest('hex')
}

const trees = { A: identity(roots.A), B: identity(roots.B) }
if (!metric) assert.equal(trees.A, trees.B, 'The control must compare the same revision')
const spec = {
  node: process.version,
  processor: cpus()[0].model,
  cores: cpus().length,
  loadLimit,
  tsconfig,
  roots,
  trees,
  counts,
  metric: metric ?? null,
  harness: sha(readFileSync(new URL(import.meta.url))),
}

function otherWork() {
  const lines = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' }).split('\n')
  return lines.some((line) => {
    const [, pid, cmd] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? []
    return (
      !!cmd &&
      ![process.pid, process.ppid].includes(Number(pid)) &&
      (/^(?:\S*\/)?(?:node|bun|deno|npm)\s+.*(?:bench:|benchmark|measure\/|tests\/gpu\/|tools\/render\.ts)/i.test(
        cmd,
      ) ||
        /^(?:[^;]*\/)?(?:chrome|chromium|Google Chrome).* --headless/i.test(cmd))
    )
  })
}
const stamp = () => ({ time: new Date().toISOString(), load: loadavg() })
async function ready() {
  let last = -1
  for (;;) {
    const conflict = otherWork()
    const snapshot = stamp()
    if (!conflict && snapshot.load[0] <= loadLimit) return snapshot
    const minute = Math.floor(Date.now() / 60000)
    if (minute !== last) {
      console.log('Waiting for isolated load', snapshot.time, snapshot.load[0].toFixed(2), conflict)
      last = minute
    }
    await delay(5000)
  }
}

await withGpuLock(async () => {
  mkdirSync(root, { recursive: true })
  const settings = join(root, 'plan.json')
  const journal = join(root, 'runs.jsonl')
  if (existsSync(settings)) assert.deepEqual(JSON.parse(readFileSync(settings)), spec)
  else writeFileSync(settings, JSON.stringify(spec, null, 2) + '\n', { flag: 'wx' })
  const runs = existsSync(journal)
    ? readFileSync(journal, 'utf8')
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s))
    : []
  let position = 0
  for (const mode of profile ? ['realtime', 'cpu'] : Object.keys(counts)) {
    for (let pair = 1; pair <= (profile ? 1 : 8); pair++) {
      const order = profile ? 'A' : pair % 2 ? 'AB' : 'BA'
      for (const side of order) {
        const cwd = roots[side]
        const file = mode + '-' + pair + '-' + side + '.json'
        const output = join(root, file)
        const done = runs[position++]
        if (done) {
          assert.equal(done.file, file)
          assert.equal(done.sha256, sha(readFileSync(output)))
          continue
        }
        assert(!existsSync(output), 'Unjournaled sample, investigate before resuming')
        const flags = profile
          ? [
              '--cpu-prof',
              '--cpu-prof-dir=' + root,
              '--cpu-prof-name=' + mode + '.cpuprofile',
              '--cpu-prof-interval=500',
            ]
          : []
        const args = [
          ...flags,
          '--expose-gc',
          '--import',
          'tsx',
          ...(mode === 'realtime'
            ? [tools + '/realtime.ts', output]
            : [tools + '/run.ts', mode, output, String(counts[mode])]),
        ]
        const before = await ready()
        execFileSync(process.execPath, args, {
          cwd,
          env: { ...process.env, TSX_TSCONFIG_PATH: tsconfig },
          stdio: ['ignore', 'ignore', 'inherit'],
        })
        const after = stamp()
        const row = { mode, pair, side, file, before, after, sha256: sha(readFileSync(output)) }
        appendFileSync(journal, JSON.stringify(row) + '\n')
        console.log(before.time, file, before.load[0].toFixed(2), after.load[0].toFixed(2))
      }
    }
  }
  for (const side of ['A', 'B']) assert.equal(identity(roots[side]), trees[side])
})
