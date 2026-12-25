import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
import assert from 'node:assert/strict'
const address = { port: 5282, host: '127.0.0.1', strictPort: true }
const outDir = process.env.MERIDIAN_DIST
const offline = process.env.MERIDIAN_FILE
const server = offline
  ? null
  : outDir
    ? await preview({ build: { outDir }, preview: address })
    : await createServer({
        configFile: 'examples/studio/vite.config.ts',
        server: { ...address, hmr: false },
      })
if (server && !outDir) await server.listen()
const b = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const width = Number(process.env.WIDTH) || 1280
  const p = await b.newPage({ viewport: { width, height: Math.round((width * 9) / 16) } })
  const scripts = []
  const textures = []
  p.on('request', (req) => {
    if (req.resourceType() === 'script') scripts.push(new URL(req.url()).pathname)
    if (req.resourceType() === 'image' && !req.url().startsWith('data:'))
      textures.push(new URL(req.url()).pathname)
  })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
      console.log(m.text().slice(0, 450))
    }
  })
  const url =
    (offline ? pathToFileURL(offline).href : 'http://127.0.0.1:5282/examples/studio/meridian.html') + '?qa&clean'
  await p.goto(url)
  if (offline) assert.deepEqual(scripts, [])
  await p.waitForFunction(() => document.querySelector('canvas').dataset.state, undefined, {
    timeout: 8000,
  })
  const state = () => p.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  console.log(await state(), scripts)
  await p.waitForFunction(
    () => JSON.parse(document.querySelector('canvas').dataset.state).completedFaces >= 42,
  )
  const initialState = await state()
  assert(initialState.submitted <= initialState.triangles && initialState.terrainSubmitted > 0)
  assert(initialState.terrainSubmitted < 150000)
  assert(initialState.time >= 0)
  assert(!scripts.some((url) => url.includes('three')))
  if (offline) assert.deepEqual(textures, [])
  else if (outDir) {
    // The DSL and simulation are shared with Studio and Player. The only
    // additional asset module contains the two shared desert texture URLs.
    assert(scripts.every((url) => /^\/assets\/(meridian|modulepreload-polyfill|simulation|dsl|clay)-[\w-]+\.js$/.test(url)))
    assert.deepEqual(textures.map((url) => /^\/assets\/(sand|clay)-[\w-]+\.jpg$/.exec(url)?.[1]).sort(),['clay','sand'])
  }
  for (const view of process.env.VIEWS || '123456789') {
    await p.keyboard.press(view)
    await p.waitForTimeout(360)
    await p.screenshot({ path: '/tmp/meridian-' + view + '.jpg', quality: 94 })
  }
  await p.keyboard.press('1')
  await p.mouse.move(300, 300)
  await p.mouse.down()
  await p.mouse.move(500, 390)
  await p.mouse.up()
  await p.keyboard.down('w')
  await p.waitForTimeout(1050)
  console.log(
    await p.evaluate(async () => {
      const times = []
      for (let i = 0; i < 100; i++) times.push(await new Promise(requestAnimationFrame))
      const delta = times
        .slice(1)
        .map((v, i) => v - times[i])
        .sort((a, b) => a - b)
      const samples = (window.meridianSamples ?? []).slice(-95)
      return {
        frameMs: [delta[49], delta[94]],
        gpuP95Ms: samples.map((row) => row.at(-1)).sort((a, b) => a - b)[
          Math.ceil(0.95 * samples.length) - 1
        ],
        cpuMs: window.meridianCpu.slice(-99).sort((a, b) => a - b)[49],
        gpuSpanMs: samples.map((row) => row.at(-1)).sort((a, b) => a - b)[
          Math.floor(samples.length * 0.5)
        ],
        passesMs: Array.from(
          { length: samples.length ? samples[0].length - 1 : 0 },
          (_, j) => samples.map((row) => row[j]).sort((a, b) => a - b)[Math.floor(samples.length * 0.5)],
        ),
        samples: samples.length,
      }
    }),
  )
  await p.keyboard.up('w')
  const s = await state()
  console.log(s)
  assert(s.z > 0 && s.foot && s.yaw > 0 && s.audio === 'running' && s.rms > 0)
  await p.keyboard.press('m')
  await p.waitForTimeout(200)
  assert.equal((await state()).rms, 0)
  await p.keyboard.press('m')
  await p.keyboard.press('h')
  assert.match(await p.locator('aside').innerText(), /계단/)
  await p.keyboard.press('h')
  await p.keyboard.press('f')
  await p.keyboard.down('e')
  await p.waitForTimeout(250)
  await p.keyboard.up('e')
  assert((await state()).h > 0)
  await p.keyboard.press('f')
  await p.waitForTimeout(100)
  assert.equal((await state()).fly, false)
  await p.keyboard.press('c')
  await p.waitForTimeout(230)
  const during = await state()
  assert(during.tour && during.x >= 0 && during.x < 2.7)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(100)
  assert.equal((await state()).tour, false)
  await p.keyboard.press('7')
  if (!process.env.SHORT) {
    await p.keyboard.down('Shift')
    await p.keyboard.down('w')
    const reach = async (z, up) =>
      p.waitForFunction(
        ([z, up]) => {
          const v = JSON.parse(document.querySelector('canvas').dataset.state)
          return up ? v.z >= z : v.z <= z
        },
        [z, up],
        { timeout: 12000 },
      )
    await reach(89, true)
    await p.keyboard.up('w')
    assert.equal((await state()).h, 22)
    await p.keyboard.down('s')
    await reach(41, false)
    await p.keyboard.up('s')
    await p.keyboard.up('Shift')
    assert.equal((await state()).h, 0)
    console.log('Stairs up and down passed')
  }
  await p.keyboard.press('1')
  await p.keyboard.down('s')
  await p.waitForTimeout(1700)
  await p.keyboard.up('s')
  await p.mouse.move(300, 200)
  await p.mouse.down()
  await p.mouse.move(300, 656)
  await p.mouse.up()
  await p.waitForTimeout(300)
  await p.screenshot({ path: '/tmp/meridian-sand.jpg', quality: 96 })
  await p.setViewportSize({ width: 420, height: 860 })
  await p.keyboard.press('1')
  await p.waitForTimeout(250)
  await p.screenshot({ path: '/tmp/meridian-mobile.jpg' })
  if (!process.env.SHORT) {
    await p.setViewportSize({ width, height: Math.round((width * 9) / 16) })
    await p.goto(url + '&originalCamera')
    await p.waitForFunction(
      () => Number(JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames) > 16,
    )
    const initial = await state()
    assert.deepEqual([initial.x, initial.h, initial.z, initial.yaw, initial.pitch], [0, 0, 0, 0, 0.28])
    await p.screenshot({ path: '/tmp/meridian-matched.jpg', quality: 94 })
  }
  for (const [times, name, view] of [
    [process.env.SOLAR, 'time', '1'],
    [process.env.ORBIT, 'orbit', '5'],
  ]) {
    if (!times) continue
    await p.setViewportSize({ width, height: Math.round((width * 9) / 16) })
    for (const seconds of times.split(',')) {
      assert(/^[0-9]+$/.test(seconds))
      await p.goto(url + '&view=' + view + '&seconds=' + seconds)
      await p.waitForFunction(
        () => Number(JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames) > 16,
      )
      await p.screenshot({ path: '/tmp/meridian-' + name + seconds + '.jpg', quality: 94 })
    }
  }
  if (process.env.DETAIL) {
    await p.setViewportSize({ width, height: Math.round((width * 9) / 16) })
    for (const subject of process.env.DETAIL.split(',')) {
      assert(/^[a-z]+$/.test(subject))
      await p.goto(url + '&detail=' + subject)
      await p.waitForFunction(
        () => Number(JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames) > 16,
      )
      await p.screenshot({ path: '/tmp/meridian-' + subject + '.jpg', quality: 96 })
      if (subject === 'spit') {
        const start = await state()
        await p.keyboard.down('w')
        const crossing = await p.evaluate(async () => {
          const states = []
          for (let j = 0; j < 300; j++) {
            await new Promise(requestAnimationFrame)
            const s = JSON.parse(document.querySelector('canvas').dataset.state)
            states.push([s.z, s.h])
            if (s.z >= 400) break
          }
          return states
        })
        await p.keyboard.up('w')
        const peak = Math.max(...crossing.map((v) => v[1]))
        assert(start.h === 0 && crossing.at(-1)[0] >= 400)
        assert(peak > 0.34 && peak < 0.52)
        assert((await state()).foot > start.foot)
        for (let i = 1; i < crossing.length; i++) {
          const dz = crossing[i][0] - crossing[i - 1][0]
          assert(Math.abs(crossing[i][1] - crossing[i - 1][1]) < 1.27 * dz + 0.001)
        }
        console.log('Walked across windrow', { peak, frames: crossing.length })
      }
      if (subject === 'shadow') {
        const before = await state()
        await p.keyboard.down('w')
        await p.waitForTimeout(490)
        await p.screenshot({ path: '/tmp/meridian-stride.jpg', quality: 96 })
        await p.keyboard.up('w')
        assert((await state()).foot > before.foot)
        await p.keyboard.press('f')
        await p.waitForTimeout(300)
        assert((await state()).fly)
        await p.screenshot({ path: '/tmp/meridian-air.jpg', quality: 96 })
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await b.close()
  await server?.close()
}
