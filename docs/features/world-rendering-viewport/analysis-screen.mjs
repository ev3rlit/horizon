// Offline WebGL 2 comparison. esbuild instruments two files in memory only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { readFrame } from '../../../packages/editor/src/rl/spellimals/frame.ts'
import { battleProbe } from './analysis-worker.mjs'

const output = resolve('artifacts/world-rendering-viewport/analysis-01')
const { log, live, terminal } = await battleProbe()
const samples = [live, terminal].map(readFrame)

// Record the real rig inputs and native settings. In the controlled pass only, give
// both paths the spectator camera and eight shells. Do not touch game state or poses.
const instrument = {
  name: 'compare',
  setup(builder) {
    builder.onLoad({ filter: /spellimals\/(herd|viewport)\.ts$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      function insert(anchor, replacement, count = 1) {
        assert.equal(source.split(anchor).length - 1, count, anchor)
        source = source.replaceAll(anchor, replacement)
      }
      if (path.endsWith('/herd.ts')) {
        insert(
          'const p = pose(species[kind], moment)',
          `
          const p = pose(species[kind], moment)
          globalThis.capture.rig.push({kind, size, yaw, at: at.toArray(), moment, look, pose:p})
        `,
        )
        insert(
          'function end(shells: number, ratio: number, shadows: boolean) {',
          `
          function end(shells: number, ratio: number, shadows: boolean) {
            if (globalThis.capture.control) shells = 8
            globalThis.capture.quality = {shells, ratio, shadows}
        `,
        )
      } else {
        insert(
          'const half = T.MathUtils.lerp(overview, closeRange, framing) / zoom',
          'let half = T.MathUtils.lerp(overview, closeRange, framing) / zoom',
        )
        insert(
          'camera.bottom -= lift',
          `
          camera.bottom -= lift
          if (globalThis.capture.control) {
            const angle = .25, tilt = .73
            half = Math.max(5.7, 9.6 / aspect)
            camera.left = -half * aspect
            camera.right = half * aspect
            camera.top = half
            camera.bottom = -half
            const fixed = new T.Vector3(0, .85, 0)
            camera.position.set(Math.sin(angle)*Math.cos(tilt),Math.sin(tilt),Math.cos(angle)*Math.cos(tilt))
              .multiplyScalar(70).add(fixed)
            camera.lookAt(fixed)
          }
        `,
        )
        insert(
          'camera.updateMatrixWorld()',
          `
          camera.updateMatrixWorld()
          globalThis.capture.matrices = [camera.matrixWorld.toArray(), camera.projectionMatrix.toArray()]
          globalThis.capture.output = [width, height, renderer.getPixelRatio(), sun.shadow.mapSize.x, post]
        `,
          2,
        )
      }
      return { contents: source, loader: 'ts' }
    })
  },
}
const bundle = await build({
  stdin: {
    resolveDir: resolve('examples/spellimals'),
    contents: `
      export { createViewport } from './viewport'
      export { openScreen } from './learning/screen'
      export { project } from './learning/frame'
      export { replay, resume, open } from './journey'
      export { habitatFor } from './habitats'
      export { hz } from './gas'
    `,
  },
  globalName: 'game',
  plugins: [instrument],
  loader: { '.glb': 'dataurl', '.jpg': 'dataurl' },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
})

async function compare({ samples, log }) {
  const { open, resume, replay, createViewport, openScreen, project, hz, habitatFor } = window.game
  const surface = () => {
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'width:800px;height:540px;display:block'
    document.body.append(canvas)
    return canvas
  }
  const canvas = surface(),
    spectator = surface(),
    recording = surface()
  const play = await createViewport(canvas, { embedded: true })
  const live = await openScreen(spectator),
    copy = await openScreen(recording)
  const gl = canvas.getContext('webgl2')
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
  const fight = open(replay(log)),
    rebuilt = open(resume(log))
  const habitat = habitatFor(fight.round)
  const render = () =>
    play.render(fight, {
      observation: { mode: 'tactical', adaptive: false, element: 'fire', actor: 0 },
      habitat,
      seconds: fight.frame / hz,
      dt: 1 / hz,
      calm: false,
      after: 0,
      director: false,
    })
  function capture(canvas, draw, control = true) {
    window.capture = { rig: [], control }
    draw()
    const bitmap = document.createElement('canvas')
    bitmap.width = canvas.width
    bitmap.height = canvas.height
    const ctx = bitmap.getContext('2d')
    ctx.drawImage(canvas, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    if (!pixels.some((v, i) => i % 4 !== 3 && v > 0)) throw Error('empty surface')
    return { ...window.capture, pixels, png: bitmap.toDataURL().split(',')[1] }
  }
  function diff(a, b) {
    let changed = 0
    for (let i = 0; i < a.length; i += 4)
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++
    return changed
  }
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const reports = [],
    images = {}
  try {
    let native
    for (const sample of samples) {
      while (fight.frame < sample.frame) {
        if (!fight.tick() || !rebuilt.tick()) throw Error('short replay')
        play.step(fight, habitat)
      }
      const recorded = project(rebuilt)
      if (!native) {
        const a = capture(canvas, render, false)
        const b = capture(spectator, () => live.draw(sample), false)
        native = {
          shells: [a.quality.shells, b.quality.shells],
          sameCamera: equal(a.matrices, b.matrices),
        }
      }
      const a = capture(canvas, render)
      const b = capture(spectator, () => live.draw(sample))
      const c = capture(recording, () => copy.draw(recorded))
      const actors = (r) => r.rig.map(({ kind, look }) => [kind, look.coat])
      const delta = (r, s) =>
        Math.max(...r.rig.flatMap((u, i) => u.at.map((v, j) => Math.abs(v - s.rig[i].at[j]))))
      const mismatch = (key) => a.rig.filter((v, i) => !equal(v[key], b.rig[i][key])).length
      reports.push({
        frame: sample.frame,
        fighters: a.rig.length,
        sameCamera: equal(a.matrices, b.matrices) && equal(b.matrices, c.matrices),
        sameQuality: [b, c].every((r) => equal(a.quality, r.quality) && equal(a.output, r.output)),
        output: a.output,
        quality: a.quality,
        actors: equal(actors(a), actors(b)) && equal(actors(b), actors(c)),
        positions: mismatch('at'),
        distance: [delta(a, b), delta(b, c), delta(a, c)],
        poses: mismatch('pose'),
        looks: mismatch('look'),
        gait: [a, b].map((r) => r.rig.map((u) => u.moment.moving)),
        flash: [a, b].map((r) => r.rig.map((u) => u.look.flash)),
        playVsLive: diff(a.pixels, b.pixels),
        liveVsCopy: diff(b.pixels, c.pixels),
      })
      images[sample.frame + '-play'] = a.png
      images[sample.frame + '-live'] = b.png
      images[sample.frame + '-replay'] = c.png
      if (reports.length === 1) {
        // Counterexample on a disposable, local game copy. Restore before the next tick.
        const unit = fight.fighters[0],
          saved = unit.morphed
        const before = project(fight)
        try {
          unit.morphed = fight.frame + 100
          const altered = capture(canvas, render)
          const base = a.rig[0],
            next = altered.rig[0]
          native.morph = {
            sameFrame: equal(before, project(fight)),
            sizeRatio: next.size / base.size,
            fluff: [base.look.fluff, next.look.fluff],
            changed: diff(a.pixels, altered.pixels),
          }
        } finally {
          unit.morphed = saved
        }
        const restored = capture(canvas, render)
        native.morph.restored = equal(a.rig, restored.rig) && equal(before, project(fight))
        native.morph.residual = diff(a.pixels, restored.pixels)
      }
    }
    return { renderer, native, reports, images }
  } finally {
    fight.dispose()
    rebuilt.dispose()
    play.dispose()
    live.dispose()
    copy.dispose()
  }
}

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 820, height: 1680 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 250))
  })
  await page.route(/^https?:/, (route) => route.abort())
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const { images, ...report } = await page.evaluate(compare, { samples, log })
  const hashes = Object.fromEntries(
    Object.entries(images).map(([name, data]) => [
      name,
      createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex'),
    ]),
  )
  const evidence = JSON.stringify({ chrome: browser.version(), ...report, hashes }, null, 2)
  console.log(evidence)
  assert.deepEqual(errors, [])
  assert(report.native.morph.sameFrame && report.native.morph.restored)
  assert(report.native.morph.changed > 0 && report.native.morph.sizeRatio > 1)
  assert.equal(report.native.morph.residual, 0)
  for (const r of report.reports) {
    assert(r.sameCamera && r.sameQuality && r.actors && r.fighters > 0)
    assert(r.playVsLive > 0)
    assert.equal(r.liveVsCopy, 0)
  }
  await mkdir(output, { recursive: true })
  for (const [name, data] of Object.entries(images))
    await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'))
  await writeFile(join(output, 'screen.json'), evidence + '\n')
} finally {
  await browser.close()
}
