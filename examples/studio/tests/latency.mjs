import { browserTest } from './browser.mjs'
import { mkdir, mkdtemp, cp, symlink, readFile, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

// Test through the compositor. The measured interval includes Playwright, Vite's
// real file watcher, drawing, screenshot readback and PNG transport. It is an
// upper bound on the first visible change, not the monitor's scanout time.
const output = process.env.OUT ?? 'artifacts/latency'
const count = Number(process.env.SAVES ?? 8)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 100)
await mkdir(output, { recursive: true })
const root = await mkdtemp(join(os.tmpdir(), 'everlight-iteration-'))
const viewport = { width: 1240, height: 720 }
const result = {
  os: os.type() + ' ' + os.release() + ' ' + os.arch(),
  cpu: os.cpus()[0].model,
  viewport,
  count,
  warmup: 2,
  frame: 216,
  measurements: {},
}
function changedPixels(a, b) {
  const x = PNG.sync.read(a).data,
    y = PNG.sync.read(b).data
  assert.equal(x.length, y.length)
  let n = 0
  for (let i = 0; i < x.length; i += 4)
    if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 15) n++
  return n
}
try {
  // The developer's sources and active Vite server are never modified.
  for (const path of [
    'package.json',
    'package-lock.json',
    'src',
    'packages/engine/src',
    'packages/game-ui/src',
    'packages/scene/src',
    'tsconfig.json',
    'works',
    'examples/studio',
    'docs/references/terrain.json',
  ])
    await cp(path, join(root, path), { recursive: true })
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'junction')
  const file = join(root, 'examples/studio/worlds/01-boreal.json')
  const ui = join(root, 'examples/studio/app/App.tsx')
  const shader = join(root, 'src/three/shading.ts')
  const main = join(root, 'examples/studio/app/main.tsx')
  const text = (path) => readFile(path, 'utf8')
  const world = JSON.parse(await text(file))
  const uiSource = await text(ui),
    shaderSource = await text(shader)
  Object.assign(world.render, { bloom: 0, terrainCells: 192, resolution: 0.5 })
  await writeFile(file, JSON.stringify(world))
  await writeFile(main, (await text(main)) + '\nObject.assign(window,{studio})\n')
  await browserTest(
    async (browser, url) => {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      const errors = []
      let workers = 0
      page.on('worker', () => workers++)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
          errors.push(m.text().slice(0, 300))
      })
      await page.goto(url + '?world=01-boreal.json&frame=216' + (process.env.GL === '1' ? '&gl' : ''))
      await page.waitForFunction(() => window.studio?.engine.world && !studio.loading)
      await page.locator('canvas').dispatchEvent('wheel', { deltaY: 100 })
      await page.evaluate(() => studio.select('corona'))
      await page.getByRole('button', { name: '환경', exact: true }).click()
      const slider = page.getByRole('slider', { name: '노출', exact: true })
      await slider.waitFor()
      await page.waitForFunction(
        () => studio.canvas.width === Math.round(studio.canvas.clientWidth * 0.5),
      )
      result.browser = browser.version()
      Object.assign(
        result,
        await page.evaluate(async () => {
          await document.fonts.ready
          await studio.renderer.submitted()
          window.kept = studio
          return {
            device: studio.renderer.device,
            render: studio.document.render,
            width: studio.canvas.width,
            height: studio.canvas.height,
          }
        }),
      )
      const state = () =>
        page.evaluate(() => ({
          sameHost: window.studio === window.kept,
          pose: studio.pose,
          frame: studio.frameNumber,
          selection: studio.selection,
          free: !!studio.engine.manual,
          error: studio.error,
          loading: studio.loading,
        }))
      const before = await state()
      assert.ok(
        before.free &&
          before.sameHost &&
          before.selection === 'corona' &&
          before.frame === 216 &&
          !before.error,
      )
      const bounds = await page.locator('canvas').boundingBox()
      const clip = {
        x: Math.floor(bounds.x + bounds.width / 2 - 100),
        y: Math.floor(bounds.y + bounds.height / 2 - 60),
        width: 200,
        height: 120,
      }
      const logo = await page.locator('.logo').boundingBox()
      assert.ok(logo.width > 60)
      const changes = {
        parameter: async (i) => slider.fill(i % 2 ? '1.4' : '0.45'),
        world: async (i) => {
          world.environment.haze = i % 2 ? 0.25 : 2.4
          await writeFile(file, JSON.stringify(world, null, 2))
        },
        ui: async (i) =>
          writeFile(
            ui,
            uiSource.replace('EVERLIGHT <b>ENGINE', i % 2 ? 'EVERLIGHT <b>STUDIO' : 'EVERLIGHT <b>EDITOR'),
          ),
        shader: async (i) =>
          writeFile(
            shader,
            shaderSource.replace(
              'const falloff = float(1)',
              'const falloff = float(' + (i % 2 ? '0.96' : '0.47') + ')',
            ) +
              '\n// Revision ' +
              i +
              '\n',
          ),
      }
      for (const [name, change] of Object.entries(changes)) {
        const pixels = () => page.screenshot({ clip: name === 'ui' ? logo : clip })
        let previous = await pixels()
        const edits = []
        for (let i = 0; i < count + result.warmup; i++) {
          const start = performance.now()
          await change(i)
          let elapsed,
            current,
            diff,
            tries = 0
          do {
            current = await pixels()
            elapsed = performance.now() - start
            diff = changedPixels(previous, current)
            tries++
            assert.deepEqual(errors, [])
            if (elapsed > 18000)
              assert.fail(name + ' did not change the visible pixels: ' + JSON.stringify(await state()))
          } while (diff < (name === 'ui' ? 32 : 400))
          const resources = await page.evaluate(() => {
            const { textures, geometries, renderTargets, uniformBuffers } = studio.renderer.memory
            return { textures, geometries, renderTargets, uniformBuffers }
          })
          edits.push({ ms: Math.round(elapsed * 10) / 10, pixels: diff, tries, resources })
          previous = current
          assert.deepEqual(await state(), before)
        }
        if (name === 'shader') {
          const stable = edits.slice(result.warmup)
          for (const { resources } of stable)
            assert.deepEqual(
              resources,
              stable[0].resources,
              'Shader hot reload increased live resource counts after warmup',
            )
        }
        const t = edits
          .slice(result.warmup)
          .map((e) => e.ms)
          .sort((a, b) => a - b)
        const p = (q) => t[Math.ceil(q * count) - 1]
        result.measurements[name] = { p50: p(0.5), p95: p(0.95), edits }
        console.log(name, 'p50', p(0.5), 'p95', p(0.95), 'ms')
      }
      result.workers = workers
      assert.equal(workers, 1, 'Only the initial load needs a worker')
      assert.deepEqual(errors, [])
      await page.evaluate(() => studio.dispose())
      await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n')
    },
    [{ name: 'real-save' }],
    root,
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
