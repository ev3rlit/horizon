/** Capture a fresh production build, one host on one hardware adapter per invocation. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { checkGpuProcesses } from '../../procedural-modeling/verify-processes'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { views, type Shot } from './camera'

const [host, api, folder, run = 'check', transfer] = process.argv.slice(2)
assert.ok(host === 'example' || host === 'editor')
assert.ok(api === 'webgl2' || api === 'webgpu')
assert.ok(folder && ['check', 'scout', 'drive', 'uhd', 'variants', 'route'].includes(run))
const root = resolve(host === 'example' ? 'artifacts/red-mesa/example' : 'packages/editor/dist')
const digest = (f: string) =>
  createHash('sha256')
    .update(readFileSync(join(root, f)))
    .digest('hex')
const [width, height] = run === 'uhd' ? [3840, 2160] : [1920, 1080]
const events: unknown[] = []
const report = {
  host,
  api,
  run,
  width,
  height,
  transfer,
  build: Object.fromEntries(
    [
      'index.html',
      ...readdirSync(join(root, 'assets'))
        .sort()
        .map((n) => 'assets/' + n),
    ].map((f) => [f, digest(f)]),
  ),
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  changes: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }),
  events,
}
mkdirSync(folder)
const record = (phase: string, detail?: unknown) => {
  events.push({ phase, detail, at: new Date().toISOString() })
  writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2))
  console.log(phase)
}
// Wait only before the first reservation. Once a reservation is attempted,
// any conflict, timeout, incomplete frame or loss ends this run.
async function awaitVacancy() {
  const lock = join(tmpdir(), 'everlight-execution-gpu.lock')
  const deadline = Date.now() + 3600000
  while (Date.now() < deadline) {
    if (!existsSync(lock)) {
      try {
        checkGpuProcesses()
      } catch (error) {
        if (!(error instanceof Error && error.message.startsWith('GPU process already running:')))
          throw error
        await pause(500)
        continue
      }
      if (!existsSync(lock)) return
    }
    await pause(150)
  }
  throw Error('Timed out before GPU reservation')
}
record('preflight')
try {
  if (process.env.RED_MESA_WAIT_FOR_DEVICE === '1') await awaitVacancy()
  else checkGpuProcesses()
  await withGpuPage(
    { contents: 'export {}', resolveDir: root },
    async (page, { browser, url }) => {
      const base = url + 'red-mesa/'
      page.setDefaultTimeout(15000)
      page.on('pageerror', (e) => record('pageerror', String(e)))
      page.on('console', (m) => {
        if (['warning', 'error'].includes(m.type())) record(m.type(), m.text().slice(0, 1000))
      })
      await page.route(base + '**', async (route) => {
        const file = new URL(route.request().url()).pathname.slice('/red-mesa/'.length) || 'index.html'
        if (!/^(index\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(file)) return route.abort()
        await route.fulfill({ path: join(root, file) })
      })
      const match = async (expect: Record<string, string> = {}, prev = '', deadline = 15000) => {
        const result = await within('display', deadline, () =>
          page.waitForFunction(
            ([want, old]) => {
              const canvas = document.querySelector<HTMLCanvasElement>('.red-mesa canvas')
              const error = document.querySelector('[role=alert]')?.textContent
              if (error) throw Error(error)
              if (!canvas) return
              const d = canvas.dataset
              if (d.phase === 'error') throw Error('device lost')
              if (d.phase !== 'detail' || (old && old === d.frame)) return
              for (const [k, v] of Object.entries(want)) if (d[k] !== v) return
              return { ...d, target: canvas.width + 'x' + canvas.height }
            },
            [expect, prev] as const,
            { timeout: deadline },
          ),
        )
        const data = (await result.jsonValue()) as Record<string, string> | undefined
        await result.dispose()
        assert.ok(data && data.adapter)
        assert.equal(data.target, width + 'x' + height)
        assert.equal(data.api, api)
        return data
      }
      const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
      const shot = async (name: string) => {
        const d = await match()
        await page.screenshot({ path: join(folder, name + '.png'), timeout: 15000 })
        record(name, d)
      }
      const hide = async (hidden: boolean) => {
        await page.keyboard.press('h')
        await page.locator('.red-mesa header').waitFor({ state: hidden ? 'hidden' : 'visible' })
      }
      const view = async (name: Shot) => {
        await click(views[name])
        await match({ shot: name })
      }
      const clean = async (name: string) => {
        await hide(true)
        await shot(name)
        await hide(false)
      }
      const href = base + '?sample=red-mesa&native=1&api=' + api + (run === 'drive' ? '&matte=1' : '')
      record('navigate', { href, chrome: browser.version() })
      await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 25000 })
      record('ready', await match({}, '', 55000))
      if (transfer) {
        const old = await match()
        await page.locator('input[type=file]').setInputFiles(transfer)
        record('reopened', await match({}, old.frame, 55000))
      }
      if (run === 'variants' || run === 'route') {
        const file = page.locator('input[type=file]')
        const original = readFileSync(new URL('./red-mesa.world.json', import.meta.url), 'utf8')
        // Open the unbundled source through the same file input as an author.
        for (const variant of run === 'route' ? ['A'] : ['B', 'C', 'D']) {
          if (run === 'variants') {
            const recipe = JSON.parse(original)
            if (variant !== 'C') recipe.seed = 941
            if (variant !== 'B') {
              const road = recipe.nodes.find((n: { id: string }) => n.id === 'main')
              const shelf = road.args.anchors.find((a: { id: string }) => a.id === 'shelf')
              assert.equal(shelf.xyz[0], -52)
              shelf.xyz[0] = -60
            }
            const buffer = Buffer.from(JSON.stringify(recipe))
            const prev = await match()
            await file.setInputFiles({
              name: variant + '.world.json',
              mimeType: 'application/json',
              buffer,
            })
            const loaded = await match({ seed: String(recipe.seed), step: '0' }, prev.frame, 55000)
            record(variant + '-open', {
              frame: loaded.frame,
              source: createHash('sha256').update(buffer).digest('hex'),
            })
            await clean(variant + '-start')
            await page.keyboard.down('ArrowUp')
            let frame = await match({ mode: 'manual' })
            while (Number(frame.speed) < 1) frame = await match({}, frame.frame)
            await page.keyboard.up('ArrowUp')
            await page.keyboard.press('Space')
            record(variant + '-stopped', await match({ mode: 'park', speed: '0' }))
          }
          const tour: boolean = run === 'route'
          await click(tour ? '왕복 시승' : '12초 재생')
          let current = await match({ mode: tour ? 'tour' : 'replay' })
          const start = performance.now()
          await hide(true)
          let entered = false,
            returned = false
          const cells = new Set<string>()
          const surfaces = new Set<string>()
          const milestones = tour ? [5100, 8500, 18000, 32000] : [420]
          while (current.mode !== 'park') {
            current = await match({}, current.frame)
            const step = Number(current.step)
            assert.ok(
              step < 60000 && performance.now() - start < (tour ? 720000 : 90000),
              'unfinished drive',
            )
            cells.add(JSON.parse(current.visits).cell)
            surfaces.add(current.contacts)
            if (current.contacts === 'asphalt,gravel,asphalt,gravel') entered = true
            if (entered && current.contacts === 'asphalt,asphalt,asphalt,asphalt') returned = true
            if (milestones.length && step >= milestones[0])
              await shot(variant + '-pass-' + milestones.shift())
          }
          await hide(false)
          record(variant + '-finish', {
            step: current.step,
            visits: JSON.parse(current.visits),
            cells: [...cells],
            surfaces: [...surfaces],
            entered,
            returned,
          })
          if (tour) {
            assert.ok(
              Number(current.step) > 35000 &&
                cells.size >= 16 &&
                current.speed === '0' &&
                JSON.parse(current.visits).resumed > 0,
            )
          } else {
            assert.ok(entered && returned)
            assert.equal(current.step, '1440')
          }
        }
        return
      }
      await shot('controls')
      await clean('follow')
      if (run === 'drive' || run === 'uhd') {
        if (run === 'uhd') await view('shoulder')
        // Capture only photons presented by this canvas. No frame stitching or time stretching.
        const clip = await page.evaluateHandle(() => {
          const canvas = document.querySelector<HTMLCanvasElement>('.red-mesa canvas')!
          const stream = canvas.captureStream(60)
          const recorder = new MediaRecorder(stream, {
            mimeType: 'video/webm;codecs=vp9',
            videoBitsPerSecond: canvas.width >= 3840 ? 32000000 : 14000000,
          })
          const chunks: Blob[] = []
          const done = new Promise<number>((resolve, reject) => {
            recorder.ondataavailable = (e) => {
              if (e.data.size) chunks.push(e.data)
            }
            recorder.onerror = () => reject(new Error('Recording failed'))
            recorder.onstop = () => {
              stream.getTracks().forEach((t) => t.stop())
              const file = new Blob(chunks, { type: recorder.mimeType })
              const a = document.createElement('a')
              a.href = URL.createObjectURL(file)
              a.download = 'drive.webm'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 5000)
              resolve(file.size)
            }
          })
          recorder.start(1000)
          return { recorder, done }
        })
        await click('12초 재생')
        let d = await match({ mode: 'replay' })
        await hide(true)
        const frames = []
        let milestone = 0
        while (d.mode === 'replay') {
          d = await match({}, d.frame)
          frames.push([performance.now(), d.step, d.frame, d.contacts])
          if (Number(d.step) >= [380, 720, 1250][milestone]) await shot('pass' + ++milestone)
          if (run === 'uhd' && Number(d.step) >= 560) break
        }
        if (run === 'drive') assert.equal(Number(d.step), 1440)
        record('tape', frames)
        const saved = page.waitForEvent('download')
        const bytes = await within('recording', 15000, () =>
          clip.evaluate(({ recorder, done }) => {
            recorder.stop()
            return done
          }),
        )
        assert.ok(bytes > 0)
        await (await saved).saveAs(join(folder, 'drive.webm'))
        record('video', { bytes })
        await clip.dispose()
        return
      }
      await view('vista')
      await clean('vista')
      await view('yard')
      await clean('yard')
      await view('bend')
      await clean('before')
      if (run === 'scout') return
      if (host === 'example') await click('월드 편집')
      if ((await match()).sky === 'sunset') {
        await click('석양')
        await match({ sky: 'day' })
      }
      const edit = async (control: string, prop: string, value: string) => {
        await page.getByRole('slider', { name: control }).press('End')
        await match({ [prop]: value })
      }
      await edit('첫 굽이 이동', 'bend', '12')
      await clean('after')
      await click('되돌리기')
      await match({ bend: '0' })
      await click('다시 실행')
      await match({ bend: '12' })
      await click('되돌리기')
      await match({ bend: '0' })
      await view('yard')
      await click('정비소 문 · 적갈색')
      await match({ garage: 'sand' })
      await clean('door')
      await click('되돌리기')
      await match({ garage: 'oxide' })
      await view('follow')
      await edit('적재함 길이', 'bed', '2080')
      await clean('long')
      await click('되돌리기')
      await match({ bed: '1580' })
      await click('차체 무광')
      await match({ matte: 'true' })
      await clean('matte')
      await click('차체 무광')
      await match({ matte: 'false' })
      await view('vista')
      await click('낮')
      await match({ sky: 'sunset' })
      await clean('sunset')
      const delivery = page.waitForEvent('download')
      await click('저장')
      await (await delivery).saveAs(join(folder, 'transfer.world.json'))
      await click('되돌리기')
      await match({ sky: 'day' })
      await view('follow')
      await page.keyboard.down('w')
      let d = await match({ mode: 'manual' })
      while (Number(d.speed) < 2) d = await match({}, d.frame)
      await page.keyboard.up('w')
      await page.keyboard.press('Space')
      record('braked', await match({ mode: 'park', speed: '0' }))
      await click('출발점')
      await match({ step: '0' })
      await click('12초 재생')
      d = await match({ mode: 'replay' })
      await hide(true)
      while (Number(d.step) < 400) d = await match({}, d.frame)
      await shot('gravel')
      record('contact', d.contacts)
      assert.equal(d.contacts, 'asphalt,gravel,asphalt,gravel')
      while (d.mode === 'replay') d = await match({}, d.frame)
      assert.equal(d.step, '1440')
      assert.equal(d.contacts, 'asphalt,asphalt,asphalt,asphalt')
      record('returned', d)
    },
    { viewport: { width, height } },
  )
  record('complete')
} catch (e) {
  record('stopped', e instanceof Error ? e.stack : String(e))
  throw e
}
