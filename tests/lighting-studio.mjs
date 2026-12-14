// Run against the actual packaged Studio. This uses the save dialog
// contract and Electron PNG downloads rather than the internal renderer.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { desktop, shortcut } from './desktop.mjs'
import { measureRGB, compare } from './pixels.mjs'

const gl = process.env.GL === '1'
const scanned = process.env.NO_SCANS !== '1'
const out = resolve(process.env.OUT ?? 'artifacts/lighting-studio' + (gl ? '-gl' : ''))
await mkdir(out, { recursive: true })
const file = '09-black-mountains.json'
const initial = JSON.parse(await readFile('worlds/' + file, 'utf8'))
const stats = { gl, scanned }
await desktop(
  [
    '--world=' + file,
    '--bookmark=' + (scanned ? 'scarp' : 'screeField'),
    '--gate',
    ...(gl ? ['--webgl'] : []),
  ],
  async ({ app, page, capture, size }) => {
    await size(1440, 920)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const label = (name) => page.getByLabel(name, { exact: true })
    const canvas = page.locator('#surface > canvas')
    const key = async (s) => {
      await canvas.focus()
      await page.keyboard.press(s)
    }
    const ready = async () => {
      await button('월드 선택').filter({ hasText: initial.name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('alert').count(), 0)
    }
    const png = (id) => capture(join(out, id + '.png'))
    const save = async (id) => {
      const file = join(out, id + '.json')
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
      }, file)
      await key(shortcut + 's')
      await page.getByText('월드 저장 완료').waitFor()
      return JSON.parse(await readFile(file, 'utf8'))
    }
    const undo = async () => {
      await key(shortcut + 'z')
      await page.getByText('실행 취소', { exact: true }).waitFor()
      await ready()
    }
    await ready()
    if (!(await button('속성 닫기').isVisible())) await key('i')
    await button('환경').click()
    const original = await png('initial')
    for (const [name, id] of [
      ['직사광', 'direct'],
      ['하늘광', 'sky'],
      ['지면 반사광', 'bounce'],
    ]) {
      const slider = label(name)
      assert.equal(Number(await slider.inputValue()), initial.environment.lighting[id])
      await slider.fill('0')
      const measured = measureRGB(original, await png(id + '-off'))
      assert.ok(measured.mean > 0.1 && measured.max > 5, name + ' ' + JSON.stringify(measured))
      stats[id] = +measured.mean.toFixed(3)
      const saved = await save(id + '-off')
      assert.deepEqual(saved.environment.lighting, { ...initial.environment.lighting, [id]: 0 })
      await undo()
      compare(original, await png(id + '-restored'))
    }
    console.log('Sun, dome, bounce, PNG, world save and undo', stats)
    await page.getByText('렌더 패스', { exact: true }).click()
    if (scanned) {
      const toggle = label('Quixel Megascans')
      assert.ok(await toggle.isChecked())
      await toggle.uncheck()
      const difference = measureRGB(original, await png('procedural'))
      assert.ok(difference.mean > 1 && difference.max > 32)
      stats.noScans = +difference.mean.toFixed(3)
      assert.equal((await save('procedural')).render.passes.scans, false)
      await undo()
      compare(original, await png('scans-restored'))
    } else assert.ok(await label('Quixel Megascans · 미설치').isDisabled())
    await page.getByText('경로 추적 PNG', { exact: true }).click()
    await page.locator('.notice').waitFor({ state: 'hidden' })
    const trace = button('경로 추적 저장')
    if (gl) {
      await page.getByText('경로 추적에는 하드웨어 WebGPU가 필요합니다.').waitFor()
      assert.equal(await trace.count(), 0)
    } else {
      const quality = label('경로 추적 화질')
      await quality.selectOption('full')
      await trace.click()
      await button('경로 추적 취소').click()
      await page.getByText('경로 추적 취소', { exact: true }).waitFor()
      compare(original, await png('after-cancel'))
      await quality.selectOption('proof')
      await trace.scrollIntoViewIfNeeded()
      await page.locator('.notice').waitFor({ state: 'hidden' })
      await page.screenshot({ path: join(out, 'lighting.png') })
      const file = join(out, 'path.png')
      await app.evaluate(({ session }, file) => {
        globalThis.traceFile = new Promise((done) => {
          session.defaultSession.once('will-download', (_e, item) => {
            item.setSavePath(file)
            item.once('done', (_e, state) => done([state, item.getFilename()]))
          })
          setTimeout(() => done(['timeout']), 120000).unref()
        })
      }, file)
      await trace.click()
      await button('경로 추적 취소').waitFor()
      const [state, filename] = await app.evaluate(() => globalThis.traceFile)
      assert.equal(state, 'completed')
      assert.match(filename, /-path-32spp\.png$/)
      const data = await readFile(file)
      const metrics = measureRGB(data, data)
      assert.equal(metrics.width, 1440)
      assert.equal(metrics.height, 600)
      assert.ok(metrics.sigma > 12)
      stats.pathSigma = +metrics.sigma.toFixed(3)
      await ready()
      compare(original, await png('after-trace'))
    }
    assert.ok(await page.locator('aside').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    assert.equal(await page.getByRole('alert').count(), 0)
    await writeFile(join(out, 'checks.json'), JSON.stringify(stats, null, 2) + '\n')
    console.log('Scan toggle, restore, trace UI and renderer isolation', stats)
  },
)
