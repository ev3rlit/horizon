import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { desktop, asar } from './desktop.mjs'
import { compare } from './pixels.mjs'
import assert from 'node:assert/strict'
import os from 'node:os'
const info = JSON.parse(await readFile('artifacts/desktop.json', 'utf8'))
process.env.ASTRA_EXECUTABLE = info.binary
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
const root = resolve('artifacts', 'astra-engine-' + info.version + '-' + info.platform + '-' + info.arch)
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
      const png = await capture(output + '/' + mode + '.png')
      const readbackMs = performance.now() - start
      const workingSet = await memory(app)
      if (player) await page.keyboard.press('i')
      else {
        await page.keyboard.press('Escape')
        await page.keyboard.press('Backquote')
      }
      const metrics = page.locator(player ? '#hud' : '.metrics')
      await metrics.filter({ hasText: 'CPU' }).waitFor()
      const summary = (await metrics.innerText()).split('\n')
      console.log(
        mode,
        'startup to PNG',
        Math.round(readbackMs),
        'ms',
        workingSet.sumKiB,
        'KiB',
        summary[+player],
      )
      return {
        mode,
        readbackMs,
        workingSet,
        chrome: identity.versions,
        summary,
        hash: createHash('sha256').update(png).digest('hex'),
      }
    },
  )
  report.results.push(sample)
}
report.pixels = compare(await readFile(output + '/player.png'), await readFile(output + '/studio.png'))
console.log('runtime bytes', report.bytes, 'archive bytes', report.archiveBytes, report.pixels)
await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
