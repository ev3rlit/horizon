import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { desktop, asar } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'
import assert from 'node:assert/strict'
import os from 'node:os'
const info = JSON.parse(await readFile('artifacts/desktop.json', 'utf8'))
process.env.EVERLIGHT_EXECUTABLE = info.binary
const output = process.env.OUT ?? 'artifacts/standalone'
await mkdir(output, { recursive: true })
assert.deepEqual(await readFile(info.archive), await readFile(asar))
async function diskSize(dir) {
  let bytes = 0
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, file.name)
    if (file.isDirectory()) bytes += await diskSize(path)
    if (file.isFile()) bytes += (await stat(path)).size
  }
  return bytes
}
const root = resolve('artifacts', 'everlight-engine-' + info.version + '-' + info.platform + '-' + info.arch)
const memory = async (app) =>
  app.evaluate(async ({ app }) => {
    const list = app.getAppMetrics().map(({ type, memory }) => ({ type, kib: memory.workingSetSize }))
    return { processes: list, sumKiB: list.reduce((a, p) => a + p.kib, 0) }
  })
const report = {
  ...info,
  os: os.type() + ' ' + os.release(),
  bytes: await diskSize(root),
  archiveBytes: (await stat(asar)).size,
  hostCPU: os.cpus()[0].model,
  hostRAM: os.totalmem(),
  results: [],
}
const runs = Number(process.env.BOOTS ?? 3)
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 20)
for (let attempt = 1; attempt <= runs; attempt++)
  for (const mode of ['player', 'studio']) {
    const player = mode === 'player'
    const sample = await desktop(
      [...(player ? ['--player'] : []), '--world=01-boreal.json', '--frame=240', '--gate'],
      async ({ start, app, page, capture, size }) => {
        const identity = await app.evaluate(({ app }) => ({
          packaged: app.isPackaged,
          path: app.getAppPath(),
          versions: process.versions.chrome,
          executable: process.execPath,
        }))
        assert.ok(identity.packaged)
        assert.equal(resolve(identity.path), resolve(info.archive))
        assert.equal(resolve(identity.executable), resolve(info.binary))
        await size(1200, 740)
        await page.waitForFunction(() => document.title.endsWith('Boreal Reach'))
        if (!player) await page.keyboard.press('h')
        await page.waitForFunction(
          () =>
            document.querySelector('canvas').width === 1200 &&
            document.querySelector('canvas').height === 500,
        )
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        )
        const shot = await page.screenshot({
          clip: { x: 240, y: 240, width: 720, height: 250 },
          scale: 'css',
        })
        const compositorMs = performance.now() - start
        const png = await capture(output + '/' + mode + '.png')
        const readbackMs = performance.now() - start
        const workingSet = await memory(app)
        const firstVisible = compare(shot, shot)
        if (player) await page.keyboard.press('i')
        else {
          await page.keyboard.press('Escape')
          await page.keyboard.press('Backquote')
        }
        const metrics = page.locator(player ? '#hud' : '.metrics')
        await metrics.filter({ hasText: 'CPU' }).waitFor()
        const summary = (await metrics.innerText()).split('\n')
        if (process.env.NATIVE_GPU === '1') {
          assert.match(summary[+player], /^WebGPU/)
          assert.doesNotMatch(
            summary.join(' '),
            /소프트웨어|대체 장치|swiftshader|llvmpipe|기기 이름 비공개/i,
          )
        }
        console.log(
          mode,
          attempt,
          'first screenshot',
          Math.round(compositorMs),
          'ms',
          'startup to PNG',
          Math.round(readbackMs),
          'ms',
          workingSet.sumKiB,
          'KiB',
          summary[+player],
        )
        return {
          mode,
          attempt,
          compositorMs,
          readbackMs,
          firstVisible,
          workingSet,
          chrome: identity.versions,
          summary,
          hash: createHash('sha256').update(png).digest('hex'),
        }
      },
    )
    if (!player) compare(await readFile(output + '/player.png'), await readFile(output + '/studio.png'))
    report.results.push(sample)
  }
report.pixels = compare(await readFile(output + '/player.png'), await readFile(output + '/studio.png'))
console.log('runtime bytes', report.bytes, 'archive bytes', report.archiveBytes, report.pixels)
await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
