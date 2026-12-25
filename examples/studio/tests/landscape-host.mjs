import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'

export const worlds = ['06-namib', '05-landmannalaugar']

export async function onLandscape({ width, height, gl }, test, plugins = []) {
  await browserTest(async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 600))
    })
    const cdp = await page.context().newCDPSession(page)
    const heap = async (collect = false) => {
      if (collect) await cdp.send('HeapProfiler.collectGarbage')
      return cdp.send('Runtime.getHeapUsage')
    }
    await page.goto(url + '/examples/studio/tests/bench.html')
    const system = {
      cpu: os.cpus()[0]?.model,
      cores: os.availableParallelism(),
      ram: os.totalmem(),
      os: [os.type(), os.release(), os.arch()].join(' '),
      node: process.version,
      browser: browser.version(),
      native: process.env.NATIVE_GPU === '1',
    }
    if (process.platform === 'darwin') {
      const read = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
      system.hardware = read('sysctl', '-n', 'hw.model')
      system.os += ' ' + read('sw_vers', '-productVersion')
      system.power = read('pmset', '-g', 'batt').split('\n')[0]
    }
    const device = await page.evaluate(async (gl) => {
      const { landscape } = await import('/examples/studio/tests/landscape-runtime.mjs')
      window.go = await landscape(gl)
      return go.device
    }, gl)
    if (system.native) {
      assert.ok(!device.software && !device.fallback && device.name !== '기기 이름 비공개')
      assert.equal(device.api, gl ? 'WebGL 2' : 'WebGPU')
    }
    console.log(
      system.cpu,
      system.browser,
      device.api,
      device.name,
      device.samples + 'x',
      width + ' × ' + height,
    )
    const load = async (world, reuse = false) => {
      const next = await page.evaluate(async ([s, r]) => go.load(s, r), [JSON.stringify(world), reuse])
      assert.deepEqual([next.width, next.height], [width, height])
      assert.deepEqual(errors, [])
      return next
    }
    try {
      await test({ page, system, device, load, heap, errors })
    } finally {
      await page.evaluate(() => go.close())
    }
    assert.deepEqual(errors, [])
  }, plugins)
}
