/** P5-B: seal both inputs in a producer process, then consume their files on each backend. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSource, record, type Stage, type TakeHeader } from '@everlight/cinematic-production'
import type { Result } from '../../packages/engine/src/cinematic/result.js'
import { worldAt } from './stage.js'
import type { shoot } from './sources.entry.js'

const width = 232,
  height = 100
const files = ['take7', 'stage1'] as const
type Series = Awaited<ReturnType<typeof shoot>>
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
function get<T>(value: Result<T>) {
  if (!value.ok) throw Error(JSON.stringify(value.error))
  return value.value
}

// The file grid spans the 24-frame lead-in and the full 48-frame retake interval.
function produce(dir: string, id: (typeof files)[number]) {
  const header: TakeHeader = {
    id,
    scene: ['testScene', 1],
    scope: ['testWorld', 3],
    revision: id === 'take7' ? 7 : 1,
    clock: { rate: [60, 1], origin: [0, 1] },
    grant: 'public1',
    seed: 71,
    roles: [
      ['target', 'cameraTarget', 1],
      ['actor', 'actorPose', 1],
      ['set', 'cartAndPanel', 1],
      ['pcm', 'stereoImpulse', 1],
    ],
  }
  const ticks = [6360, 6541] as const
  const rows = Array.from({ length: ticks[1] - ticks[0] }, (_, index) => {
    const tick = ticks[0] + index
    const { instances } = worldAt(tick)
    const delta = id === 'stage1' && tick >= 6480 ? 0.8 : 0
    const actor = instances
      .filter((p) => ['red', 'chest', 'left', 'right'].includes(p.id))
      .map((p) => ({
        ...p,
        position: [p.position[0] + delta, p.position[1], p.position[2]],
      }))
    const set = instances.filter((p) => p.id === 'cart' || p.id === 'panel')
    return {
      target: [0, 1, 0],
      actor,
      set,
      pcm: [6478, 6481, 6483].includes(tick) ? [tick, -tick] : null,
    }
  })
  const tracks = header.roles.map(([role]) => ({
    role,
    space: 'testWorld',
    originRevision: 2,
    dependencies: { rig: 'testRig1', set: 'testGeometry1' },
    samples: rows.map((row) => row[role as keyof typeof row]),
  }))
  const file = () => {
    if (id === 'stage1') return { ...header, schema: 'cinematic.stage.1', tracks, ticks } satisfies Stage
    const writer = get(record(header, (info) => info.grant === 'public1'))
    for (const track of tracks)
      get(writer.append({ ...track, ticks, birth: 1, encoding: 'json1', gaps: [], events: [] }))
    return get(writer.stop())
  }
  const encoded = file()
  const body = JSON.stringify(encoded)
  writeFileSync(join(dir, id + '.json'), body, { flag: 'wx' })
  const source = get(openSource(encoded, (info) => info.grant === 'public1'))
  return {
    id,
    schema: encoded.schema,
    sha256: hash(body),
    digest: source.digest,
    bytes: Buffer.byteLength(body),
  }
}

function check(backend: Series, inputs: ReturnType<typeof produce>[]) {
  assert.deepEqual(
    backend.map((row) => row.id),
    files,
  )
  for (const [index, r] of backend.entries()) {
    assert.equal(r.digest, inputs[index].digest)
    assert.deepEqual([r.deniedOpen, r.deniedRead, r.deniedOutput], Array(3).fill('cine.authority'))
    assert.deepEqual([r.renderCalls, r.audioCalls], [15, 6])
    assert.deepEqual(r.callsBefore, [r.renderCalls, r.audioCalls])
    assert.equal(r.rows.length, 6)
    for (const row of r.rows) {
      const { frame, samples, trace } = row
      const offsets = samples === 1 ? [0] : [-3, -1, 1, 3]
      assert.deepEqual(
        trace.map((t) => t.numerator),
        offsets.map((o) => 16 * frame + o),
      )
      assert.deepEqual(
        trace.map((t) => t.tick),
        offsets.map((o) => Math.floor(((16 * frame + o) * 60) / 384)),
      )
      assert.ok(row.maxError <= 1 && row.max - row.min > 8, JSON.stringify(row))
      // Expected positions in each frame, in interleaved 16-bit channels, independent of file packing.
      const pcm = Buffer.alloc(8000)
      const [offset, left] = frame === 2591 ? [400, 6478] : frame === 2592 ? [800, 6481] : [400, 6483]
      pcm.writeInt16LE(left, offset * 4)
      pcm.writeInt16LE(-left, offset * 4 + 2)
      assert.equal(row.pcm, hash(pcm))
    }
  }
  const [take, stage] = backend
  for (const [i, a] of take.rows.entries()) {
    const b = stage.rows[i]
    assert.deepEqual([a.frame, a.samples, a.pcm], [b.frame, b.samples, b.pcm])
    for (const [j, x] of a.trace.entries()) {
      const y = b.trace[j]
      assert.deepEqual([x.target, x.set], [y.target, y.set])
      assert.equal(x.actor === y.actor, x.tick < 6480)
      assert.equal(
        x.linear === y.linear,
        x.tick < 6480,
        'Unexpected linear sample at ' + x.numerator + '/384',
      )
    }
    assert.equal(a.display === b.display, a.frame === 2591, 'Display equality at ' + a.frame)
  }
  const boundary = stage.rows.filter((row) => row.frame === 2592)
  assert.deepEqual(
    boundary.map((row) => row.samples),
    [1, 4],
  )
  assert.notEqual(
    boundary[0].display,
    boundary[1].display,
    'Half-shutter actor change must affect the average',
  )
}

async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'cine-source-'))
  try {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), '--seal', dir],
      { encoding: 'utf8' },
    )
    assert.equal(child.status, 0, child.stderr)
    const inputs: ReturnType<typeof produce>[] = JSON.parse(child.stdout)
    const records = files.map((id, index) => {
      const body = readFileSync(join(dir, id + '.json'), 'utf8')
      assert.equal(hash(body), inputs[index].sha256)
      const source = get(openSource(JSON.parse(body), (info) => info.grant === 'public1', 'publish'))
      assert.equal(source.header.id, id)
      assert.equal(source.digest, inputs[index].digest)
      return body
    })
    const { withGpuPage } = await import('../../packages/rendering/tools/gpu-page.js')
    const evidence = resolve(
      import.meta.dirname,
      '../../docs/features/cinematic-engine/evidence/03-integrated',
    )
    mkdirSync(evidence, { recursive: true })
    for (const api of ['webgpu', 'webgl2'] as const) {
      const result = await withGpuPage(
        resolve(import.meta.dirname, 'sources.entry.ts'),
        async (page, { browser }) => {
          const sources = await page.evaluate(
            (input) => (globalThis as unknown as { shoot: typeof shoot }).shoot(input),
            { api, width, height, files: records },
          )
          return {
            api,
            browser: browser.version(),
            width,
            height,
            inputs,
            frameRange: [2591, 2594],
            channel: 'scene.resolved',
            fps: 24,
            shutterDenominator: 384,
            audio: { rate: 48000, channels: 2, samplesPerChannel: 6000 },
            sources,
          }
        },
      )
      check(result.sources, inputs)
      const path = join(evidence, api + '-sources.json')
      writeFileSync(path, JSON.stringify(result, null, 2) + '\n')
      assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), result)
      console.log(
        api,
        result.sources.map(({ id, renderCalls, audioCalls }) => ({ id, renderCalls, audioCalls })),
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[2] === '--seal')
  process.stdout.write(JSON.stringify(files.map((id) => produce(process.argv[3], id))))
else await run()
