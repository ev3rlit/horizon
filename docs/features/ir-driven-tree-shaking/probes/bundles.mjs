// Measure an existing checkout or a separate, installed consumer. No output files are written.
import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'

const cwd = realpathSync(process.argv[2] ?? '.')
const installed = process.argv.includes('--installed')
const baseline = process.argv.includes('--historical')
const settings = {
  absWorkingDir: cwd,
  platform: 'browser',
  target: 'es2021',
  format: 'iife',
  ...(installed ? {} : { tsconfig: resolve(cwd, 'tsconfig.json') }),
  bundle: true,
  minify: true,
  treeShaking: true,
  metafile: true,
  write: false,
  logLevel: 'silent',
}
const resolveDir = installed ? cwd : resolve(cwd, 'examples/giraffe-spin')
const bundle = (contents, extra = {}) =>
  build({ ...settings, stdin: { contents, loader: 'ts', resolveDir }, ...extra })
const size = (b) => [b.length, gzipSync(b, { level: 9 }).length]
const sample = (expr) =>
  `import { z } from 'zod'; import * as operation from 'everlight-engine/operation'; const inputs = {t:z.number()}; const {t} = operation.inputs(inputs); const r = operation.compile(${expr},{inputs}); globalThis.sample = t=>r.ok?operation.execute(r.value,{inputs:{t}}):r`
const entries = {
  root: "import {trajectory} from '@everlight/trajectory'; globalThis.predict = (p,v,t)=>trajectory.predict(p,v,t,[0,-9.80665,0])",
  subpath:
    "import * as trajectory from '@everlight/trajectory/predict'; globalThis.predict = (p,v,t)=>trajectory.predict(p,v,t,[0,-9.80665,0])",
  gait: "import {gait} from '@everlight/locomotion'; globalThis.stance = (g,t)=>gait.stance(g,t)",
  operation:
    "import * as operation from 'everlight-engine/operation'; globalThis.link = (doc,inputs)=>operation.compile(doc,{inputs})",
  wave: sample('operation.math.multiply(2,operation.math.sin(t))'),
  game: "import * as composition from 'everlight-engine/composition'; globalThis.start = doc=>composition.compileGame(doc).create()",
}
if (!baseline)
  Object.assign(entries, {
    time: "import {time} from 'everlight-engine/time'; globalThis.loop = (t,d)=>time.loop(t,d)",
    contact:
      "import {contact} from '@everlight/contact'; globalThis.lockPoint = (s,p)=>contact.lock(s,p)",
    clip: "import {clip} from '@everlight/motion'; globalThis.marker = (id,t)=>clip.marker(id,t)",
    inspect:
      "import {inspect} from '@everlight/motion-inspect'; globalThis.required = (p,k)=>inspect.dependencies(p,k)",
    policy:
      "import {policy} from '@everlight/motion-policy'; globalThis.clampAction = (a,l)=>policy.project(a,l)",
    vector: sample('operation.vector.length(operation.vector.vec2(t,4))'),
    canvas: "import * as canvas from '@everlight/game-ui/canvas'; globalThis.canvas=canvas",
  })
if (!installed && !baseline)
  Object.assign(entries, {
    sampling: entries.time.replace(
      'everlight-engine/time',
      '../../packages/engine/src/chrono/sampling.ts',
    ),
    morph:
      "import {morph} from '@everlight/deformation'; globalThis.target = (...args)=>morph.target(...args)",
    morphFile:
      "import {morph} from '../../packages/deformation/src/morph.ts'; globalThis.target = (...args)=>morph.target(...args)",
  })

const browser = process.argv.includes('--browser')
  ? await (await import('playwright')).chromium.launch({ channel: 'chrome', headless: true })
  : null
try {
  if (browser) console.log('Chrome', browser.version())
  for (const [name, contents] of Object.entries(entries)) {
    const {
      outputFiles: [file],
      metafile,
    } = await bundle(contents)
    const output = Object.values(metafile.outputs)[0]
    assert.equal(output.imports.length, 0)
    const used = Object.entries(output.inputs).filter(([p, v]) => p !== '<stdin>' && v.bytesInOutput > 0)
    console.log(name, ...size(file.contents), Object.keys(metafile.inputs).length - 1, used.length)
    if (process.argv.includes('--details')) console.log(JSON.stringify(metafile))
    if (name === 'subpath')
      assert.ok(
        used.length === 2 &&
          used.every(([p]) => /trajectory\/(src|dist)\/(predict|vector)\.[tj]s$/.test(p)),
      )
    if (!browser) continue
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addScriptTag({ content: file.text })
    if (name === 'wave')
      assert.deepEqual(await page.evaluate(() => globalThis.sample(Math.PI / 2)), { ok: true, value: 2 })
    if (name === 'vector')
      assert.deepEqual(await page.evaluate(() => globalThis.sample(3)), { ok: true, value: 5 })
    if (name === 'contact')
      assert.deepEqual(
        await page.evaluate(() =>
          globalThis.lockPoint(
            { id: 'floor', generation: 1, world: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
            [3, 4, 0],
          ),
        ),
        { id: 'floor', generation: 1, local: [3, 4, 0] },
      )
    if (name === 'clip')
      assert.deepEqual(await page.evaluate(() => globalThis.marker('lift', 0.5)), {
        id: 'lift',
        at: 0.5,
      })
    if (name === 'inspect')
      assert.deepEqual(
        await page.evaluate(() =>
          globalThis.required(
            {
              source: { outputs: { foot: { from: 'end' } } },
              order: ['start', 'unused', 'end'],
              nodes: [
                { id: 'start', inputs: {} },
                { id: 'unused', inputs: {} },
                { id: 'end', inputs: { pose: { ref: { from: 'start' } } } },
              ],
            },
            'foot',
          ),
        ),
        ['start', 'end'],
      )
    if (name === 'policy')
      assert.deepEqual(await page.evaluate(() => globalThis.clampAction([2], [[0, 1]])), {
        controls: [1],
        loss: [1],
      })
    if (name === 'gait')
      assert.deepEqual(
        await page.evaluate(() =>
          [0, 0.5, 1].map((t) =>
            globalThis.stance({ hz: 1, limbs: [{ key: 'foot', offset: 0, duty: 0.5 }] }, t),
          ),
        ),
        [['foot'], [], ['foot']],
      )
    if (name === 'root' || name === 'subpath')
      assert.deepEqual(await page.evaluate(() => globalThis.predict([0, 0, 0], [0, 4, 0], 1)), [
        0,
        4 - 0.5 * 9.80665,
        0,
      ])
    if (name === 'operation')
      assert.equal(await page.evaluate(() => globalThis.link({ op: 'mul', args: [2, 3] }, {}).ok), true)
    if (name === 'game') assert.equal(await page.evaluate(() => typeof globalThis.start), 'function')
    if (name === 'canvas')
      console.log('exports', await page.evaluate(() => Object.keys(globalThis.canvas)))
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser?.close()
}

if (!baseline && !installed) {
  // An intentionally incorrect side-effect annotation, confined to one in-memory build.
  const dir = resolve(cwd, 'packages/rendering/src/features/field')
  const skipOperators = {
    name: 'omit-operators',
    setup(ctx) {
      ctx.onResolve({ filter: /^\.\/operators$/ }, ({ importer }) =>
        importer === resolve(dir, 'evaluate.ts')
          ? { path: resolve(dir, 'operators.ts'), sideEffects: false }
          : undefined,
      )
    },
  }
  for (const skip of [false, true, false]) {
    const { outputFiles, metafile } = await bundle('', {
      stdin: {
        contents:
          "import * as field from './evaluate'; globalThis.answer = field.evaluateField(2)(0,0,0)",
        resolveDir: dir,
      },
      plugins: skip ? [skipOperators] : [],
    })
    const bytes =
      Object.values(metafile.outputs)[0].inputs['packages/rendering/src/features/field/operators.ts']
        ?.bytesInOutput ?? 0
    const context = {}
    const evaluate = () => runInNewContext(outputFiles[0].text, context)
    assert.equal(bytes > 0, !skip)
    if (skip)
      assert.throws(
        evaluate,
        (e) =>
          e.data?.phase === 'validation' &&
          e.data.code === 'render.unknownOperator' &&
          e.data.path.join('.') === 'operators.constant',
      )
    else {
      evaluate()
      assert.equal(context.answer, 2)
    }
    console.log('operators', bytes, skip ? 'render.unknownOperator' : context.answer)
  }
  // Exercise an actual public subpath even on checkouts without the experimental Rapier adapter.
  async function chunks(name, contents, splitting) {
    const { metafile, outputFiles } = await bundle(contents, { format: 'esm', splitting, outdir: 'out' })
    const files = Object.entries(metafile.outputs)
    const reached = new Set([files.find(([, m]) => m.entryPoint === '<stdin>')[0]])
    for (const key of reached) {
      const item = metafile.outputs[key]
      for (const edge of item.imports) {
        assert.ok(!edge.external)
        reached.add(edge.path)
      }
      console.log(
        name,
        key,
        ...size(outputFiles.find((f) => f.path === resolve(cwd, key)).contents),
        item.imports,
      )
    }
    // A bundler can emit orphan chunks. Only count imports reachable from this entry.
    if (name === 'trajectory') assert.equal(reached.size, files.length)
    assert.equal(reached.size > 1, splitting)
  }
  for (const splitting of [false, true]) {
    await chunks(
      'trajectory',
      "globalThis.load = () => import('@everlight/trajectory/predict')",
      splitting,
    )
    if (existsSync(resolve(cwd, 'packages/physics-rapier/package.json')))
      await chunks(
        'physics',
        "import * as physics from '@everlight/physics-rapier'; globalThis.load = physics.load",
        splitting,
      )
  }
}
