// Verify a real Vite HMR update from the built CLI, entirely in a disposable project.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { promisify } from 'node:util'
import { PNG } from 'pngjs'
import { root } from './process.ts'
import { studioHost } from './studio-host.mjs'

const output = join(root, 'artifacts/cli')
await mkdir(output, { recursive: true })
const dir = await mkdtemp(join(output, 'live-'))
const copy = await realpath(await mkdtemp(join(tmpdir(), 'everlight-studio-')))
const file = 'examples/studio/worlds/01-boreal.json'
const original = await readFile(join(root, file), 'utf8')
const command = promisify(execFile)
const target = ['feature', 'east-guard', 'height']
async function cli(args) {
  // The Vite process needs to keep serving while the child is running.
  const { stdout, stderr } = await command(
    process.execPath,
    [join(output, 'dist/everlight.mjs'), ...args, '-f', file, '--project', copy, '--json'],
    { cwd: root, timeout: 30000 },
  )
  assert.equal(stderr, '')
  const response = JSON.parse(stdout)
  assert.equal(response.ok, true, stdout)
  return response.value
}
function features(text) {
  return Object.fromEntries(
    JSON.parse(text)
      .architecture.features.filter((f) => ['east-guard', 'west-guard'].includes(f.id))
      .map((f) => [f.id, f.height]),
  )
}
function changed(a, b) {
  const x = PNG.sync.read(a),
    y = PNG.sync.read(b)
  assert.equal(x.width, y.width)
  assert.equal(x.height, y.height)
  let difference = 0
  for (let i = 0; i < x.data.length; i += 4)
    if (
      Math.abs(x.data[i] - y.data[i]) +
        Math.abs(x.data[i + 1] - y.data[i + 1]) +
        Math.abs(x.data[i + 2] - y.data[i + 2]) >
      30
    )
      difference++
  return difference
}
try {
  for (const path of [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'src',
    'examples/studio',
    'works',
    'docs/references/terrain.json',
    'packages/engine/src',
    'packages/game-ui/src',
    'packages/scene/src',
    'packages/terrain-deformation/src',
  ])
    await cp(join(root, path), join(copy, path), { recursive: true })
  await symlink(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction')
  const path = join(copy, file)
  const source = JSON.parse(original)
  // Same reduced render settings as the core iteration test. Only the sandbox copy changes.
  Object.assign(source.render, { terrainCells: 192, bloom: 0, resolution: 0.5 })
  await writeFile(path, JSON.stringify(source))
  let revision = (await cli(['plan', ...target, '510m'])).baseRevision
  await studioHost(copy, dir, true, async ({ page, origin, browser, button, height, select }) => {
    page.setDefaultTimeout(90000)
    await page.goto(origin + '?world=01-boreal.json&frame=216&gl')
    await button('속성 (I)').click()
    await button('생성').click()
    await select.selectOption('east-guard')
    assert.equal(await height.inputValue(), '470')
    const canvas = await page.locator('canvas').elementHandle()
    const timeOrigin = await page.evaluate(() => performance.timeOrigin)
    const area = await canvas.boundingBox()
    const clip = {
      x: Math.round(area.x + area.width * 0.1),
      y: Math.round(area.y + area.height * 0.1),
      width: Math.round(area.width * 0.8),
      height: Math.round(area.height * 0.68),
    }
    const capture = () => page.screenshot({ clip })
    const snapshot = async (name) => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('aside .file-actions button').first().click(),
      ])
      await download.saveAs(join(dir, name + '.json'))
      return readFile(join(dir, name + '.json'), 'utf8')
    }
    const frame = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
    const fresh = async (expected) => {
      const deadline = performance.now() + 30000
      while ((await height.inputValue()) !== String(expected)) {
        if (performance.now() > deadline) throw new Error('Inspector did not show ' + expected)
        await frame()
      }
      await frame()
      assert.equal(await select.inputValue(), 'east-guard')
      assert.ok(await canvas.evaluate((node) => node.isConnected))
      assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin)
    }
    async function apply(next) {
      const result = await cli(['set', ...target, next + 'm', '--expected-revision', revision])
      assert.equal(result.applied, true)
      revision = result.nextRevision
      assert.deepEqual(features(await readFile(path, 'utf8')), { 'east-guard': next, 'west-guard': 470 })
    }
    await frame()
    let previous = await capture()
    await writeFile(join(dir, 'before.png'), previous)
    const references = new Map([[470, previous]])
    const noise = changed(previous, await capture())
    const samples = []
    for (const next of [510, 470, 510]) {
      const start = performance.now()
      await apply(next)
      const committed = performance.now()
      await fresh(next)
      const current = await capture()
      const end = performance.now()
      const pixels = changed(previous, current)
      samples.push({ next, cliAndReadbackMs: committed - start, visibleByMs: end - start, pixels })
      console.log('observed', samples.at(-1), 'noise', noise)
      await writeFile(join(dir, 'edit-' + samples.length + '.png'), current)
      assert.ok(pixels > noise + 10, 'No stable canvas pixel change after saving the world')
      if (references.has(next))
        assert.ok(
          changed(references.get(next), current) <= noise + 10,
          'Returning to the same height produced a different frame',
        )
      references.set(next, current)
      previous = current
    }
    assert.equal(await snapshot('live'), await readFile(path, 'utf8'))
    // An unrelated, unsaved west-spire edit must outlive the next CLI save.
    await select.selectOption('west-guard')
    await height.fill('490')
    await height.press('Enter')
    assert.equal(features(await snapshot('draft'))['west-guard'], 490)
    await select.selectOption('east-guard')
    await apply(540)
    await fresh(540)
    const combined = features(await snapshot('merged'))
    assert.deepEqual(combined, { 'east-guard': 540, 'west-guard': 490 })
    // Conflicting changes to the same property must remain visible to the editor.
    await height.fill('560')
    await height.press('Enter')
    assert.equal(features(await snapshot('concurrent'))['east-guard'], 560)
    await apply(530)
    const warning = page.getByText(/동시 변경으로 Studio 값을 유지했습니다/)
    await warning.waitFor({ timeout: 30000 })
    assert.match(await warning.innerText(), /east-guard\.height/)
    const conflict = features(await snapshot('conflict'))
    assert.deepEqual(conflict, { 'east-guard': 560, 'west-guard': 490 })
    const disk = features(await readFile(path, 'utf8'))
    assert.deepEqual(disk, { 'east-guard': 530, 'west-guard': 470 })
    assert.equal(await readFile(join(root, file), 'utf8'), original)
    const report = {
      browser: browser.version(),
      backend: await page.locator('.backend').innerText(),
      frame: 216,
      render: source.render,
      noise,
      samples,
      combined,
      conflict,
      disk,
    }
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(dir, report)
  })
} finally {
  await rm(copy, { recursive: true, force: true })
}
