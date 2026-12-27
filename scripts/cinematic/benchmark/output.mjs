import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capture, verify, outputInputs } from '../../../packages/cinematic-production/src/node.ts'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const now = () => performance.now()
function accepted(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function unpack(bytes, n) {
  const buffer = bytes.buffer
  let offset = bytes.byteOffset
  function take(Kind, count) {
    const field = new Kind(buffer, offset, count)
    offset += field.byteLength
    return field
  }
  const rgb = take(Uint8Array, n * 3),
    linear = take(Float32Array, n * 3),
    depth = take(Float32Array, n),
    ids = take(Uint32Array, n),
    pcm = take(Int16Array, 4000)
  assert.equal(offset, bytes.byteOffset + bytes.length)
  return { rgb, linear, depth, ids, pcm }
}
/** The timer includes opening an empty destination, warm-up and independent file re-opening. */
export async function produce(page, local, meta, frames, pilot) {
  const { api } = meta
  const width = 1392,
    height = 600,
    count = width * height
  const expected = JSON.parse(
    readFileSync('docs/features/cinematic-engine/evidence/03-integrated/' + api + '-retake.json'),
  )
  assert.equal(expected.amend, true)
  const inputs = outputInputs({
    source: hash(readFileSync('tests/cinematic/fixture.ts')),
    edit: { amend: true },
    plan: hash(readFileSync('docs/features/cinematic-engine/fixtures/02/scene.json')),
    assets: hash(readFileSync('tests/cinematic/stage.ts')),
    renderer: { api, bundle: meta.build },
  })
  const sync = []
  for (let i = 0; i < 5; i++) {
    const sent = now(),
      client = await page.evaluate(() => performance.now()),
      received = now()
    sync.push({ sent, client, received })
  }
  const start = now()
  const directory = mkdtempSync(join(tmpdir(), 'cine04-'))
  const job = {
    schema: 'cinematic.job.1',
    destination: join(directory, 'out'),
    scene: 'testScene',
    source: 'take7',
    revision: '7',
    view: 'main',
    api,
    width,
    height,
    samples: 4,
    cuts: [0, 240, 1080, 1800],
    frameRange: [frames[0], frames.at(-1) + 1],
    metadata: expected.profiles,
    auxiliary: true,
    inputs,
  }
  const observed = []
  let failure
  try {
    await page.evaluate((job) => globalThis.prepare(job), { ...job, destination: 'port' })
    const result = await capture(job, {
      inputs,
      authorize: () => true,
      async warmup(checkpoint, first) {
        try {
          await page.evaluate((a) => globalThis.warmup(...a), [checkpoint, first])
        } catch (e) {
          failure = e
          throw e
        }
      },
      async frame(frame, exposures) {
        try {
          const from = now()
          const bytes = await local.transfer(count * 23 + 8000, (key) =>
            page.evaluate((a) => globalThis.draw(...a), [frame, key]),
          )
          const fields = unpack(bytes, count)
          observed.push({
            frame,
            exposures,
            from,
            arrived: now(),
            bytes: bytes.length,
            heap: process.memoryUsage(),
            rgb: hash(fields.rgb),
            rawAux: hash(bytes.subarray(3 * count, 23 * count)),
          })
          return fields
        } catch (e) {
          failure = e
          throw e
        }
      },
    })
    if (failure) throw failure
    const publication = accepted(result)
    assert.equal(publication.written, frames.length)
    assert.equal(publication.reused, 0)
    const published = now()
    const verified = accepted(await verify(publication.manifest))
    assert.equal(verified.frames, frames.length)
    const reopened = now()
    const destination = job.destination
    const receipts = frames.map((f, i) => {
      const base = join(destination, 'frames', String(f).padStart(4, '0'))
      const row = JSON.parse(readFileSync(base + '.json'))
      const matched = row.png === expected.comparison.frames.find((a) => a.frame === f)?.reference
      const pcm = readFileSync(base + '.pcm')
      const impulse = new Int16Array(4000)
      impulse[0] = f + 1
      impulse[3999] = -f - 1
      assert.equal(row.start, f * 2000)
      assert(pcm.equals(Buffer.from(impulse.buffer)))
      const aux = readFileSync(base + '.aux')
      const offset = aux.indexOf(10) + 1
      assert(offset > 0)
      assert.equal(hash(aux.subarray(offset)), observed[i].rawAux)
      return { ...row, matched, checked: now(), header: JSON.parse(aux.toString('utf8', 0, offset)) }
    })
    const audio = hash(readFileSync(join(destination, 'audio.wav')))
    const files = readdirSync(destination, { recursive: true })
      .map((name) => [name, statSync(join(destination, name))])
      .filter(([, st]) => st.isFile())
      .map(([name, st]) => [name, st.size])
    const end = now()
    const browser = await page.evaluate(() => globalThis.closeCapture())
    return {
      ...browser,
      start,
      sync,
      published,
      reopened,
      end,
      wallMs: end - start,
      observed,
      receipts,
      files,
      key: publication.key,
      inputs,
      audio,
      audioMatch: pilot ? null : audio === expected.comparison.audio,
      exact: receipts.filter((r) => r.matched).length,
      samplesPerChannel: verified.samplesPerChannel,
    }
  } finally {
    // This directory was created exclusively for this invocation. Never remove a supplied path.
    rmSync(directory, { recursive: true, force: true })
  }
}
