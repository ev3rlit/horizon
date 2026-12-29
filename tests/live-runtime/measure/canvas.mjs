import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { withWorkspace } from '../model-browser.mjs'
import { recordViewport } from '../record.mjs'
import {
  talusAssembly,
  talusBars,
  talusProject,
} from '../../../examples/procedural-modeling/pickup/authoring.ts'
import {
  now,
  build,
  hash,
  root,
  observeChanges,
  cli,
  save,
  verifyReleased,
  percentile,
  changeId,
  sampleSeries,
  unused,
} from './common.mjs'

const series = sampleSeries(process.argv[2] ?? 'baseline')
const headed = process.env.LIVE_HEADED === '1'
const count = Number(process.env.LIVE_RUNS ?? 6)
const first = Number(process.env.LIVE_FIRST ?? 1)
const base = process.env.LIVE_TRIAL_DIR ?? root + '/' + series
const sha256 = await hash(build)
const edits = [
  'chassis',
  'cab',
  'body',
  ...Array.from({ length: 30 }, (_, i) => 2070 - 10 * i),
  'finish',
  'bars',
]
async function trial(api, n) {
  const trace = observeChanges()
  const name = api + '-' + n
  const dir = 'artifacts/live/04/' + series + '/' + name
  await unused(base + '/' + name + '.json')
  await unused(dir + '/frames/frames.json')
  const ac = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
  assert.match(ac, /AC Power/)
  let host, report
  const start = now()
  await withWorkspace(
    'canvas',
    api,
    async (ctx) => {
      host = ctx.host
      const { page, shown, read, target, source, browser } = ctx
      const firstFrame = await shown(null)
      assert.deepEqual([firstFrame.width, firstFrame.height], [1920, 1080])
      assert.equal(browser.version(), '159.0.8154.113')
      const deviceReady = now() - start
      await page.waitForSelector('canvas[data-phase="settled"]')
      await page.bringToFront()
      const focus = await page.context().newCDPSession(page)
      await focus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
      const clock = await page.evaluate(
        async (url) => {
          const { screenClock } = await import(url)
          const clock = await screenClock()
          window.changes = []
          for (const event of ['blur', 'visibilitychange'])
            addEventListener(event, () =>
              window.changes.push([event, document.visibilityState, performance.now()]),
            )
          return {
            ...clock,
            focus: document.hasFocus(),
            visible: !document.hidden,
            timeOrigin: performance.timeOrigin,
          }
        },
        '/@fs/' + resolve('examples/procedural-modeling/rally/observation.ts'),
      )
      assert(clock.focus && clock.visible, JSON.stringify(clock))
      assert.equal(clock.hz, 60)
      assert.equal(clock.scale, 1)
      console.log(name, firstFrame.adapter, clock.hz, 'Hz, viewport ready', Math.round(deviceReady))
      const record = await recordViewport(page, dir)
      const rows = []
      for (const [index, input] of edits.entries()) {
        const structural = typeof input === 'string'
        const change = !structural
          ? { values: { bedLength: input } }
          : input === 'chassis'
            ? { open: talusProject('chassis') }
            : {
                source:
                  input === 'bars' ? talusBars(await source()) : talusAssembly(await source(), input),
              }
        const beginning = trace.changes.length
        const result = await cli(host.file, 'apply', {
          target,
          changeId: changeId(index + 1),
          baseRevision: index === 0 ? null : index - 1,
          ...change,
        })
        assert.equal(result.value.revision, index)
        const data = await shown(index)
        const state = await read()
        const [view] = state.views
        const { device, frame, revision, inputVersion, phase } = view
        assert.deepEqual(
          [revision, inputVersion, device, frame, phase],
          [index, index + 1, 1, +data.frame, 'confirmed'],
        )
        const expected = {
          chassis: [5, 67],
          cab: [11, 104],
          body: [16, 122],
          finish: [26, 198],
          bars: [27, 200],
        }[input] ?? [16, 122]
        assert.deepEqual([+data.groups, state.placements], expected)
        const bed = structural ? (index < 3 ? 2080 : 1780) : input
        assert.deepEqual([+data.bed, state.values.bedLength, state.observed.rear], [bed, bed, bed + 170])
        if (input === 'bars') {
          assert.deepEqual(
            state.observed.bars.map((row) => row.z),
            [1500, 2580],
          )
          assert.equal(state.observed.bars[0].mesh, state.observed.bars[1].mesh)
        }
        const pair = trace.changes.slice(beginning)
        assert.equal(pair.length, 2, JSON.stringify(pair))
        const [edit, ack] = pair
        assert.equal(edit.order, result.value.order)
        assert.equal(edit.transport, 'http')
        assert.equal(ack.transport, 'ws')
        assert.equal(ack.order, edit.order + 1)
        assert(edit.committed <= ack.received && ack.received <= ack.committed)
        const display = ack.committed - edit.received
        const evidence = await page.evaluate(
          (n) => window.displayEvents.filter((e) => e.revision === n),
          index,
        )
        assert.deepEqual(
          evidence.map((e) => e.phase),
          ['prepare', 'prepared', 'submitted', 'device', 'visible'],
        )
        for (const event of evidence)
          assert(
            event.device === device &&
              event.inputVersion === inputVersion &&
              (event.phase === 'prepare' || event.frame === frame),
          )
        const times = Object.fromEntries(evidence.map((e) => [e.phase, e.time]))
        rows.push({
          input,
          revision,
          inputVersion,
          bed,
          groups: +data.groups,
          placements: state.placements,
          digest: state.digest,
          device,
          frame,
          edit,
          ack,
          display,
          cli: result.elapsed,
          start: result.start,
          pid: result.pid,
          times,
        })
        if (structural || display > 250)
          console.log(
            name,
            input,
            Math.round(display),
            'ms',
            Math.round(edit.host),
            'host',
            Math.round(times.prepared - times.prepare),
            'model',
            Math.round(times.submitted - times.prepared),
            'submit',
            Math.round(times.device - times.submitted),
            'device',
          )
        if (structural && n === 1) await page.screenshot({ path: dir + '/' + input + '.png' })
      }
      await page.waitForSelector('canvas[data-phase="settled"]')
      const film = await record()
      const visibility = await page.evaluate(() => window.changes)
      assert.deepEqual(visibility, [])
      assert.equal(new Set(rows.map((r) => r.pid)).size, 35)
      assert.equal(new Set(rows.map((r) => r.ack.link)).size, 1)
      assert.equal(new Set(rows.map((r) => r.edit.link)).size, 35)
      const deviceStart = await page.evaluate(() =>
        window.displayEvents.filter((e) => e.revision === null),
      )
      report = {
        api,
        n,
        sha256,
        seed: 42,
        chrome: browser.version(),
        headed,
        ac,
        adapter: firstFrame.adapter,
        deviceReady,
        deviceStart,
        clock,
        visibility,
        film,
        rows,
      }
    },
    { dir, host: { observeFrame: trace.observeFrame }, headed, quiet: true },
  )
  const residual = await verifyReleased(host)
  const log = JSON.parse(await readFile(dir + '/result.json', 'utf8'))
  const released = log.events.at(-1).trace.filter((e) => e.phase === 'released')
  assert.equal(released.length, 1)
  assert.equal(log.errors.length, 0)
  const movieHash = await hash(dir + '/frames/frames.json')
  await save(base + '/' + name + '.json', { ...report, movieHash, released, residual })
  console.log(
    'COMPLETE',
    name,
    'p95',
    percentile(report.rows.slice(3, 33).map((r) => r.display)).toFixed(2),
    'structure max',
    Math.max(...report.rows.filter((r) => typeof r.input === 'string').map((r) => r.display)).toFixed(2),
    report.film.count,
    'frames',
  )
}
for (const api of process.argv.length > 3 ? process.argv.slice(3) : ['webgpu', 'webgl2']) {
  assert(['webgpu', 'webgl2'].includes(api))
  for (let n = first; n < first + count; n++) await trial(api, n)
}
