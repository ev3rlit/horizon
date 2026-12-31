import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

// Only the import changes within each pair. Expose a callable value to prevent
// the bundler from deleting an unused probe or folding the fixed test vector.
export const pairs = [
  [
    '@everlight/trajectory',
    'predict',
    'trajectory',
    'predict',
    [[0, 0, 0], [0, 4, 0], 1, [0, -6, 0]],
    [0, 1, 0],
  ],
  ['everlight-engine/time', 'interval', 'time', 'loop', [-0.25, 1], 0.75],
  [
    '@everlight/locomotion',
    'gait',
    'gait',
    'stance',
    [{ hz: 1, limbs: [{ key: 'foot', offset: 0, duty: 0.5 }] }, 0],
    ['foot'],
  ],
  [
    '@everlight/motion',
    'markers',
    'clip',
    'event',
    [
      {
        duration: 1,
        channels: {},
        markers: [
          { id: 'a', at: 0 },
          { id: 'b', at: 1 },
        ],
      },
      1,
      0,
    ],
    [{ id: 'a', at: 0 }],
  ],
  [
    '@everlight/motion-inspect',
    'trace',
    'inspect',
    'dependencies',
    [
      {
        source: { outputs: { foot: { from: 'end' } } },
        nodes: [
          { id: 'start', inputs: {} },
          { id: 'end', inputs: { pose: { ref: { from: 'start' } } } },
        ],
        order: ['start', 'unused', 'end'],
      },
      'foot',
    ],
    ['start', 'end'],
  ],
  [
    '@everlight/motion-policy',
    'numeric',
    'policy',
    'project',
    [[2], [[0, 1]]],
    { controls: [1], loss: [1] },
  ],
]

async function consumer(dir) {
  const tmp = await mkdtemp(join(dir, 'paths-'))
  try {
    const suite = await readFile(new URL('../tests/tree-shaking-paths.test.ts', import.meta.url), 'utf8')
    const file = join(tmp, 'consumer.mts')
    const checks = `
if (false) {
  // @ts-expect-error The gait path does not expose contact or trajectory helpers.
  gait.step()
  // @ts-expect-error Implementation paths are not public package entries.
  await import('@everlight/locomotion/dist/gait.js')
}
for (const id of ['@everlight/trajectory/dist/predict.js','@everlight/locomotion/dist/gait.js','everlight-engine/dist/core/chrono/interval.js']) {
  await assert.rejects(import(id), {code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
}
`
    await writeFile(file, suite + checks)
    const tsc = resolve(import.meta.dirname, '../node_modules/.bin/tsc')
    for (const resolution of ['NodeNext', 'Bundler']) {
      execFileSync(
        tsc,
        [
          '--ignoreConfig',
          '--strict',
          '--skipLibCheck',
          'false',
          '--noEmit',
          '--types',
          'node',
          '--target',
          'es2023',
          '--module',
          resolution === 'Bundler' ? 'ESNext' : 'NodeNext',
          '--moduleResolution',
          resolution,
          file,
        ],
        { cwd: dir, stdio: 'inherit' },
      )
    }
    execFileSync(process.execPath, ['--test', file], { cwd: dir, stdio: 'inherit' })
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function localDocument(page) {
  // A blob module worker needs a non-opaque origin. No request reaches a web server.
  await page.route('http://127.0.0.1/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Worker test</title>' }),
  )
  await page.goto('http://127.0.0.1/')
}

async function inWorker(page, source, input, deployment) {
  return page.evaluate(
    async ({ source, input, deployment }) => {
      const module = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      const entry = deployment && module(deployment)
      const program = entry ? 'import { execute } from ' + JSON.stringify(entry) + ';' + source : source
      const url = module(program)
      const worker = new Worker(url, { type: 'module', name: 'everlight-cpu-7' })
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Error('Worker timed out')), 30000)
          worker.onerror = (event) => reject(Error(event.message))
          worker.onmessageerror = () => reject(Error('Invalid worker response'))
          worker.onmessage = ({ data }) => resolve(data)
          worker.postMessage(input)
        })
      } finally {
        clearTimeout(timer)
        worker.terminate()
        URL.revokeObjectURL(url)
        if (entry) URL.revokeObjectURL(entry)
      }
    },
    { source, input, deployment },
  )
}

// Import the emitted ESM unmodified in a worker realm, separate from the bundler and the page.
export async function workerExecution(browser, deployment, input) {
  const page = await browser.newPage()
  try {
    await localDocument(page)
    return await inWorker(
      page,
      'self.onmessage=({data})=>self.postMessage({result:execute(...data),platform:self.fixturePlatform,init:self.fixtureCount})',
      input,
      deployment,
    )
  } finally {
    await page.close()
  }
}

async function compile(dir, code, worker = false) {
  const built = await build({
    absWorkingDir: dir,
    stdin: { contents: code, resolveDir: dir },
    platform: 'browser',
    target: 'es2021',
    format: worker ? 'esm' : 'iife',
    ...(worker && { conditions: ['worker', 'browser'] }),
    write: false,
    bundle: true,
    tsconfigRaw: {},
    minify: true,
    treeShaking: true,
    metafile: true,
  })
  assert.equal(built.outputFiles.length, 1)
  const [file] = built.outputFiles
  const [out] = Object.values(built.metafile.outputs)
  assert.deepEqual(out.imports, [])
  const files = Object.entries(out.inputs)
    .filter(([id, row]) => id !== '<stdin>' && row.bytesInOutput > 0)
    .map(([id]) => id)
  assert.ok(files.length && files.every((id) => id.startsWith('node_modules/')), files.join('\n'))
  return { file, files }
}

async function bundle(dir, browser, code, args, expected) {
  const { file, files } = await compile(dir, code)
  if (browser) {
    const page = await browser.newPage()
    try {
      await localDocument(page)
      await page.addScriptTag({ content: file.text })
      assert.deepEqual(await page.evaluate((data) => globalThis.sample(...data), args), expected)
      const worker = await compile(
        dir,
        code + ';self.onmessage=e=>self.postMessage(self.sample(...e.data))',
        true,
      )
      assert.deepEqual(await inWorker(page, worker.file.text, args), expected)
    } finally {
      await page.close()
    }
  }
  return { js: file.contents.length, gzip9: gzipSync(file.contents, { level: 9 }).length, files }
}

/** Exercise the actual side-effect entry as a dedicated module worker, without a wrapper. */
async function worldWorker(dir, browser) {
  const { file, files } = await compile(dir, "import 'everlight-engine/worlds/web-worker'", true)
  assert.ok(files.includes('node_modules/everlight-engine/dist/core/worlds/web-worker.js'))
  const source = `
import {game, entity, component, when, event, increment} from 'everlight-engine/composition'
import {compileWorlds} from 'everlight-engine/worlds'
const counter = game(entity('Meter', component('n', 1), when(event('add'), increment('n', 2))))
const plan = compileWorlds({version: 1, definitions: [{id: 'test', game: counter}]})
const world = plan.create()
try {
  const instance = world.instantiate('test', 'main')
  world.start(instance)
  const saved = world.snapshot(instance)
  const replay = {steps: 1, inputs: [{step: 0, event: 'add'}]}
  console.log(JSON.stringify({ir: plan.ir, saved, replay}))
} finally {
  world.close()
}
`
  const job = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd: dir,
      encoding: 'utf8',
    }),
  )
  const page = await browser.newPage()
  try {
    await localDocument(page)
    const reply = await inWorker(page, file.text, job)
    assert.equal(reply.ok, true, JSON.stringify(reply.error))
    assert.equal(reply.value.thread, 7)
    assert.equal(reply.value.result.inspection.values['Meter.n'], 3)
  } finally {
    await page.close()
  }
}

export function pathEntry([pkg, subpath, domain, fn], mode) {
  const spec =
    mode === 'root'
      ? 'import {' + domain + '} from ' + JSON.stringify(pkg)
      : 'import * as ' + domain + ' from ' + JSON.stringify(pkg + '/' + subpath)
  return spec + ';globalThis.sample=(...args)=>' + domain + '.' + fn + '(...args)'
}

export function checkPath([pkg, subpath, , fn], { root, leaf }, baselineGait) {
  const allowed = [
    pkg + '/dist/' + subpath + '.js',
    ...(fn === 'predict' ? ['@everlight/trajectory/dist/vector.js'] : []),
    ...(fn === 'project' ? ['@everlight/motion-policy/dist/kernels.js'] : []),
  ]
  // Value imports must stay inside the feature and its explicit validation boundary.
  for (const file of leaf.files) {
    const rel = file.slice('node_modules/'.length)
    if (allowed.includes(rel)) continue
    if (['stance', 'loop', 'event'].includes(fn)) {
      if (rel.startsWith('zod/')) continue
      if (
        /^everlight-engine\/dist\/core\/(chrono\/interval(-validation)?|identifier|declarations|result|diagnostic-page)\.js$/.test(
          rel,
        )
      )
        continue
    }
    assert.fail(fn + ' unexpectedly ships ' + file)
  }
  if (fn === 'predict') assert.equal(leaf.files.length, 2)
  if (fn === 'stance') {
    for (const metric of ['js', 'gzip9']) {
      const cap = Math.min(root[metric], (baselineGait ?? root)[metric])
      assert.ok(leaf[metric] <= cap / 4, `gait ${metric} exceeds 25% of ${cap} bytes`)
    }
  }
}

/** Compare installed entry points and exercise them in the supplied browser. */
export async function paths(dir, browser, baselineGait) {
  dir = await realpath(dir)
  await consumer(dir)
  if (browser) await worldWorker(dir, browser)
  const sizes = {}
  for (const pair of pairs) {
    const [, , , fn, args, expected] = pair
    const root = await bundle(dir, browser, pathEntry(pair, 'root'), args, expected)
    const leaf = await bundle(dir, browser, pathEntry(pair, 'leaf'), args, expected)
    checkPath(pair, { root, leaf }, baselineGait)
    sizes[fn] = { root, leaf }
  }
  return sizes
}
