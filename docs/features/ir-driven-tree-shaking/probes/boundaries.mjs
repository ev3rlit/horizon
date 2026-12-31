// 02 design probe only. Run from the isolated W2 root using node --import tsx.
// Replace registrations and isolate existing function bodies in memory, never on disk.
// The source cuts depend on this revision. Fail instead of measuring a broken slice.
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
const inputs = { t: z.number() },
  { t } = operation.inputs(inputs)
const src = (path) => readFileSync('packages/' + path + '.ts', 'utf8')
function section(text, start, end) {
  const i = text.indexOf(start),
    j = text.indexOf(end, i + 1)
  assert.ok(i >= 0 && j > i, 'Check W2 source markers: ' + start + ' to ' + end)
  return text.slice(i, j)
}
const index = src('engine/src/operation/index')
const run = section(index, 'export function execute', '/** Read a column').trim()
const base = resolve('packages/engine/src/operation')
async function test(label, contents, swap = {}, resolveDir = base) {
  const r = await build({
    stdin: { contents, resolveDir, loader: 'ts' },
    tsconfig: resolve('tsconfig.json'),
    target: 'es2021',
    platform: 'browser',
    format: 'iife',
    bundle: true,
    write: false,
    metafile: true,
    minify: true,
    treeShaking: true,
    logLevel: 'silent',
    plugins: [
      {
        name: 'isolate',
        setup(ctx) {
          ctx.onLoad({ filter: /\.ts$/ }, ({ path }) =>
            Object.hasOwn(swap, path)
              ? { loader: 'ts', contents: swap[path], resolveDir: dirname(path) }
              : undefined,
          )
        },
      },
    ],
  })
  const file = r.outputFiles[0],
    out = Object.values(r.metafile.outputs)[0]
  assert.equal(out.imports.length, 0)
  const used = Object.entries(out.inputs)
    .filter(([k, v]) => k !== '<stdin>' && v.bytesInOutput > 0)
    .map(([k]) => k)
  console.log(
    label,
    file.contents.length,
    gzipSync(file.contents, { level: 9 }).length,
    used.length,
    used
      .filter((k) =>
        /kernels\.ts|surface-kernel|curve-kernel|modifier-mesh|geometry-mesh|spatial\/math|three\.module|zoneinfo/.test(
          k,
        ),
      )
      .map((k) => k.split('/').at(-1))
      .join(','),
  )
  const c = { structuredClone, TextEncoder, TextDecoder, performance }
  runInNewContext(file.text, c)
  return c.f
}
for (const [name, value] of [
  ['sin', operation.math.multiply(2, operation.math.sin(t))],
  ['vec', operation.vector.length(operation.vector.vec2(t, 4))],
]) {
  const doc = operation.compile(value, { inputs }).value.document
  const sel =
    name === 'sin'
      ? 'export const kernels=Object.freeze({})'
      : "import { vectorPorts } from './vector.js';export const kernels=Object.freeze({...vectorPorts})"
  for (const barrel of [true, false])
    for (const all of [true, false]) {
      const label = name + ' ' + (barrel ? 'barrel' : 'plan') + ' ' + (all ? 'all' : 'pick')
      const api = barrel
        ? "import {compile,execute} from './index.js'"
        : "import {compile} from './plan.js'; import {ok} from '../result.js';" + run
      const f = await test(
        label,
        api +
          "\nimport {z} from 'zod'; const r=compile(" +
          JSON.stringify(doc) +
          ',{inputs:{t:z.number()}});globalThis.f=t=>r.ok?execute(r.value,{inputs:{t}}):r',
        all ? {} : { [resolve(base, 'kernels.ts')]: sel },
      )
      for (const x of [0, Math.PI / 2, 3, 'bad']) {
        const answer = f(x)
        if (typeof x === 'number')
          assert.equal(answer.value, name === 'sin' ? 2 * Math.sin(x) : Math.hypot(x, 4))
        else
          assert.deepEqual(
            [answer.error.phase, answer.error.code, answer.error.path.join('.')],
            ['validation', 'schema.invalid', 'inputs.t'],
          )
      }
    }
}
const sample = src('engine/src/chrono/sampling'),
  loc = src('locomotion/src/index')
const first = section(sample, 'function finite', 'export type ClockRate')
const gait = section(loc, 'export type Limb', '/** Ease between').replaceAll('time.loop(', 'loop(')
const g = await test(
  'stance',
  "import {EngineFault,issue} from 'everlight-engine/result';" +
    first +
    gait +
    'globalThis.f=(g,t)=>stance(g,t)',
)
const foot = { hz: 1, limbs: [{ key: 'foot', offset: 0, duty: 0.5 }] }
const ins = src('motion-inspect/src/index')
const trace = await test(
  'trace',
  section(ins, 'type Trace', 'function ids') + 'globalThis.f=dependencies',
)
assert.equal(
  trace(
    {
      source: { outputs: { foot: { from: 'end' } } },
      nodes: [
        { id: 'start', inputs: {} },
        { id: 'end', inputs: { pose: { ref: { from: 'start' } } } },
      ],
      order: ['start', 'unused', 'end'],
    },
    'foot',
  ).join(','),
  'start,end',
)
const policy = src('motion-policy/src/index')
const p = await test(
  'project',
  section(policy, 'function check', 'const kernels =') + 'globalThis.f=project',
)
assert.equal(JSON.stringify(p([2], [[0, 1]])), JSON.stringify({ controls: [1], loss: [1] }))
const contact = src('contact/src/index')
const lock = await test(
  'lock',
  "import {transform} from 'everlight-engine/spatial';" +
    section(contact, 'function checkPlatform', 'function vector') +
    'globalThis.f=lock',
)
assert.equal(
  lock(
    { id: 'floor', generation: 1, world: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    [3, 4, 0],
  ).local.join(','),
  '3,4,0',
)

const named = Object.fromEntries(
  ['result', 'identifier'].map((f) => [
    resolve('packages/engine/src/' + f + '.ts'),
    src('engine/src/' + f).replace("import { z } from 'zod'", "import * as z from 'zod'"),
  ]),
)
const period = await test(
  'loop-ns',
  "import {EngineFault,issue} from 'everlight-engine/result';" + first + 'globalThis.f=loop',
  named,
)
assert.ok(Object.is(period(-0, 1), 0))
assert.throws(
  () => period(0, 0),
  (e) => e.name === 'EngineFault' && e.data.code === 'time.period',
)
const narrow = await test(
  'stance-ns',
  "import {EngineFault,issue} from 'everlight-engine/result';" +
    first +
    gait +
    'globalThis.f=(g,t)=>stance(g,t)',
  named,
)
for (const f of [g, narrow]) {
  assert.deepEqual(
    [0, 0.5, 1, -0.25, -1].map((t) => f(foot, t).length),
    [1, 0, 1, 0, 1],
  )
  assert.throws(() => f(foot, NaN), /gait.phase/)
  assert.throws(
    () => f({ ...foot, hz: 2 }, Number.MAX_VALUE),
    (e) => e.name === 'EngineFault' && e.data.code === 'time.range' && e.data.phase === 'runtime',
  )
}
const clip = src('motion/src/index')
const marker = section(clip, 'marker: (id: string, at: number)', '/** Associate plain payloads')
const event = section(clip, 'function event(', 'export const clip =')
const window = section(sample, 'window: (a: number', '/** Enumerate periodic')
const m = await test(
  'markers',
  "import {EngineFault,issue} from 'everlight-engine/result';" +
    first +
    'const time={' +
    window +
    '};' +
    event +
    'const clip={' +
    marker +
    "event};globalThis.f=()=>{const a=clip.marker('a',0),b=clip.marker('b',1), c={markers:[a,b]}; return [clip.event(c,0,1)[0].id,clip.event(c,1,0)[0].id]}",
  named,
)
assert.equal(m().join(','), 'b,a')
