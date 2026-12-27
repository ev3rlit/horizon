/** Serial Chrome checks for delayed residency, public broadcasts and strict offline delivery. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { boxMesh } from '../../packages/rendering/src/scene/meshes'
import {
  chunk,
  compileStreaming,
  grid,
  meters,
  streaming,
} from '../../packages/engine/src/streaming/index.js'
import { game, entity, component } from '../../packages/engine/src/composition/index.js'
import { memoryStore } from '../../packages/engine/src/persistence/store.js'
import { outputInputs, capture } from '../../packages/cinematic-production/src/node.js'
import { take } from './host-fixture.js'
import type { Assets, Visibility } from './visibility.entry'
import samples from '../../docs/features/cinematic-engine/fixtures/02/cases.json' with { type: 'json' }

type Api = 'webgpu' | 'webgl2'
type BrowserWindow = typeof window & { visibility: Visibility }
const hash = (buffer: Uint8Array) => createHash('sha256').update(buffer).digest('hex')
const fixture = samples.cases['P1-C']
const director = samples.cases['P4-A']
const evidence = resolve(
  import.meta.dirname,
  '../../docs/features/cinematic-engine/evidence/03-integrated',
)
function assets(root: string): Assets {
  const out: Assets = {}
  for (const [i, id] of [fixture.destination, ...director.shots].entries()) {
    const m = boxMesh(id, [0.5 + i * 0.2, 0.85, 0.5])
    const bytes = Buffer.from(
      JSON.stringify({
        id,
        positions: [...m.positions],
        normals: [...m.normals],
        uvs: [...m.uvs!],
        indices: [...m.indices],
      }),
    )
    writeFileSync(join(root, id), bytes, { flag: 'wx' })
    out[id] = { bytes: bytes.length, digest: hash(bytes) }
  }
  return out
}
function pixels(p: { hash: string; rgb: string }) {
  const bytes = Buffer.from(p.rgb, 'base64')
  assert.equal(bytes.length, 232 * 100 * 3)
  assert.equal(hash(bytes), p.hash)
  return bytes
}
async function exercise(api: Api) {
  const root = mkdtempSync(join(tmpdir(), 'cine-visibility-'))
  const store = memoryStore()
  const zone = game(entity('Zone', component('n', 0)))
  const map = compileStreaming(
    streaming(
      'Map',
      grid(meters(64)),
      chunk(fixture.active, 0, 0, zone),
      chunk(fixture.destination, -10, 0, zone),
    ),
  )
  let writes = 0
  const session = map.open({
    read: store.read,
    write(...args) {
      writes++
      return store.write(...args)
    },
  })
  try {
    const manifest = assets(root)
    take(await session.focus(0, 0))
    const live = take(session.get(fixture.active))
    const before = take(live.snapshot())
    return await withGpuPage(
      resolve(import.meta.dirname, 'visibility.entry.ts'),
      async (page, { browser }) => {
        const reads: string[] = []
        await page.route('**/visibility/*', async (route) => {
          const id = new URL(route.request().url()).pathname.split('/').at(-1)!
          reads.push(id)
          if (id === fixture.absent) {
            await wait(fixture.timeoutMs + 10)
            await route.fulfill({ status: 204 })
            return
          }
          if (!Object.hasOwn(manifest, id)) {
            await route.fulfill({ status: 403 })
            return
          }
          if (id === fixture.destination) {
            assert.deepEqual(take(map.select(-640, 0)), [fixture.destination])
            await wait(fixture.lateMs + 5)
          }
          await route.fulfill({
            status: 200,
            path: join(root, id),
            contentType: 'application/json',
            headers: { 'cache-control': 'no-store' },
          })
        })
        const late = await page.evaluate(
          ({ api, manifest }) => (window as BrowserWindow).visibility.late(api, manifest),
          { api, manifest },
        )
        assert.deepEqual(reads, [fixture.destination, fixture.destination])
        assert.deepEqual(late.areas, [0, -10])
        assert.deepEqual(
          late.displayed.map((d) => d.quality),
          ['safeView', 'markedProxy', 'exact', 'exact'],
        )
        const frames = late.displayed.map((row) => {
          pixels(row.pixels)
          return { quality: row.quality, receipt: row.receipt, hash: row.pixels.hash }
        })
        await page.reload()
        const output = join(root, 'output')
        let timeout: Awaited<ReturnType<Visibility['timeout']>> | undefined
        const timed = await capture(
          {
            schema: 'cinematic.job.1',
            scene: 'testScene',
            source: 'take7',
            revision: '7',
            view: 'master',
            api,
            width: 232,
            height: 100,
            samples: 1,
            cuts: [0],
            frameRange: [0, 1],
            destination: output,
          },
          {
            inputs: outputInputs({
              source: 'take7',
              edit: null,
              plan: fixture,
              assets: manifest,
              renderer: { api, view: 'timeout' },
            }),
            authorize: () => true,
            async frame() {
              timeout = await page.evaluate(
                (api) => (window as BrowserWindow).visibility.timeout(api),
                api,
              )
              throw new Error(timeout.code)
            },
          },
        )
        assert.ok(!timed.ok && timed.error.code === 'cine.missing', JSON.stringify(timed))
        assert.ok(timeout)
        const files = readdirSync(join(output, 'frames'))
        assert.deepEqual(files, [])
        const metadata = readdirSync(output, { withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => e.name)
        assert.deepEqual(metadata, ['job.sha256'])
        assert.deepEqual(reads, [fixture.destination, fixture.destination, fixture.absent])
        assert.equal(writes, 0)
        assert.deepEqual(session.active, [fixture.active])
        assert.deepEqual(take(live.snapshot()), before)
        const cases = []
        for (const hiddenX of director.hiddenX) {
          await page.reload()
          const i = reads.length
          const result = await page.evaluate(
            ({ api, manifest, hiddenX }) =>
              (window as BrowserWindow).visibility.watch(api, manifest, hiddenX),
            { api, manifest, hiddenX },
          )
          const requests = reads.slice(i)
          assert.deepEqual(requests, director.shots)
          cases.push({ ...result, requests })
        }
        const [a, b] = cases
        assert.deepEqual(a.decisions, b.decisions)
        assert.deepEqual(a.requests, b.requests)
        assert.equal(a.frames.length, 2)
        assert.equal(b.frames.length, a.frames.length)
        const compared = a.frames.map((row, i) => {
          const other = b.frames[i]
          assert.equal(row.input, other.input)
          assert.equal(row.id, other.id)
          const x = pixels(row.pixels),
            y = pixels(other.pixels)
          const first = x.findIndex((v, j) => v !== y[j])
          assert.equal(first, -1, 'different public RGB byte at ' + first)
          return {
            id: row.id,
            input: row.input,
            receipts: [row.receipt, other.receipt],
            hashes: [hash(x), hash(y)],
            equalBytes: x.length,
          }
        })
        return {
          api,
          browser: browser.version(),
          size: [232, 100],
          assets: manifest,
          reads,
          late: { ...late, displayed: frames, active: session.active, writes },
          master: { ...timeout, files, metadata },
          public: {
            hiddenX: director.hiddenX,
            requests: cases.map((c) => c.requests),
            decisions: a.decisions,
            compared,
          },
        }
      },
    )
  } finally {
    take(session.discard())
    rmSync(root, { recursive: true, force: true })
  }
}
const only = process.argv.find((a) => a.startsWith('--api='))?.slice(6)
if (only && only !== 'webgpu' && only !== 'webgl2') throw Error('Expected --api=webgpu or --api=webgl2')
for (const api of ['webgpu', 'webgl2'] as const) {
  if (only && only !== api) continue
  const result = await exercise(api)
  mkdirSync(evidence, { recursive: true })
  writeFileSync(join(evidence, api + '-visibility.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(api, result.late.latencyMs, result.master, result.public.compared)
}
