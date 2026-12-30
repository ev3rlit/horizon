// Actual fixed-camera edits for looking at shape, direct lighting and pigment separately.
// All measurements below use linear data. The optional warm print is only for viewing.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { png } from '@everlight/cinematic-production/node'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { printLook } from '../../../../examples/rendering/spatial-scan/print-look.ts'
import { digest, mean, read, zones } from './metrics.mjs'
const [folder, report, ...names] = process.argv.slice(2)
const { still } = read('shots')
const layers = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'variance',
  'counts',
  'normal',
  'instance',
  'depth',
]
const spp = 64
mkdirSync(folder, { recursive: true })
const policy = scanPolicy(spp, still.seed)
const plan = nativeExecutor({ workers: 8 })
const luminosity = (buffer, j) =>
  0.2126 * buffer[3 * j] + 0.7152 * buffer[3 * j + 1] + 0.0722 * buffer[3 * j + 2]
const reportFor = async (name, patch, baseline) => {
  const frame = scanFrame(name === 'structure' ? 0 : 1, { detail: name === 'detail', ...patch })
  const ev = name === 'structure' ? 0 : -4,
    exposure = 2 ** ev / 128
  const { film, rgb, deliveryKey, report } = await plan.output(frame, policy, { exposure })
  const { width, height } = film
  assert.equal(film.paths, spp * width * height)
  assert(film.maxPassError <= 1e-12)
  const means = Object.fromEntries(
    Object.entries(zones(name)).map(([zone, region]) => [
      zone,
      Object.fromEntries(
        layers.slice(0, 4).map((k) => [k, mean(region.map((j) => luminosity(film[k], j)))]),
      ),
    ]),
  )
  const full = png(rgb, width, height)
  const warm = name !== 'structure' ? png(printLook(film, exposure), width, height) : undefined
  const entry = {
    frame,
    ev,
    spp,
    patch,
    build: report.build,
    cut: report.cut.signature,
    key: film.key,
    deliveryKey,
    means,
    hashes: Object.fromEntries(layers.map((layer) => [layer, digest(film[layer])])),
    image: digest(full),
    ...(warm && { warm: digest(warm) }),
  }
  if (baseline) {
    let changedIDs = 0,
      changedDepth = 0,
      changedPixels = 0,
      changedNormals = 0,
      largestDepthChangeM = 0
    let differences = 0
    for (let i = 0; i < width * height; i++) {
      const z = Math.abs(film.depth[i] - baseline.depth[i])
      if (film.instance[i] !== baseline.instance[i]) changedIDs++
      if (z > 0) changedDepth++
      if (film.instance[i] === baseline.instance[i])
        largestDepthChangeM = Math.max(largestDepthChangeM, z)
      let shade = false,
        normal = false
      for (let c = 0; c < 3; c++) {
        const k = 3 * i + c
        const d = Math.abs(rgb[k] - baseline.rgb[k])
        differences += d
        if (d > 0) shade = true
        if (film.normal[k] !== baseline.normal[k]) normal = true
      }
      if (shade) changedPixels++
      if (normal) changedNormals++
    }
    entry.change = {
      changedIDs,
      changedDepth,
      changedNormals,
      changedPixels,
      largestDepthChangeM,
      meanCodeDelta: differences / rgb.length,
    }
  }
  return {
    entry,
    full,
    warm,
    baseline: {
      rgb,
      depth: film.depth,
      instance: film.instance,
      normal: film.normal,
    },
  }
}
const shots = {}
try {
  for (const name of names.length ? names : ['detail', 'structure', 'desert']) {
    assert(['structure', 'desert', 'detail'].includes(name))
    const variants =
      name !== 'detail'
        ? { scanOff: { gain: 0 } }
        : {
            reverse: { sunSide: -1 },
            dust: { dust: 0.6 },
            flat: { depthM: 0 },
            dark: { seam: 0 },
            reset: {},
          }
    const records = (shots[name] = {})
    let base
    for (const [id, patch] of Object.entries({ original: {}, ...variants })) {
      const { entry, full, warm, baseline } = await reportFor(name, patch, base)
      base ??= baseline
      records[id] = entry
      const out = join(folder, name + '-' + id)
      writeFileSync(out + '.png', full)
      if (warm) writeFileSync(out + '-print.png', warm)
      writeFileSync(report, JSON.stringify(shots, null, 2) + '\n')
      console.log(name, id, entry.image, entry.change?.changedPixels ?? 'base', new Date().toISOString())
    }
    const { original, ...rest } = records
    for (const [id, item] of Object.entries(rest)) {
      const { change, ...entry } = item
      if (id === 'reset') {
        assert.deepEqual(entry, original)
        assert.equal(change.changedPixels, 0)
        continue
      }
      assert.notEqual(item.key, original.key)
      assert(change.changedPixels > 0)
      if (id === 'flat') {
        assert.notEqual(item.cut, original.cut)
        assert(change.changedDepth > 0 && change.changedNormals > 0)
      } else if (id === 'scanOff') {
        // Gain gates the alpha of dials and rulers, revealing the surface behind.
        assert.equal(item.cut, original.cut)
        assert(change.changedIDs > 0 && change.changedDepth > 0)
      } else {
        assert.equal(item.cut, original.cut)
        for (const layer of ['instance', 'depth', 'normal'])
          assert.equal(item.hashes[layer], original.hashes[layer])
      }
      if (id === 'dust' || id === 'scanOff') assert.equal(item.frame.sourceKey, original.frame.sourceKey)
    }
  }
} finally {
  plan.close()
}
