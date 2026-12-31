// Execute the real archived product session. The sole instrument is a hand-off
// at the layers=1 still loop. Never use this replay for throughput or input delay.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { fingerprint } from './build.mjs'
import { browserJob } from './device.mjs'
import { hash, fixture, policies } from '../03/collect.mjs'
import {
  playback,
  view,
  segments,
} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { verifySamples } from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const [
  label,
  apiList = 'webgpu,webgl2',
  ids = 'tower-fhd,basin-fhd,tower,basin,detail',
  variants = 'V,A,B',
  slices = 'start,end',
  dest = label,
] = process.argv.slice(2)
const root = resolve(
  'artifacts/virtualized-gi',
  label === 'V0' ? '03/20261231-v0' : '04/' + label,
  'standalone',
)
const out = join(import.meta.dirname, 'movement', dest)
const read = (file) => JSON.parse(readFileSync(file))
const R = read(
  join(
    import.meta.dirname,
    '../../../../rendering/precomputed-lighting/evidence/04/b0/moving-films.json',
  ),
)
const build = fingerprint(root)
if (label === 'V0')
  assert.equal(build, read(join(import.meta.dirname, '../03/v0.json')).builds.standalone)
const assets = join(root, 'assets')
const [file] = readdirSync(assets).filter((n) => /^hybrid-view-.*\.js$/.test(n))
const raw = readFileSync(join(assets, file), 'utf8')
// Keep the complete compiled session, all shader sources, the camera player
// and compositor byte-for-byte. Replace only who supplies the diagnostic loop.
let count = 0
const modified = raw.replace(
  /if\([\w$]+\.current=([\w$]+),[\w$]+\)\{let [\w$]+=([\w$]+)\(([\w$]+)\)\(`cold`\)/g,
  (before, s, fn, v) => {
    count++
    return before.replace(
      '{let ',
      '{window.giPlayback={session:' + s + ',play:' + fn + '(' + v + ')};return;let ',
    )
  },
)
assert.equal(count, 1)
const diagnostic = { chunk: file, original: hash(raw), withCallback: hash(modified) }
const points = [0, 1, 2, 119, 359, 719]
const programs = {
  all: segments,
  start: ['cold', 'revisit'],
  end: ['revisit', 'edit', 'undo'],
  change: ['edit', 'undo'],
  ...Object.fromEntries(segments.map((s) => [s, [s]])),
}
mkdirSync(out, { recursive: true })

function score(spec, entry, bytes, reference) {
  const { phase, i, frame } = entry
  const [w, h] = spec.size
  const pixels = w * h
  const name = phase === 'edit' ? 'edit' : 'cold'
  const sources = reference.observations.filter((row) => row.index === i && row.phase === name)
  assert.deepEqual(
    sources.map((s) => s.seed),
    [1306, 1879],
  )
  const records = []
  const pair = sources.map((s) => {
    const path = join(
      'artifacts/hybrid-lighting/04/motion-' + reference.solver,
      spec.id,
      name,
      String(i),
      String(s.seed),
    )
    const meta = readFileSync(path + '.json')
    assert.equal(hash(meta), s.record)
    const { errors, measurement: m } = JSON.parse(meta)
    assert.deepEqual([errors, m.key, m.frame, m.paths, m.spp], [[], s.key, frame, pixels * 256, 256])
    assert.equal(m.newPaths + m.reusedPaths, m.paths)
    records.push(m)
    const b = readFileSync(path + '.f32'),
      mask = readFileSync(path + '.u8')
    assert.equal(b.length, pixels * 8)
    assert.equal(mask.length, pixels)
    assert.equal(hash(b), s.sha256.packed)
    assert.equal(hash(mask), s.sha256.mask)
    return { v: new Float32Array(b.buffer, b.byteOffset, 2 * pixels), mask }
  })
  verifySamples(records, [1306, 1879])
  const [a, b] = pair
  assert(a.mask.equals(b.mask), 'reference support mismatch')
  const x = new Float32Array(bytes.buffer, bytes.byteOffset, 2 * pixels)
  const s = bytes.subarray(8 * pixels)
  const regions = {}
  for (const [key, [l, t, n, m]] of Object.entries({ full: [0, 0, w, h], ...spec.roi })) {
    let valid = 0,
      high = 0,
      positive = 0,
      missing = 0
    let errT = 0,
      refT = 0,
      varT = 0,
      errI = 0,
      refI = 0,
      varI = 0
    for (let y = t; y < t + m; y++)
      for (let col = l; col < l + n; col++) {
        const k = y * w + col,
          q = 2 * k
        const total = (a.v[q] + b.v[q]) / 2,
          indirect = (a.v[q + 1] + b.v[q + 1]) / 2
        refT += Math.abs(total)
        refI += Math.abs(indirect)
        errT += Math.abs(x[q] - total)
        errI += Math.abs(x[q + 1] - indirect)
        varT += Math.abs(a.v[q] - b.v[q])
        varI += Math.abs(a.v[q + 1] - b.v[q + 1])
        if (a.mask[k]) {
          valid++
          high += Number(s[k] === 3)
          positive += Number(s[k] >= 2)
          missing += Number(!s[k])
        }
      }
    const norm = (error, noise, ref) => {
      const den = Math.max(ref, 0.01 * n * m)
      assert(Number.isFinite((error + noise) / den))
      return { error: error / den, noise: noise / den, den }
    }
    regions[key] = {
      valid,
      high,
      positive,
      missing,
      total: norm(errT, varT, refT),
      indirect: norm(errI, varI, refI),
    }
  }
  return { reference: sources.map((r) => r.record), packed: hash(bytes), regions }
}

async function sample({ phases, points, policy, size, startAt, receiver }) {
  const { session, play } = window.giPlayback
  const n = size[0] * size[1]
  const y = (a, j) => 0.2126 * a[j] + 0.7152 * a[j + 1] + 0.0722 * a[j + 2]
  const pending = [],
    ledger = []
  let failure
  try {
    for (const phase of phases) {
      for (let i = 0; i < 720; i++) {
        if (performance.now() > startAt + 81000) return { ledger, timeout: true }
        if (pending.length === 2) await pending.shift()
        if (failure) throw failure
        const frame = play(phase, i)
        const { stats, grids, done } = await session.draw(frame, policy)
        if (stats.policy !== policy || stats.unsupported || stats.preparing || stats.pipeline !== policy)
          throw Error('policy mismatch')
        if (Object.values(grids).some(([w, h]) => w !== size[0] || h !== size[1]))
          throw Error('grid mismatch')
        ledger.push([
          phase,
          i,
          frame.sourceKey,
          frame.viewKey,
          frame.time,
          stats.epoch,
          stats.submitted,
          stats.support,
          stats.admitted,
          stats.published,
          stats.virtual?.selection ?? null,
        ])
        pending.push(
          done.catch((error) => {
            failure = error
          }),
        )
        if (!points[phase]?.includes(i)) continue
        await Promise.all(pending)
        if (failure) throw failure
        const layers = await session.layers(),
          mask = await session.confidence()
        if (mask.width !== size[0] || mask.height !== size[1] || layers.total.length !== 3 * n)
          throw Error('layer mismatch')
        const data = new Uint8Array(n * 9),
          floats = new Float32Array(data.buffer, 0, 2 * n)
        let outside = 0,
          peak = 0
        for (let k = 0; k < n; k++) {
          const c = mask.confidence[k]
          const total = y(layers.total, 3 * k),
            indirect = y(layers.indirect, 3 * k)
          if (!(
            Number.isFinite(total) &&
            total >= 0 &&
            Number.isFinite(indirect) &&
            indirect >= 0 &&
            c >= 0 &&
            c <= 1
          ))
            throw Error('invalid layer')
          floats[2 * k] = total
          floats[2 * k + 1] = indirect
          data[8 * n + k] = mask.surface[k] ? (c >= 0.8 ? 3 : c > 0 ? 2 : 1) : 0
          for (let j = k * 3; j < 3 * k + 3; j++) {
            const err = Math.abs(
              layers.emission[j] + layers.direct[j] + layers.indirect[j] - layers.total[j],
            )
            if (!Number.isFinite(err) || err > Math.max(0.0001, 0.001 * Math.abs(layers.total[j])))
              outside++
            peak = Math.max(err, peak)
          }
        }
        const ack = await fetch(receiver + '/' + phase + '-' + i, {
          method: 'POST',
          body: data,
          credentials: 'omit',
        })
        if (ack.status !== 204) throw Error('incomplete observation')
        await window.giRecord({
          phase,
          i,
          frame,
          stats,
          outside,
          peak,
          independent: policy === 'virtual',
        })
      }
    }
    await Promise.all(pending)
    if (failure) throw failure
    return { ledger, timeout: false }
  } finally {
    session.dispose()
  }
}

for (const id of ids.split(','))
  for (const api of apiList.split(','))
    for (const slice of slices.split(','))
      for (const variant of variants.split(',')) {
        const path = join(out, [id, api, slice, variant].join('-') + '.json.gz')
        if (existsSync(path)) continue
        if (existsSync(join('artifacts/virtualized-gi/04', 'pause-' + dest))) process.exit(2)
        const spec = fixture.views.find((r) => r.id === id),
          shot = view(id),
          play = playback(shot)
        const reference = R.views.find((v) => v.id === id)
        const size = spec.size
        const phases = programs[slice]
        const indices = Object.fromEntries(
          phases.filter((name) => slice !== 'end' || name !== 'revisit').map((name) => [name, points]),
        )
        const order = phases.flatMap((s) => (indices[s] ?? []).map((i) => s + '-' + i))
        const r = {
          id,
          api,
          variant,
          build,
          diagnostic,
          transport: 'local-binary',
          size,
          slice,
          phases,
          indices,
          records: [],
          errors: [],
          at: new Date().toISOString(),
        }
        console.log(r.at, id, api, slice, variant)
        const packed = []
        let server
        try {
          await browserJob(root, path, r, async (page, url) => {
            // Large base64 strings in the debugging channel perturb the transaction.
            // Accept one fixed-size local payload per frozen sample and no file paths.
            const path = '/' + randomUUID()
            const origin = new URL(url).origin
            const length = size[0] * size[1] * 9
            server = createServer((req, res) => {
              if (
                req.method !== 'POST' ||
                req.headers.origin !== origin ||
                req.url !== path + '/' + order[packed.length] ||
                packed.length !== r.records.length ||
                packed.length >= order.length ||
                Number(req.headers['content-length']) !== length
              ) {
                res.writeHead(400)
                res.end()
                return
              }
              const buffer = Buffer.alloc(length)
              const index = packed.length
              let offset = 0
              req.on('data', (chunk) => {
                offset += chunk.copy(buffer, offset)
              })
              req.on('end', () => {
                if (offset === length && index === packed.length) {
                  packed.push(buffer)
                  res.writeHead(204, {
                    'Access-Control-Allow-Origin': origin,
                    'Cache-Control': 'no-store',
                  })
                } else res.writeHead(400)
                res.end()
              })
              req.on('error', () => res.destroy())
            })
            server.listen(0, '127.0.0.1')
            await once(server, 'listening')
            const receiver = 'http://127.0.0.1:' + server.address().port + path
            await page.route('**/' + file, (route) =>
              route.fulfill({ body: modified, contentType: 'text/javascript' }),
            )
            await page.exposeFunction('giRecord', (entry) => {
              assert.equal(entry.phase + '-' + entry.i, order[r.records.length])
              assert.equal(packed.length, r.records.length + 1)
              r.records.push(entry)
            })
            await page.setViewportSize({ width: size[0] + 334, height: size[1] })
            await page.goto(
              url +
                '?' +
                new URLSearchParams({
                  sample: 'spatial-scan',
                  quality: 'path',
                  renderer: policies[variant],
                  api,
                  observation: id,
                  view: String(shot.shot + 1),
                  detail: shot.detail ? '1' : '0',
                  layers: '1',
                }),
            )
            await page.waitForFunction(() => window.giPlayback != null)
            const value = await page.evaluate(sample, {
              receiver,
              phases,
              points: indices,
              policy: policies[variant],
              size,
              startAt: 0,
            })
            r.ledger = value.ledger
            r.timeout = value.timeout
            assert(!r.timeout, 'diagnostic replay reached time limit')
            assert.equal(r.ledger.length, phases.length * 720)
            assert.equal(r.records.length, order.length)
          })
        } catch (e) {
          r.errors.push(String(e).slice(-750))
        } finally {
          server?.close()
          server?.closeAllConnections()
        }
        r.end = new Date().toISOString()
        try {
          for (const [n, entry] of r.records.entries()) {
            assert.deepEqual(entry.frame, play(entry.phase, entry.i))
            assert.equal(entry.stats.policy, policies[variant])
            Object.assign(entry, score(spec, entry, packed[n], reference))
          }
          for (const [n, row] of (r.ledger ?? []).entries()) {
            const [s, i, source, camera, t] = row
            const frame = play(s, i)
            assert.deepEqual(
              [s, i, source, camera, t],
              [phases[Math.floor(n / 720)], n % 720, frame.sourceKey, frame.viewKey, frame.time],
            )
          }
        } catch (e) {
          r.errors.push(String(e).slice(-700))
        }
        writeFileSync(path, gzipSync(JSON.stringify(r)), { flag: 'wx' })
        console.log(id, api, slice, variant, r.records.length, r.ledger?.length, r.errors)
        if (r.errors.length) process.exitCode = 1
      }
