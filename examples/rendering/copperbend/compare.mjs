import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { onDevice } from './browser.mjs'
import { output, bundle } from './build.mjs'
import { difference } from './exercise.mjs'

const label = process.argv[2] ?? '04B1'
if (!['04B1', '04B2'].includes(label)) throw Error('Expected a measured edition')
const archived = process.argv[3] === '--archived'
const release = archived || process.argv[3] === '--release'
if (process.argv[3] && !release) throw Error('Expected --archived or --release')
const home = join(output, 'measurements'),
  dir = join(home, label, 'images')
const shots = [100, 110, 140, 165, 200, 250, 1, 2, 4]
const hash = (b) => createHash('sha256').update(b).digest('hex')
await onDevice(async (browser) => {
  // A release check must never overwrite either archived HTML or its PNGs.
  await mkdir(dir, { recursive: true })
  const reference = release ? JSON.parse(await readFile(join(dir, 'comparison.json'), 'utf8')) : []
  const current = archived
    ? join(output, 'first-edition', 'index.html')
    : release
      ? fileURLToPath(await bundle())
      : undefined
  const source = current ? hash(await readFile(current)) : undefined
  const results = []
  for (const api of ['webgpu', 'webgl2'])
    for (const height of [1080, 2160]) {
      const pages = []
      for (const edition of ['04A', label]) {
        const file = join(home, edition, 'index.html')
        const env = JSON.parse(await readFile(join(home, edition, 'environment.json'), 'utf8'))
        assert.equal(hash(await readFile(file)), env.source)
        assert.equal(browser.version(), env.browser)
        const page = await browser.newPage({ viewport: { width: (height * 16) / 9, height } })
        await page.goto(
          pathToFileURL(current ?? file).href +
            '?api=' +
            api +
            '&h=' +
            height +
            '&seed=703&inspect=1&view=3&transfer=' +
            (edition === '04A' ? 'full' : 'pages'),
        )
        await page.waitForFunction(() => window.copperbend?.state)
        pages.push(page)
      }
      for (const shot of shots) {
        const frames = []
        const id = [api, height, shot].join('-')
        for (const [i, page] of pages.entries()) {
          await page.bringToFront()
          const state = await page.evaluate(async (id) => {
            const s = await window.copperbend.draw(id)
            await window.copperbend.level.device.idle()
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            return s
          }, shot)
          assert.equal(state.trees, state.counts.boughs + state.counts.crowns + state.counts.moments)
          assert.ok(state.trees > 0)
          const bytes = await page.screenshot()
          const file = id + (i ? '-after' : '-before') + '.png'
          if (!release) await writeFile(join(dir, file), bytes)
          frames.push({ bytes, state })
        }
        const [a, b] = frames
        assert.deepEqual(a.state.pose, b.state.pose)
        assert.deepEqual(a.state.counts, b.state.counts)
        const diff = difference(a.bytes, b.bytes)
        results.push({
          id,
          shot,
          api,
          height,
          counts: a.state.counts,
          before: hash(a.bytes),
          after: hash(b.bytes),
          ...diff,
        })
        if (release) {
          const original = reference.find((r) => r.id === id)
          assert.ok(original, id)
          assert.deepEqual(original.counts, a.state.counts)
          for (const [side, bytes] of [
            ['before', a.bytes],
            ['after', b.bytes],
          ]) {
            const archive = await readFile(join(dir, id + '-' + side + '.png'))
            assert.equal(hash(archive), original[side])
            // Chrome may encode identical uncompressed pixels differently.
            if (hash(bytes) !== original[side]) {
              const delta = difference(archive, bytes)
              results.at(-1)[side + 'Delta'] = delta
              console.log(id, side, delta)
              if (delta.changed)
                await writeFile(join(output, 'release-' + id + '-' + side + '.png'), bytes)
            }
          }
        }
        console.log(id, diff)
      }
      for (const page of pages) await page.close()
    }
  const result = release ? { source, label, results } : results
  await writeFile(
    release
      ? join(output, archived ? 'first-edition-check.json' : 'release.json')
      : join(dir, 'comparison.json'),
    JSON.stringify(result, null, 2),
  )
  assert.equal(results.length, 4 * shots.length)
  for (const r of results) {
    assert.ok(r.strong / ((r.height * r.height * 16) / 9) <= 0.0001, r.id)
    if (release) {
      assert.equal(r.beforeDelta?.changed ?? 0, 0, r.id + ' before')
      assert.equal(r.afterDelta?.changed ?? 0, 0, r.id + ' after')
    }
  }
})
