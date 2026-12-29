import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { read, lines, hash } from './reference.mjs'
const [root, profiles = 'webgpu,webgl2', ...ids] = process.argv.slice(2)
const resolveDir = fileURLToPath(new URL('./', import.meta.url))
const contents = readFileSync(join(resolveDir, 'native-client.mjs'), 'utf8')
const script = hash(contents + '\n' + readFileSync(join(resolveDir, 'native-stats.mjs'), 'utf8'))
const revision = catalogRevision
const all = lines('after.jsonl').filter(
  (r) => r.family.startsWith('F') && (!ids.length || ids.includes(r.id)),
)
assert.equal(all.length, ids.length || 878)
for (const backend of profiles.split(','))
  for (const side of ['before', 'after']) {
    assert.ok(['webgpu', 'webgl2'].includes(backend))
    const output = join(root, 'native', backend, side)
    mkdirSync(output, { recursive: true })
    const jobs: {
      id: string
      side: string
      backend: string
      width: number
      height: number
      extentM: readonly [number, number]
      revision: string
      key: string
      digest: string
    }[] = []
    for (const { id, stage } of all) {
      const { key, digest } = read(join(root, side === 'before' ? 'A' : stage, id + '.json'))
      const basis = join(root, 'native/basis', id + '.json')
      assert.ok(existsSync(basis), id + ' has no reference grid')
      const { width, height, extentM } = read(basis)
      const filename = join(output, id + '.json')
      if (existsSync(filename)) {
        const prior = read(filename)
        assert.deepEqual(
          [
            prior.key,
            prior.revision,
            prior.digest,
            prior.script,
            prior.width,
            prior.height,
            prior.backend,
          ],
          [key, revision, digest, script, width, height, backend],
        )
        continue
      }
      jobs.push({ id, side, backend, width, height, extentM, revision, key, digest })
    }
    if (!jobs.length) continue
    await withGpuPage(
      { resolveDir, contents },
      async (page, { browser }) => {
        for (const [i, job] of jobs.entries()) {
          const { id } = job
          if (i % 25 === 0 || jobs.length <= 10) console.log(backend, side, i, id)
          const text = readFileSync(join(root, 'native', side + '-graphs', id + '.json'), 'utf8')
          assert.equal(hash(text), job.key, id)
          const sample = await page.evaluate((data) => (globalThis as any).measureGrid(data), {
            ...job,
            source: JSON.parse(text),
          })
          assert.equal(sample.digest, job.digest, id)
          assert.ok(sample.profile.visible > 0 && sample.profile.angles.every(Number.isFinite))
          const filename = join(output, id + '.json')
          writeFileSync(
            filename + '.part',
            JSON.stringify({ ...job, ...sample, script, browser: browser.version() }) + '\n',
          )
          renameSync(filename + '.part', filename)
        }
        await page.evaluate(() => (globalThis as any).closeGrid())
      },
      { gpu: 'profile' },
    )
    console.log(backend, side, jobs.length, 'grids')
  }
