/** Inspect retention in a disposable test page over repeated open/close cycles.
 * Only the synthetic fixture gets a weak-reference tap. No driver times or heap
 * snapshots are published, only aggregate shallow byte counts by V8 type. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { withGpuPage } from '../gpu-page'
import { within } from '../gpu-guard'
import { sha } from '../radiance-continuous-ledger'
import type { ScreenHost } from '../../tests/gpu/radiance-screen.entry'

type Snapshot = {
  snapshot: { meta: { node_fields: string[]; node_types: unknown[] } }
  nodes: number[]
}
function allocation(text: string) {
  const {
    snapshot: { meta },
    nodes,
  }: Snapshot = JSON.parse(text)
  const fields = meta.node_fields
  const index = fields.indexOf('type'),
    bytes = fields.indexOf('self_size')
  const kinds = meta.node_types[index] as string[]
  assert(index >= 0 && bytes >= 0 && Array.isArray(kinds) && nodes.length % fields.length === 0)
  const buckets: Record<string, number> = Object.fromEntries(kinds.map((k) => [k, 0]))
  for (let i = 0; i < nodes.length; i += fields.length)
    buckets[kinds[nodes[i + index]]] += nodes[i + bytes]
  return buckets
}
const [api, id] = process.argv.slice(2),
  trial = Number(id)
assert(api === 'webgpu' || api === 'webgl2')
assert([1, 2, 3].includes(trial))
const entry = 'packages/rendering/tests/gpu/radiance-screen.entry.ts'
type Context = typeof globalThis &
  ScreenHost & {
    watch: (items: Record<string, object>) => void
    observed: Record<string, WeakRef<object>>[]
  }
let build = ''
const report = await withGpuPage(
  entry,
  (page, { browser }) =>
    within('resource lifetimes', 120000, async () => {
      const client = await page.context().newCDPSession(page)
      await client.send('HeapProfiler.enable')
      await page.evaluate(() => {
        const g = globalThis as Context
        g.observed = []
        g.watch = (items) => {
          g.observed.push(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, new WeakRef(v)])))
        }
      })
      const take = async () => {
        const chunks: string[] = []
        const append = ({ chunk }: { chunk: string }) => chunks.push(chunk)
        client.on('HeapProfiler.addHeapSnapshotChunk', append)
        try {
          await client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
          return allocation(chunks.join(''))
        } finally {
          client.off('HeapProfiler.addHeapSnapshotChunk', append)
        }
      }
      const samples = []
      for (let cycle = 0; cycle <= 10; cycle++) {
        if (cycle) {
          const bytes: number[] = await page.evaluate(async (api) => {
            if (api !== 'webgpu' && api !== 'webgl2') throw Error('Unknown device')
            const screen = await (globalThis as Context).openScreen(api)
            const uploads = []
            try {
              for (let i = 0; i < 12; i++) {
                await new Promise<number>((ok) => requestAnimationFrame(ok))
                uploads.push(screen.draw(719).uploadBytes)
              }
            } finally {
              screen.dispose()
              document.body.replaceChildren()
            }
            return uploads
          }, api)
          assert.deepEqual(bytes, [526776, ...Array(11).fill(0)])
        }
        for (let i = 0; i < 2; i++) {
          await page.evaluate(
            () =>
              new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
          )
          await client.send('HeapProfiler.collectGarbage')
        }
        const usage = await client.send('Runtime.getHeapUsage')
        const dom = await client.send('Memory.getDOMCounters')
        const survivors = await page.evaluate(() => {
          const g = globalThis as Context
          return g.observed.map((row) => Object.keys(row).filter((k) => row[k].deref() !== undefined))
        })
        assert.equal(survivors.length, cycle)
        const shallow = [0, 1, 5, 10].includes(cycle) ? await take() : null
        samples.push({ cycle, usage, dom, survivors, shallow })
      }
      await client.detach()
      return {
        api,
        trial,
        session: randomUUID(),
        browser: browser.version(),
        build,
        fixture: sha(readFileSync(entry)),
        samples,
      }
    }),
  {
    gpu: 'profile',
    viewport: { width: 1920, height: 1080 },
    plugins: [
      {
        name: 'watch-disposal',
        setup(builder) {
          builder.onLoad({ filter: /radiance-screen\.entry\.ts$/ }, ({ path }) => {
            const before = readFileSync(path, 'utf8')
            const anchor = 'return { draw, capture, chunk, scanline, transfer, dispose }'
            assert.equal(before.split(anchor).length, 2)
            const contents = before.replace(
              anchor,
              'globalThis.watch({source,tiles,grant,pass,view,canvas,renderer,device,draw})\n    ' +
                anchor,
            )
            return { contents, loader: 'ts' }
          })
          builder.onEnd((result) => {
            if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
          })
        },
      },
    ],
  },
)
console.log(JSON.stringify(report))
