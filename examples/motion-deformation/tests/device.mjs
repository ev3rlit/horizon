/** Run from the repository root with Node 24 and --import tsx. Project saves only affect a fresh copy. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { createServer } from 'vite'
import { parse } from 'yaml'
import { launch } from '../../../tests/launch.mjs'
import { withGpuLock, within } from '../../../packages/rendering/tools/gpu-guard.ts'
import { preflight } from './preflight.ts'

const out = resolve('artifacts/motion-world')
await mkdir(out, { recursive: true })
const dir = await mkdtemp(join(out, 'editor-'))
const log = (name, data) => writeFile(join(dir, name + '.json'), JSON.stringify(data, null, 2))
console.log(dir)
const api = process.argv[2]
assert.ok(['webgpu', 'webgl2'].includes(api))
if (process.platform === 'darwin')
  assert.match(execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }), /AC Power/)
await log(api + '-gates', await preflight(api))
await withGpuLock(async () => {
  assert.notEqual(process.env.SOFTWARE_GPU, '1')
  const temp = await mkdtemp(join(tmpdir(), 'motion-03-'))
  const folder = join(temp, 'motion-deformation')
  await mkdir(folder)
  for (const name of ['everlight.project.json', 'game', 'worlds'])
    await cp(resolve('examples/motion-deformation', name), join(folder, name), { recursive: true })
  const server = await createServer({
    configFile: resolve('packages/editor/vite.config.ts'),
    logLevel: 'warn',
    cacheDir: join(temp, 'vite'),
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null, strictPort: true },
  })
  await server.listen()
  const args = [
    process.cwd(),
    '--everlight-dev',
    '--editor',
    '--editor-port=' + server.httpServer.address().port,
    '--measure',
    '--editor-project=' + folder,
    '--user-data-dir=' + join(temp, 'profile'),
    ...(api === 'webgl2' ? ['--webgl'] : []),
  ]
  const report = {
    api,
    events: [],
    errors: [],
    warnings: [],
    results: {},
    started: new Date().toISOString(),
  }
  let app, page
  const shot = async (name) => {
    await page.screenshot({ path: join(dir, api + '-' + name + '.png'), timeout: 15000, scale: 'css' })
    const el = page.locator('.motion-view').first()
    report.results[name] = {
      tick: await el.getAttribute('data-tick'),
      facts: await el.locator('.motion-fact').allTextContents(),
    }
    console.log(api, name, report.results[name].tick, report.results[name].facts.slice(0, 2))
  }
  try {
    app = await launch(args)
    page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    page.on('requestfailed', (r) =>
      console.error('Failed to load', r.url().slice(0, 200), r.failure()?.errorText),
    )
    page.on('response', (r) => {
      if (r.status() >= 400) console.error('HTTP', r.status(), r.url().slice(0, 200))
    })
    page.on('pageerror', (e) => {
      report.errors.push(e.stack)
      console.log(e.message)
    })
    page.on('console', (m) => {
      const s = m.text().slice(0, 500)
      if (
        m.type() === 'error' ||
        /GPUValidationError|GL_INVALID|shader error|Uncaptured Error/i.test(s)
      ) {
        report.errors.push(s)
        console.error(s)
      }
      if (m.type() === 'warning') report.warnings.push(s)
    })
    const view = page.locator('.motion-view').first()
    const btn = (name) => view.getByRole('button', { name, exact: true })
    const press = async (name) => {
      await btn(name).click()
      report.events.push(name)
    }
    const fact = async (key) =>
      view
        .locator('.motion-fact')
        .filter({ has: page.getByText(key, { exact: true }) })
        .first()
        .locator('b')
        .textContent({ timeout: 2000 })
    const pick = async (key, value) => {
      await view.locator('[data-control="' + key + '"] select').selectOption(String(value))
      await tick(3)
    }
    const tick = async (n) => {
      const target = Number(await view.getAttribute('data-tick')) + n
      await page.waitForFunction(
        (target) => Number(document.querySelector('.motion-view')?.dataset.tick) >= target,
        target,
      )
    }
    const goto = async (id) => {
      await view.locator('.motion-compass').getByText(id, { exact: true }).click()
      await tick(3)
    }
    const slide = async (name, n) => {
      const slider = view.getByRole('slider', { name, exact: true })
      await slider.focus()
      await slider.press('Home')
      for (let i = 0; i < n; i++) await slider.press('ArrowRight')
      await tick(2)
    }
    await page.waitForSelector('canvas[data-api]', { timeout: 55000 })
    assert.equal(await view.locator('canvas').getAttribute('data-api'), api)
    report.project = await page.evaluate(() => window.editorMetrics().project)
    assert.equal(report.project, 'motion-deformation')
    report.gpu = await app.evaluate(async ({ app }) => {
      const info = await app.getGPUInfo('complete')
      return {
        devices: info.gpuDevice,
        renderer: info.auxAttributes?.glRenderer,
        features: app.getGPUFeatureStatus(),
      }
    })
    assert.doesNotMatch(JSON.stringify(report.gpu), /SwiftShader|llvmpipe/i)
    await shot('edit')
    assert.equal(await view.getAttribute('data-tick'), '0')
    await press('플레이 시작')
    await tick(10)
    const canvas = view.locator('canvas')
    await canvas.focus()
    // Walk the two directions with real canvas keyboard events and the normal collision checks.
    const box = await canvas.boundingBox()
    const camera = () => page.evaluate(() => window.motionTrace.camera)
    const start = await camera()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(box.x + box.width * 0.5 + start.yaw / 0.004, box.y + box.height * 0.5, {
      steps: 4,
    })
    await page.mouse.up({ button: 'right' })
    report.walk = []
    const walk = async (key, end) => {
      const axis = 'ws'.includes(key) ? 'z' : 'x',
        sign = 'wa'.includes(key) ? -1 : 1
      await page.keyboard.down(key)
      try {
        await page.waitForFunction(
          ({ axis, sign, end }) => sign * (window.motionTrace.camera[axis] - end) >= 0,
          { axis, sign, end },
        )
      } finally {
        await page.keyboard.up(key)
      }
      report.walk.push(await camera())
    }
    await walk('d', 0)
    await walk('w', 3.25)
    const circuit = [
      ['a', -8.1],
      ['w', 0],
      ['w', -4.1],
      ['d', 0],
      ['w', -6.1],
      ['s', -4.1],
      ['d', 8.1],
      ['s', 0],
      ['s', 3.25],
      ['a', 0],
    ]
    const reverse = [
      ['d', 8.1],
      ['w', 0],
      ['w', -4.1],
      ['a', 0],
      ['w', -6.1],
      ['s', -4.1],
      ['a', -8.1],
      ['s', 0],
      ['s', 3.25],
      ['d', 0],
    ]
    for (const route of [circuit, reverse]) {
      for (const [key, end] of route) await walk(key, end)
      assert.equal(new Set(report.walk.slice(-10).map((row) => row.focus)).size, 8)
    }
    await press('실행 재시작')
    await tick(3)
    await goto('07')
    await press('운반대 밀기')
    await tick(36)
    await shot('bench')
    await goto('01')
    await press('한 번 밀기')
    await tick(60)
    await shot('step')
    await press('골격')
    await press('접촉')
    await shot('rig')
    await press('일시 정지')
    const paused = Number(await view.getAttribute('data-tick'))
    await press('한 틱 전진')
    await page.waitForFunction(
      (t) => Number(document.querySelector('.motion-view')?.dataset.tick) === t,
      paused + 1,
    )
    await shot('paused')
    await press('골격')
    await press('접촉')
    await press('계속 실행')
    await press('다시 시도')
    await pick('support', 0)
    await slide('앞판 밀기', 1)
    await view.getByRole('slider', { name: '앞판 밀기', exact: true }).press('End')
    await tick(45)
    assert.equal(await fact('왼쪽 앞발'), '후퇴')
    await shot('retreat')
    await press('기본값')
    await goto('02')
    await slide('벽 올리기', 8)
    assert.equal(await view.getByRole('slider', { name: '벽 올리기', exact: true }).inputValue(), '0.3')
    await pick('grip', 1)
    await tick(50)
    assert.equal(await fact('잡기'), '0')
    await shot('reach')
    await pick('grip', 0)
    await slide('팔 길이', 2)
    await pick('grip', 1)
    await tick(60)
    assert.equal(await fact('잡기'), '1')
    await shot('grip')
    await goto('03')
    await shot('twist')
    await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } })
    await tick(2)
    await shot('sample')
    assert.equal(await fact('LBS · 반경'), '0.707')
    assert.equal(await fact('DQS · 반경'), '1.000')
    assert.ok(Number.isInteger(Number(await fact('원본점'))))
    await goto('04')
    await press('같은 힘으로 누르기')
    await tick(9)
    await shot('press')
    await goto('05A')
    await press('동시에 놓기')
    await tick(42)
    await shot('drop')
    await goto('05B')
    await press('돌풍 0.5초')
    await tick(20)
    await shot('wind')
    await goto('06')
    await slide('다리', 3)
    await press('이 몸 기억')
    await shot('body')
    await goto('07')
    await press('기억한 몸 가져오기')
    await tick(2)
    await shot('reuse')
    assert.match(await fact('지지 중'), /L3/)
    await press('프로젝트에 남기기')
    await press('새 배치로 복제')
    await page.waitForFunction(() => window.editorMetrics().dirty)
    await goto('05A')
    await press('공을 조립대로')
    await tick(2)
    await shot('handoff')
    assert.equal(await fact('공'), '05A에서 가져옴')
    await press('낙하대로 회수')
    await tick(3)
    await press('입력 재생')
    await page.waitForFunction(() =>
      document.querySelector('.motion-compass')?.innerText.includes('07′'),
    )
    await tick(10)
    await page.waitForSelector('canvas[data-api]', { timeout: 55000 })
    await goto('07′')
    await shot('copy')
    await press('실행 정지')
    await page.waitForFunction(
      () =>
        !window.editorMetrics().playback.playing && window.editorMetrics().playback.subscriptions === 0,
    )
    report.stopped = await page.evaluate(() => window.editorMetrics().playback)
    await view.locator('.motion-compass').getByText('01', { exact: true }).click()
    const slider = view.getByRole('slider', { name: '앞판 밀기', exact: true })
    await slider.press('ArrowRight')
    await press('편집 적용')
    await page.waitForFunction(
      () => window.editorMetrics().dirty && window.editorMetrics().revision >= 2,
    )
    await page.getByRole('button', { name: '월드 저장', exact: true }).first().click()
    await page.waitForFunction(() => !window.editorMetrics().dirty && !window.editorMetrics().saving)
    const disk = parse(await readFile(join(folder, 'worlds/hall.world.yaml'), 'utf8'))
    assert.equal(
      disk.simulation.game.entities.find((e) => e.id === 'step').components.find((c) => c.id === 'slide')
        .initial,
      0.01,
    )
    await shot('saved')
    const trace = await page.evaluate(() => window.motionTrace)
    await log(api + '-frames', trace)
    assert.ok(trace.frames.some((r) => r.bufferBytes > 0))
    assert.ok(trace.simulation.length > 0 && trace.stops > 0)
    const quantile = (xs) => xs.sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]
    const live = trace.frames.filter((row) => row.tick > 0)
    report.samples = {
      frames: live.length,
      simulation: trace.simulation.length,
      stops: trace.stops,
      query: trace.query,
      measuredGpu: live.filter((r) => r.gpuMs !== undefined).length,
      missing: live.flatMap((r) => (r.missing ? [r.missing] : [])),
      frameP95ms: quantile(live.map((f) => f.intervalMs).filter(Number.isFinite)),
      cpuTickP95ms: quantile(trace.simulation.map((s) => s.ms)),
      submitP95ms: quantile(live.map((f) => f.renderSubmitMs)),
      submittedBufferBytes: live.reduce((sum, row) => sum + row.bufferBytes, 0),
    }
    console.log(report.samples)
    assert.equal(report.stopped.subscriptions, 0)
    await page.reload()
    await page.waitForSelector('canvas[data-api]', { timeout: 55000 })
    assert.equal(await slider.inputValue(), '0.01')
    assert.equal(
      disk.simulation.game.entities.find((e) => e.id === 'copy').components.find((c) => c.id === 'legs')
        .initial,
      8,
    )
    await view.getByRole('button', { name: '조립대 사본 보기' }).click()
    assert.equal(await view.getByRole('slider', { name: '다리', exact: true }).inputValue(), '8')
    assert.equal(await view.getAttribute('data-tick'), '0')
    assert.equal(await view.locator('.motion-error').count(), 0)
    assert.deepEqual(report.errors, [])
    report.passed = true
  } catch (e) {
    report.failure = String(e)
    if (page && !page.isClosed()) {
      console.log(
        (
          await page
            .locator('body')
            .innerText({ timeout: 2500 })
            .catch(() => '')
        ).slice(0, 700),
      )
      await page.screenshot({ path: join(dir, api + '-failure.png'), timeout: 3500 }).catch(() => {})
    }
    throw e
  } finally {
    await log(api, report)
    if (app) {
      if (!report.passed) await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
      await within('close editor', 15000, () => app.close()).catch((e) => {
        app.process().kill()
        if (report.passed) throw e
      })
    }
    await server.close()
  }
})
