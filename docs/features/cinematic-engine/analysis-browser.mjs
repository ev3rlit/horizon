// From the repository root: node --import tsx docs/features/cinematic-engine/analysis-browser.mjs
// One real view, then the unchanged player. No substitution of clocks, media or device APIs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { withGpuLock, within } from '../../../packages/rendering/tools/gpu-guard.ts'

const root = resolve('examples/passage')
const dir = resolve('artifacts/cinematic-engine-01', new Date().toISOString().replaceAll(':', '-'))
const git = (...args) =>
  execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8' }).trimEnd()
const inputs = () => {
  const paths = git(
    'ls-files',
    '-co',
    '--exclude-standard',
    '--',
    'examples/passage',
    'examples/rendering/tsconfig.joint.json',
    'packages/rendering/src',
    'packages/engine/src',
    'packages/articulation/src',
    'packages/contact/src',
    'packages/pose/src',
    'packages/skinning/src',
    'packages/trajectory/src',
    'package-lock.json',
  ).split('\n')
  return Object.fromEntries(
    paths
      .filter((p) => /\.(ts|wgsl|html|css|wav|json)$/.test(p))
      .sort()
      .map((p) => [p, createHash('sha256').update(readFileSync(p)).digest('hex')]),
  )
}
const save = (name, value) => writeFileSync(resolve(dir, name), JSON.stringify(value, null, 2) + '\n')

// Vite applies the same aliases, asset imports and compiler as the example to this extra entry.
const probe = `
import {createRenderer} from '@everlight/rendering/host'
import {createWebGPUDevice} from '@everlight/rendering/webgpu'
import {createWebGL2Device} from '@everlight/rendering/webgl2'
import {production, plan, world} from '/scene.ts'
import {fromRelief} from '/terrain.ts'
import {startJourney} from '/vehicle.ts'

export async function open(api) {
  const canvas = document.querySelector('canvas')
  const observations = []
  const make = api === 'webgpu' ? createWebGPUDevice : createWebGL2Device
  const device = await make({canvas, onTiming({frame, gpu, missing}) {
    observations.push({frame, gpu, missing})
  }})
  const film = production()
  const renderer = createRenderer({device, modules:[film.module]})
  const view = await renderer.view({id:'intro',document:plan,world,camera:film.lens(96),size:[696,300]})
  view.render({time:96,delta:0})
  const ground = fromRelief(await view.capture('relief'))
  film.survey(ground)
  await device.idle()
  let last = 96
  window.draw = async (time, walking) => {
    const previous = view.inspect()
    const before = previous.frame
    let camera, request
    await film.drawAt({
      update(input) { camera = input.camera; return view.update(input) },
      render(input) { request = input; return view.render(input) }
    }, last, time, walking ? startJourney(ground) : undefined)
    await device.idle()
    const report = view.inspect()
    const row = {last, request, walking, camera, before, frame:report.frame,
      submitted:report.execution.submitted-previous.execution.submitted,
      adopted:report.execution.adopted-previous.execution.adopted,
      passes:report.passes.filter(p=>p.state==='ran').map(p=>p.pass), world:[report.world,world.revision]}
    last = time
    return row
  }
  window.finish = async () => {
    await device.idle()
    const out = {observations, language:device.language}
    renderer.dispose()
    device.dispose()
    return out
  }
}
`
async function adapter(page, api) {
  const info = await page.locator('canvas').evaluate((canvas, backend) => {
    const size = [canvas.width, canvas.height]
    if (backend === 'webgpu') {
      const d = canvas.getContext('webgpu').getConfiguration().device
      const { vendor, architecture, description, isFallbackAdapter } = d.adapterInfo
      return {
        size,
        vendor,
        architecture,
        description,
        isFallbackAdapter,
        timer: d.features.has('timestamp-query'),
      }
    }
    const gl = canvas.getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      size,
      description: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
    }
  }, api)
  assert.ok(info.vendor || info.description)
  assert.ok(!info.isFallbackAdapter && !/swiftshader|llvmpipe|software/i.test(info.description))
  return info
}
async function exact(page, api, url, report) {
  await page.route('**/probe.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><body style="margin:0"><canvas></canvas></body>',
    }),
  )
  await page.goto(url + 'probe.html')
  await page.evaluate(async (a) => (await import('/probe-01.js')).open(a), api)
  report.adapter = await adapter(page, api)
  const rows = (report.frames = [])
  for (const [name, time] of [
    ['before45', 45 - 1 / 60],
    ['cut45', 45],
    ['before108', 108 - 1 / 60],
    ['through108', 108],
    ['rewind', 107],
    ['seek108', 108],
    ['repeat108', 108],
    ['shortSeek', 108.1],
    ['beforeEnd', 120 - 1 / 60],
    ['end', 120],
    ['handoff', 120],
  ]) {
    const row = await page.evaluate(([at, walk]) => window.draw(at, walk), [time, name === 'handoff'])
    rows.push({ name, ...row })
    assert.equal(row.request.time, time)
    assert.equal(row.frame, row.before + 1)
    assert.equal(row.submitted, 1)
    assert.equal(row.adopted, 1)
    assert.ok(row.passes.length > 0)
    if (['before45', 'cut45', 'through108', 'seek108', 'repeat108', 'end', 'handoff'].includes(name)) {
      await page.screenshot({ path: resolve(dir, api + '-' + name + '.png') })
    }
  }
  report.timing = await page.evaluate(() => window.finish())
  console.log(
    api,
    report.adapter,
    rows.map((r) => [r.name, r.frame, r.request.cut]),
    report.timing,
  )
}
async function player(page, api, url, report) {
  await page.goto(url + '?width=696&time=119&api=' + api)
  await page.waitForSelector('canvas[data-api], #retry:not([hidden])', { timeout: 55000 })
  const canvas = page.locator('canvas')
  assert.equal(await canvas.getAttribute('data-api'), api, await page.locator('#status').textContent())
  report.adapter = await adapter(page, api)
  const state = () => canvas.evaluate((c) => ({ ...c.dataset }))
  report.ready = await state()
  await page.click('#toggle')
  await page.waitForSelector('canvas[data-mode="walk"][data-vehicle="foot"]')
  report.firstFoot = await state()
  await page.keyboard.down('w')
  await page.waitForFunction(() => +document.querySelector('canvas').dataset.steps >= 2)
  await page.keyboard.up('w')
  report.walk = await state()
  await page.keyboard.press('r')
  await page.waitForFunction(() => +document.querySelector('canvas').dataset.steps === 0)
  await canvas.evaluate((c) => {
    window.phases = [c.dataset.vehicle]
    new MutationObserver(() => {
      if (c.dataset.vehicle !== window.phases.at(-1)) window.phases.push(c.dataset.vehicle)
    }).observe(c, { attributes: true, attributeFilter: ['data-vehicle'] })
  })
  await page.keyboard.press('e')
  await page.waitForSelector('canvas[data-vehicle="ride"]')
  report.phases = await page.evaluate(() => window.phases)
  await page.keyboard.down('w')
  await page.waitForFunction(() => +document.querySelector('canvas').dataset.speed > 4)
  await page.keyboard.up('w')
  report.ride = await state()
  assert.deepEqual(report.phases, ['foot', 'approach', 'mount', 'ride'])
  assert.ok(Number(report.ride.speed) > 4)
  await page.screenshot({ path: resolve(dir, api + '-ride.png') })
  console.log(api, report.phases, report.ride.speed)
}
await withGpuLock(async () => {
  mkdirSync(dir, { recursive: true })
  console.log(dir)
  const before = inputs()
  save('inputs.json', before)
  const report = {
    head: git('rev-parse', 'HEAD'),
    node: process.version,
    changes: git(
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'examples/passage',
      'packages/rendering/src',
    ),
    runs: [],
  }
  const server = await createServer({
    root,
    cacheDir: resolve(dir, 'cache'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    plugins: [
      {
        name: 'analysis-only',
        resolveId(id) {
          if (id === '/probe-01.js') return id
        },
        load(id) {
          if (id === '/probe-01.js') return probe
        },
      },
    ],
  })
  try {
    await server.listen()
    const url = server.resolvedUrls.local[0]
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      args: ['--enable-gpu'],
    })
    try {
      report.browser = browser.version()
      for (const api of ['webgpu', 'webgl2'])
        for (const run of [exact, player]) {
          const page = await browser.newPage({ viewport: { width: 696, height: 300 } })
          page.setDefaultTimeout(20000)
          const part = { api, task: run.name, errors: [] }
          report.runs.push(part)
          page.on('pageerror', (err) => part.errors.push(err.message))
          page.on('console', (msg) => {
            if (msg.type() === 'error') part.errors.push(msg.text())
          })
          try {
            await within(api + ' ' + run.name, 90000, () => run(page, api, url, part))
          } catch (error) {
            part.errors.push(String(error))
            console.error(api, run.name, error)
          } finally {
            await page.close()
            save('observations.json', report)
          }
          if (part.errors.length) process.exitCode = 1
        }
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
    const after = inputs()
    report.changedInputs = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (p) => before[p] !== after[p],
    )
    save('observations.json', report)
    assert.deepEqual(report.changedInputs, [])
  }
})
