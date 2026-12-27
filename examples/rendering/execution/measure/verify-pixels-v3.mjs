// Offline 05 audit. Use the recorded PNGs, depth and per-view decisions, never the 04 aggregators.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { inflateRawSync } from 'node:zlib'
import { isDeepStrictEqual } from 'node:util'

const hash = () => createHash('sha256')
const digest = (bytes) => hash().update(bytes).digest('hex')
const indices = Array.from({ length: 31 }, (_, i) => i)
const published = new URL('../../../../docs/features/rendering/v3/measurements/', import.meta.url)
const record = (name) => JSON.parse(readFileSync(new URL(name + '.json', published)))
const apis = ['webgpu', 'webgl2']

// The fixed yard moves at frame 7. A single slot alternates with lighting after that.
// Check against the expected slots, even if all six visits were shifted identically.
export function skySlots(hz, parts) {
  assert.ok((hz === 8 && parts === 4) || ([30, 60].includes(hz) && parts === 1))
  let light = 0,
    done = 0,
    source = 0,
    tick = 0,
    part = 0
  return indices.map((i) => {
    const take = hz === 60 ? i <= 7 || i % 2 === 1 : i % 2 === 0 && (hz === 30 || i >= 8)
    const work = i === 0 ? parts : Number(take)
    if (i >= 7 && !take) light = i
    if (work && !part) tick = Math.floor((i * hz) / 60)
    part = (part + work) % parts
    if (work && !part) {
      done = i
      source = i === 0 ? 0 : i - 2 * (parts - 1)
    }
    return { work, light, done, source, tick, part }
  })
}

export function checkView(sequence, config) {
  const { width, height, hz, parts } = config
  assert.equal(sequence.length, indices.length)
  const slots = skySlots(hz, parts)
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9)
  for (const [i, row] of sequence.entries()) {
    const t = Math.round((i * 1e6) / 60)
    const wind = (2 * t + 2 * Math.max(0, t - 250000)) / 1e6
    assert.deepEqual([row.seq, row.through, row.tick, row.revision], [i, t, 2 * i, 2 * i + 1])
    near(row.drift, wind)
    const distance = Math.max(0, wind - 0.2)
    const altitude = (17 * Math.PI) / 180 + distance / 50
    const turn = (97 * Math.PI) / 180
    near(row.position[0], 1.5 + distance / 5)
    assert.deepEqual(row.position.slice(1), [2.041908541958372, 12.5])
    near(row.direction[0], Math.sin(turn) * Math.cos(altitude))
    near(row.direction[1], -Math.sin(altitude))
    near(row.direction[2], Math.cos(turn) * Math.cos(altitude))
    for (const size of [row.outputSize, row.renderSize]) assert.deepEqual(size, [width, height])
    const { work, light, done, source, tick, part } = slots[i]
    const sky = row.cycles.find((c) => c.id === 'atmosphere.sky')
    const env = row.cycles.find((c) => c.id === 'lighting.environment')
    assert.deepEqual(sky, row.sky)
    assert.deepEqual(
      [sky.parts, sky.charged, sky.tick, sky.part, sky.completed, row.published, row.age],
      [work, i ? work : 0, tick, part, done, source, i - source],
      'sky at frame ' + i,
    )
    assert.deepEqual(
      [env.completed, env.parts, env.charged],
      [light, Number(i === light), Number(i > 0 && i === light)],
    )
    assert.equal(
      row.cycles.reduce((n, c) => n + c.charged, 0),
      i ? work + Number(i === light) : 0,
    )
  }
}

export function checkFiles(names) {
  assert.deepEqual(
    names.filter((n) => n.endsWith('.png')).sort(),
    indices.map((n) => n + '.png').sort(),
    'PNG sequence',
  )
}

function capture(root, file, session, config) {
  const path = join(root, file)
  const raw = readFileSync(path)
  const { api, adapter, kind, browser, data } = JSON.parse(raw)
  assert.deepEqual(
    [api, kind, browser, data.extent],
    [file.split('-')[0], 'day', session.browser, 'full'],
  )
  assert.deepEqual(data.config, config)
  const { width, height } = config
  assert.deepEqual(data.tape, { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 })
  assert.deepEqual(adapter.viewport, { width, height, dpr: 1 })
  assert.deepEqual(adapter.key, session.key)
  assert.deepEqual(
    data.runs.map((r) => r.role),
    ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture'],
  )
  const frames = data.runs.at(-1).sequence
  for (const run of data.runs) {
    checkView(run.sequence, config)
    for (const [i, f] of run.sequence.entries()) assert.deepEqual(f.cycles, frames[i].cycles)
  }
  assert.equal(digest(raw), session.sha256)
  const maskBytes = readFileSync(path + '.regions.json')
  const masks = JSON.parse(maskBytes)
  const regionsSha256 = digest(maskBytes)
  assert.deepEqual(
    [masks.codec, masks.key, masks.width, masks.height, masks.frames.length],
    ['yard-depth-f32le-v1', adapter.key, width, height, 31],
  )
  assert.equal(regionsSha256, session.files.masks)
  const ages = frames.map((f) => f.age)
  const sorted = ages.toSorted((a, b) => a - b)
  const completion = frames.filter((f) => f.sky.completed === f.seq).map((f) => [f.published, f.seq])
  const windLag = frames.find((f) => f.published >= 15).seq - 15
  checkFiles(readdirSync(path + '.frames'))
  const rawHash = hash(),
    rgbaHash = hash()
  return {
    file,
    config,
    frames,
    ages,
    windLag,
    frame(i) {
      const bytes = readFileSync(join(path + '.frames', i + '.png'))
      rawHash.update(bytes)
      const image = PNG.sync.read(bytes)
      assert.deepEqual([image.width, image.height], [width, height])
      rgbaHash.update(image.data)
      const { packed, sha256, shore, rock, ...stamp } = masks.frames[i]
      for (const key of [
        'seq',
        'through',
        'tick',
        'revision',
        'position',
        'direction',
        'drift',
        'age',
        'published',
        'sky',
        'outputSize',
        'renderSize',
      ])
        assert.deepEqual(stamp[key], frames[i][key])
      const depth = inflateRawSync(Buffer.from(packed, 'base64'), {
        maxOutputLength: width * height * 4,
      })
      assert.equal(digest(depth), sha256)
      assert.equal(depth.length, width * height * 4)
      const ids = new Int8Array(width * height)
      let wet = 0,
        stone = 0
      for (let p = 0; p < ids.length; p++) {
        const z = depth.readFloatLE(p * 4)
        if (!(Math.abs(z) <= 1)) throw Error('depth outside clip range')
        ids[p] = Math.sign(z)
        if (z > 0) wet++
        else if (z < 0) stone++
      }
      assert.ok(wet && stone)
      assert.deepEqual([wet, stone], [shore, rock])
      return { ids, rgba: image.data }
    },
    finish() {
      assert.equal(rawHash.digest('hex'), session.files.png)
      return {
        file,
        api,
        name: data.name,
        native: true,
        regionsSha256,
        sha256: rgbaHash.digest('hex'),
        completion,
        age: { n: 31, p50: sorted[15], p95: sorted[29], p99: sorted[30] },
        maxAge: sorted[30],
        windLag,
      }
    },
  }
}

// Mark both sides of every adjacent tag change, then dilate by one Manhattan step.
export function bands(ids, width) {
  const edge = new Uint8Array(ids.length)
  function mark(a, b) {
    if (ids[a] === ids[b]) return
    const bits = (ids[a] > 0 || ids[b] > 0 ? 1 : 0) | (ids[a] < 0 || ids[b] < 0 ? 2 : 0)
    edge[a] |= bits
    edge[b] |= bits
  }
  for (let p = 0; p < ids.length; p++) {
    if (p % width) mark(p, p - 1)
    if (p >= width) mark(p, p - width)
  }
  const out = edge.slice()
  for (let p = 0; p < ids.length; p++)
    if (edge[p]) {
      if (p % width) out[p - 1] |= edge[p]
      if ((p + 1) % width) out[p + 1] |= edge[p]
      if (p >= width) out[p - width] |= edge[p]
      if (p + width < ids.length) out[p + width] |= edge[p]
    }
  return out
}

// Recover the upper one percent from the large-error end, keeping first ties in raster order.
function stats(width) {
  const bins = new Uint32Array(511)
  let first = null,
    peak = null
  return {
    add(value, frame, pixel, channel) {
      const error = Math.abs(value)
      bins[error]++
      if (!peak || error > peak.error || (error && !first)) {
        const where = { frame, x: pixel % width, y: Math.floor(pixel / width), channel, error }
        if (error && !first) first = where
        if (!peak || error > peak.error) peak = where
      }
    },
    summary() {
      const n = bins.reduce((a, b) => a + b)
      assert.ok(n)
      const sum = bins.reduce((a, b, i) => a + b * i, 0)
      const above = (v) => bins.reduce((a, b, i) => a + (i > v ? b : 0), 0)
      let p99 = 510,
        skip = Math.floor(n / 100)
      while (skip >= bins[p99]) skip -= bins[p99--]
      return {
        n,
        mean: sum / n,
        p99,
        max: peak.error,
        first,
        peak,
        changed: n - bins[0],
        aboveOne: above(1),
        aboveEight: above(8),
        above32: above(32),
      }
    },
  }
}

export function differences(width, height) {
  const fixed = [
    [113, 148],
    [263, 140],
  ].map(([x, y]) => ({
    id: x + ',' + y,
    center: [Math.floor(((2 * x + 1) * width) / 640), Math.floor(((2 * y + 1) * height) / 360)],
  }))
  const make = () => ({ all: stats(width), still: stats(width), motion: stats(width) })
  const whole = make()
  const groups = [make(), make(), make(), make()]
  const last = new Int16Array(width * height * 3)
  const mask = new Uint8Array(width * height)
  for (const [
    i,
    {
      center: [x, y],
    },
  ] of fixed.entries())
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) mask[(y + dy) * width + x + dx] |= 4 << i
  return {
    sample(frame, a, b) {
      const outlines = bands(a.ids, width)
      for (let p = 0; p < a.ids.length; p++) {
        if (a.ids[p] && a.ids[p] !== b.ids[p]) throw Error('lost reference visibility at ' + p)
        const bits = outlines[p] | mask[p]
        for (let c = 0; c < 3; c++) {
          const d = b.rgba[4 * p + c] - a.rgba[4 * p + c]
          const change = frame <= 6 ? d : d - last[3 * p + c]
          last[3 * p + c] = d
          whole.all.add(d, frame, p, c)
          ;(frame <= 6 ? whole.still : whole.motion).add(change, frame, p, c)
          if (bits)
            for (let k = 0; k < 4; k++)
              if (bits & (1 << k)) {
                const g = groups[k]
                g.all.add(d, frame, p, c)
                ;(frame <= 6 ? g.still : g.motion).add(change, frame, p, c)
              }
        }
      }
    },
    summary() {
      const values = ({ all, still, motion }) => ({
        all: all.summary(),
        still: still.summary(),
        motion: motion.summary(),
      })
      return {
        metrics: values(whole),
        regions: {
          fixed,
          absent: ['wheel'],
          missing: [],
          groups: {
            shore: values(groups[0]),
            rock: values(groups[1]),
            [fixed[0].id]: values(groups[2]),
            [fixed[1].id]: values(groups[3]),
            wheel: { all: null, still: null, motion: null },
          },
        },
      }
    },
  }
}

function judgment(a, b, mode, { all, still, motion }) {
  const sameSchedule = isDeepStrictEqual(
    a.frames.map((f) => f.sky),
    b.frames.map((f) => f.sky),
  )
  const maxExtraAge = Math.max(...b.ages.map((age, i) => age - a.ages[i]))
  const variable = mode === 'settings' ? (b.config.hz === 30 ? 'hz' : 'probeSize') : null
  const pass =
    mode === 'code'
      ? sameSchedule &&
        Math.max(still.mean, motion.mean) <= 0.25 &&
        Math.max(still.p99, motion.p99, all.p99) <= 1
      : mode === 'settings'
        ? Math.max(still.mean, motion.mean) <= 1 && maxExtraAge <= 1 && b.windLag - a.windLag <= 1
        : null
  return {
    pass,
    complete: true,
    variable,
    sameSchedule,
    maxExtraAge,
    still,
    motion,
    all,
    peak: all.peak,
  }
}

// Decode every file once per resolution and keep just one frame from each camera in memory.
function batch(root, runs, configs, pairs) {
  const sources = new Map()
  for (const [file, config] of configs) {
    const session = runs.find((s) => s.file === file)
    sources.set(file, capture(root, file, session, config))
  }
  const { width, height } = configs.values().next().value
  const metrics = pairs.map(() => differences(width, height))
  for (const i of indices) {
    const frame = new Map()
    for (const [file, source] of sources) frame.set(file, source.frame(i))
    for (const [k, { left, right }] of pairs.entries())
      metrics[k].sample(i, frame.get(left), frame.get(right))
  }
  const images = new Map()
  for (const [name, source] of sources) images.set(name, source.finish())
  return pairs.map(({ left, right, mode, witness }, k) => {
    const a = sources.get(left),
      b = sources.get(right)
    const { metrics: result, regions } = metrics[k].summary()
    const summary = judgment(a, b, mode, result)
    assert.deepEqual(summary, witness.summary, left + ' vs ' + right)
    for (const key of Object.keys(regions))
      assert.deepEqual(regions[key], (witness.regions ?? witness)[key], left + ' local ' + key)
    assert.deepEqual(images.get(left), witness.reference)
    assert.deepEqual(images.get(right), witness.candidate)
    return { left, right, mode, summary, regions }
  })
}

function verifyScreens(root) {
  const results = []
  const { inputs, pairs } = record('screens')
  const { runs } = record('baseline')
  assert.equal(Object.keys(inputs).length, 32)
  assert.equal(pairs.length, 48)
  for (const [width, base, reference] of [
    [160, 'half', 'referenceHalf'],
    [320, 'base', 'reference'],
    [1280, 'base720', 'reference720'],
    [1920, 'base1080', 'reference1080'],
  ]) {
    const configs = new Map(),
      checks = []
    const file = (api, setting, n) => [api, setting, n].join('-') + '.json'
    const add = (mode, left, right) => {
      const item = pairs.find((p) => p.mode === mode && p.left === left && p.right === right)
      assert.ok(item)
      checks.push({
        mode,
        left,
        right,
        witness: { ...item, reference: inputs[left], candidate: inputs[right] },
      })
    }
    for (const api of apis) {
      for (const setting of [base, reference]) {
        for (const n of [1, 2])
          configs.set(file(api, setting, n), {
            hz: setting === base ? 8 : 60,
            parts: setting === base ? 4 : 1,
            width,
            height: (width * 9) / 16,
            views: 1,
          })
        add('code', file(api, setting, 1), file(api, setting, 2))
      }
      for (const n of [1, 2]) add('baseline', file(api, reference, n), file(api, base, n))
    }
    for (const setting of [base, reference])
      for (const n of [1, 2]) add('api', file('webgpu', setting, n), file('webgl2', setting, n))
    results.push(...batch(join(root, 'measured'), runs, configs, checks))
    console.error(width, 'baseline pairs OK', checks.length)
  }
  for (const tag of ['r1', 'r2', 'r3']) {
    const { report, pairs } = record(tag)
    assert.equal(pairs.length, 4)
    const file = (api, order, side) => [api, tag, order, side].join('-') + '.json'
    const configs = new Map(),
      checks = []
    const mode = tag === 'r3' ? 'code' : 'settings'
    for (const order of ['AB', 'BA']) {
      for (const api of apis) {
        for (const side of ['A', 'B'])
          configs.set(file(api, order, side), {
            hz: tag === 'r2' && side === 'B' ? 30 : 60,
            parts: 1,
            width: 320,
            height: 180,
            views: 1,
            ...(tag === 'r1' && side === 'B' && { probeSize: 64 }),
          })
        const left = file(api, order, 'A'),
          right = file(api, order, 'B')
        const witness = pairs.find((p) => p.order === order && p.cost.api === api).image
        assert.equal(witness.mode, mode)
        checks.push({ mode, left, right, witness })
      }
      if (tag === 'r3')
        for (const side of ['A', 'B']) {
          const witness = record('r3-api').find((p) => p.order === order && p.side === side)
          checks.push({
            mode: 'api',
            left: file('webgpu', order, side),
            right: file('webgl2', order, side),
            witness,
          })
        }
    }
    results.push(
      ...batch(join(root, tag === 'r1' ? 'candidate' : tag, 'measured'), report.runs, configs, checks),
    )
    console.error(tag, 'candidate pairs OK', checks.length)
  }
  return results
}

function checkFaults(root) {
  for (const api of apis) {
    const path = join(root, 'measured', api + '-base-1.json')
    const names = readdirSync(path + '.frames')
    checkFiles(names)
    assert.throws(() => checkFiles(names.filter((n) => n !== '17.png')), /PNG sequence/)

    const { config, runs } = JSON.parse(readFileSync(path)).data
    for (const { sequence } of runs) {
      checkView(sequence, config)
      const late = structuredClone(sequence)
      // Keep stale sky fields mutually consistent. The slot oracle must still reject them.
      const row = late[22]
      row.sky = { ...late[21].sky }
      row.cycles[row.cycles.findIndex((c) => c.id === row.sky.id)] = row.sky
      row.published = late[21].published
      row.age = 22 - row.published
      assert.throws(() => checkView(late, config), /sky at frame 22/)
    }
    console.log(api, 'rejected missing PNG 17 and late sky at 22 in', runs.length, 'runs')
  }
}

if (import.meta.main) {
  assert.ok(process.argv[2], 'verify-pixels-v3.mjs <execution-v2-04/rd> [--faults]')
  if (process.argv[3] === '--faults') checkFaults(process.argv[2])
  else console.log(JSON.stringify(verifyScreens(process.argv[2])))
}
