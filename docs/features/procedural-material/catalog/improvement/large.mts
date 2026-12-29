// Measure one 2K bake per published state, separately from the editor latency run.
import { readFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { read, hash } from './reference.mjs'
import { batchSize, checkBatch, roster } from './large-report.mjs'
const [folder, library, mode] = process.argv.slice(2)
assert.ok(
  folder && library && (!mode || mode === '--probe' || mode === '--inputs' || mode === '--current'),
)
const root = resolve(folder),
  dir = join(root, 'large'),
  probe = mode === '--probe'
mkdirSync(dir, { recursive: true })
const contents = readFileSync(new URL('./large-client.mjs', import.meta.url), 'utf8')
const script = hash(contents)
const resolveDir = fileURLToPath(
  new URL('../../../../../examples/rendering/materials/sphere/', import.meta.url),
)
const catalog = read(join(library, 'index.json'))
const list = (file: string) =>
  readFileSync(join(root, file + '.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
const all = roster(
  mode === '--current'
    ? {
        graphs: list('frozen-graphs'),
        replay: list('replay'),
        revision: read(join(root, 'bytes.json')).catalogRevision,
      }
    : undefined,
)
assert.equal(catalog.revision, all[0].revision)
type RecordInput = (typeof all)[number]
const sources = new Map<string, string>()
for (const e of catalog.contents) {
  assert.match(e.id, /^[a-z0-9_-]+$/)
  for (const [i, entry] of e.packages.entries()) {
    const name = e.id + (entry.variant ? '~' + entry.variant : '')
    assert.equal(entry.path, e.id + '.' + i + '.json')
    const item = all[sources.size]
    assert.equal(item.name, name)
    assert.equal(item.bundle, entry.digest)
    const payload = readFileSync(join(library, entry.path), 'utf8')
    assert.equal(JSON.parse(payload).digest, item.bundle)
    sources.set(name, payload)
  }
}
assert.equal(all.length, sources.size)
console.log('installed', sources.size, catalog.revision)
if (mode === '--inputs') process.exit(0)
const cases = probe
  ? all.filter((row) =>
      [
        'aerial_asphalt_01',
        'concrete_wall_009',
        'rough_linen',
        'stained_pine',
        'brass~handle',
        'skin~balanced',
      ].includes(row.name),
    )
  : all
if (probe) assert.equal(cases.length, 6)
for (let offset = 0; offset < cases.length; offset += batchSize) {
  const index = offset / batchSize,
    records = cases.slice(offset, offset + batchSize)
  const out = join(dir, probe ? 'probe.json' : index + '.json')
  if (existsSync(out) && !probe) {
    checkBatch(read(out), records, index, script)
    continue
  }
  let build = ''
  const plugins: import('esbuild').Plugin[] = [
    {
      name: 'large-observer',
      setup(b) {
        b.onEnd((result) => {
          if (result.outputFiles) build = hash(result.outputFiles[0].contents)
        })
      },
    },
  ]
  for (let i = 0; ; i++) {
    try {
      const sheet = await withGpuPage(
        { resolveDir, contents },
        async (page, { browser }) => {
          const client = await browser.newBrowserCDPSession()
          const system = await client.send('SystemInfo.getInfo')
          const gpu = system.gpu.devices[0]
          await client.detach()
          await page.evaluate(() => (globalThis as any).openPair())
          const jobs = []
          const started = new Date().toISOString()
          for (const [pos, record] of records.entries() as IterableIterator<[number, RecordInput]>) {
            const glFirst = (offset + pos) % 2 === 1
            const sample = await page.evaluate((job) => (globalThis as any).largePair(job), {
              record,
              glFirst,
              payload: sources.get(record.name),
            })
            jobs.push({ input: record, glFirst, ...sample })
            console.log(offset + pos + 1, record.name, sample.ms.map(Math.round), sample.coverage)
          }
          return {
            index,
            started,
            browser: browser.version(),
            device: gpu.deviceString,
            driver: gpu.driverVersion,
            build,
            script,
            size: 2048,
            samples: 4,
            jobs,
          }
        },
        { gpu: 'profile', plugins },
      )
      checkBatch(sheet, records, index, script)
      writeFileSync(out + '.part', JSON.stringify(sheet) + '\n')
      renameSync(out + '.part', out)
      break
    } catch (e) {
      if (
        !(e instanceof Error) ||
        !/^(GPU lock is held|A GPU test or headless browser is already)/.test(e.message) ||
        i >= 600
      )
        throw e
      if (!(i % 30)) console.log(new Date().toISOString(), e.message)
      await new Promise((resolve) => setTimeout(resolve, 4500))
    }
  }
}
