// A single opt-in visit. The existing GPU runner holds the global lock and enforces timeouts.
// Never retry a failed visit or launch the next scene from here.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { audit } from './audit-v3.mjs'

const [out, api, scene, ...params] = process.argv.slice(2)
assert(out?.endsWith('.json') && ['webgpu', 'webgl2'].includes(api))
assert(['field', 'sky', 'cells', 'day', 'gravel'].includes(scene))
assert.equal(params.length, ['day', 'gravel'].includes(scene) ? 2 : 0)
if (scene === 'day') assert(['smoke', 'short', 'full', 'playback'].includes(params[1]))
const path = resolve(out)
const dir = dirname(path)
mkdirSync(dir, { recursive: true })
assert(!existsSync(path) && !existsSync(path + '.frames') && !existsSync(path + '.regions.json'))
assert(!readdirSync(dir).some((s) => s.endsWith('.partial.json')), 'Inspect the unfinished device run')
const journal = (event, other = {}) =>
  appendFileSync(
    join(dir, 'visits.jsonl'),
    JSON.stringify({
      event,
      time: new Date().toISOString(),
      load: loadavg(),
      file: basename(path),
      api,
      scene,
      params,
      ...other,
    }) + '\n',
  )

// Check for other CPU benchmarks too. Record only process ids, never their arguments.
for (const line of execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' }).split('\n')) {
  const [, pid, cmd] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? []
  if (!cmd || [process.pid, process.ppid].includes(Number(pid))) continue
  if (
    /^(?:\S*\/)?(?:node|bun|deno|npm)\s+.*(?:bench:|benchmark|measure\/|tests\/gpu\/|tools\/render\.ts|graphics\/run\.ts|test:gpu)/i.test(
      cmd,
    ) ||
    /^(?:[^;]*\/)?(?:chrome|chromium|Google Chrome).* --headless/i.test(cmd)
  ) {
    journal('conflict', { pid })
    throw Error('Competing benchmark or headless browser, pid ' + pid)
  }
}
journal('start')
const tools = dirname(fileURLToPath(import.meta.url))
const args = [join(tools, 'run.ts'), 'gpu', path, api, scene, ...params]
execFileSync(process.execPath, ['--expose-gc', '--import', 'tsx', ...args], {
  stdio: 'inherit',
  cwd: resolve(tools, '../../../..'),
  env: {
    ...process.env,
    TSX_TSCONFIG_PATH: 'examples/rendering/tsconfig.joint.json',
    EVERLIGHT_YARD_MASKS: '1',
  },
})
const result = JSON.parse(readFileSync(path, 'utf8'))
assert.equal(result.api, api)
assert.equal(result.kind, scene)
assert(result.browser && result.adapter.key.session && !result.adapter.adapter.fallback)
assert.equal(result.stats.textures, 0)
assert.equal(result.stats.buffers, 0)
if (scene === 'field') {
  assert.deepEqual(
    result.data.map((row) => row.cpu),
    [0.2, 0.8],
  )
  assert(result.data.every(({ pixels }) => pixels.count === 16 && pixels.error <= 1e-6))
}
if (scene === 'sky') {
  assert.equal(result.data.evaluations, 61)
  assert.deepEqual(
    result.data.frames.map((row) => row.completed),
    [1, 1, 1, 1, 5, 5],
  )
  assert(result.data.frames.every(({ outputs }) => outputs.length === 2))
}
if (scene === 'cells') {
  assert.equal(result.data.samples, 16)
  assert.equal(result.data.tolerance, 1e-5)
  assert.equal(result.data.passed, true)
}
if (scene === 'day') {
  const report = audit(path)
  if (params[1] === 'full') {
    assert(existsSync(path + '.regions.json'))
    console.log('later', report.summary['later.idleMs'], report.counts.later)
  }
}
journal('complete', result.adapter.key)
