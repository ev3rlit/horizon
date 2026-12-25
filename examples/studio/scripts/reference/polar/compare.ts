import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
import target from '../../../../../docs/references/polar-relay-r4.json' with { type: 'json' }
import { decodePfm } from '../../../../../packages/reference/src/film'
import type { Station } from '../../../polar-relay/reference/instances'
import { polarRelay } from '../../../polar-relay/reference/station'
import { sha256 } from '../../../../../scripts/reference/record'
import { geometryPage } from './batches'
import { monitor, toSRGB } from './colour'
import { develop } from './develop'
import { levelPage } from './level/page'
import { winterPlates } from './level/plates'
import { prepare } from './level/prepare'
import { measure } from './measure'
import { workerHash, type StationRecord } from './record'
import { out, snapshot, type StudyRecord } from './render'
import { viewer, type Plate } from './viewer'

function verified(file: string, hash: string) {
  const bytes = readFileSync(file)
  assert.equal(sha256(bytes), hash, 'Digest mismatch for ' + file)
  return bytes
}

function decode(bytes: Buffer) {
  const png = PNG.sync.read(bytes)
  assert.equal(png.width, target.width)
  assert.equal(png.height, target.height)
  return png
}

function overlap(original: PNG, candidate: PNG) {
  const { width, height } = original
  const overlay = new PNG({ width, height }),
    difference = new PNG({ width, height })
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const k = i * 4 + c,
        a = original.data[k],
        b = candidate.data[k]
      overlay.data[k] = Math.round((a + b) / 2)
      difference.data[k] = Math.min(255, Math.abs(a - b) * 3)
    }
    overlay.data[4 * i + 3] = difference.data[4 * i + 3] = 255
  }
  return {
    overlay: PNG.sync.write(overlay),
    difference: PNG.sync.write(difference),
  }
}

// These are display-code differences against the supplied image. They
// are descriptive, not a radiometric acceptance test or a similarity score.
function displayErrors(original: PNG, plates: Plate[]) {
  const { width, height, data } = original
  const regions = {
    frame: [0, 0, width, height],
    stairs: [1, 466, 387, 701],
    workLamp: [503, 370, 626, 481],
    litSnow: [542, 545, 757, 614],
    lowerFog: [1430, 470, 1620, 901],
  }
  const meanAbsoluteRGB = Object.fromEntries(
    plates
      .filter((p) => p.id !== 'depth')
      .map(({ id, bytes }) => {
        const image = decode(bytes)
        const rows = Object.entries(regions).map(([key, [x0, y0, x1, y1]]) => {
          const sum = [0, 0, 0]
          for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
              const i = 4 * (y * width + x)
              for (let c = 0; c < 3; c++) sum[c] += Math.abs(data[i + c] - image.data[i + c])
            }
          return [key, sum.map((n) => n / ((x1 - x0) * (y1 - y0)))]
        })
        return [id, Object.fromEntries(rows)]
      }),
  )
  return { regions, meanAbsoluteRGB }
}

// Optional external plates are admitted only for the exact scene, renderer
// source and resolution. An old render must never silently follow a new layout.
function optionalPlates(r: StudyRecord, station: string, model: Station) {
  const plates: Plate[] = []
  const pathRoot = join(out, 'path')
  if (existsSync(pathRoot)) {
    const runs = new Map<string, { run: string; stats: StationRecord }>()
    for (const run of readdirSync(pathRoot).sort()) {
      const file = join(pathRoot, run, 'stats.json')
      if (!existsSync(file)) continue
      const stats = JSON.parse(readFileSync(file, 'utf8')) as StationRecord
      const sampling = stats.sampling ?? 'uniform'
      if (
        stats.mode !== 'path' ||
        stats.sceneHash !== r.scene ||
        stats.code.source !== r.tracer ||
        stats.code.polar !== r.geometry ||
        ((stats.jobs ?? 1) > 1 && stats.code.worker !== workerHash()) ||
        stats.width !== target.width ||
        stats.height !== target.height ||
        stats.nonFinite !== 0 ||
        stats.rays.camera !== stats.width * stats.height * stats.spp ||
        stats.spp < (runs.get(sampling)?.stats.spp ?? 1)
      )
        continue
      runs.set(sampling, { run, stats })
    }
    for (const sampling of ['spatial', 'uniform']) {
      const entry = runs.get(sampling)
      if (!entry) continue
      const { run, stats } = entry
      const weighted = sampling === 'spatial'
      plates.push({
        id: weighted ? 'path' : 'uniform',
        name: weighted ? '패스 트레이싱' : '광원 균일 선택',
        note:
          'Everlight Reference · ' +
          stats.spp +
          ' spp · 시드 ' +
          stats.seed +
          ' · ' +
          stats.exposure +
          ' EV · ' +
          (weighted ? '위치와 광량에 따라 광원 선택' : '각 광원을 같은 확률로 선택') +
          ' · 안개와 후처리 없음',
        bytes: verified(join(pathRoot, run, 'preview.png'), stats.files['preview.png']),
      })
      // Keep the original PFM, original preview and display development
      // separately identifiable. Only develop the calibrated fixed exposure.
      if (weighted && stats.exposure === 0 && stats.spp >= 16) {
        const result = develop(model, (layer) => {
          const file = layer + '.pfm'
          return decodePfm(verified(join(pathRoot, run, file), stats.files[file]))
        })
        const bytes = PNG.sync.write(result)
        writeFileSync(join(out, 'path-weather.png'), bytes)
        plates.push({
          id: 'developed',
          name: '패스 + 날씨',
          note:
            'Everlight · ' +
            stats.spp +
            ' spp · 실제 선형 렌더에 반사광 필터, 표면 질감과 안개, 빛 번짐, 눈발을 적용한 표시용 결과',
          bytes,
        })
      }
    }
  }
  if (existsSync(join(out, 'cycles.json'))) {
    const info = JSON.parse(readFileSync(join(out, 'cycles.json'), 'utf8'))
    if (
      info.scene === sha256(station) &&
      info.percent === 100 &&
      info.haze &&
      info.script === sha256(readFileSync('examples/studio/scripts/reference/polar/scene.py')) &&
      info.coating === sha256(readFileSync('examples/studio/scripts/reference/polar/aircon_material.py'))
    ) {
      plates.push({
        id: 'cycles',
        name: 'Cycles',
        note:
          'Blender Cycles · ' + info.samples + ' spp · 재질과 안개 비교용 · 디노이즈와 광원 번짐 적용',
        bytes: verified(join(out, 'cycles.png'), info.png),
      })
    }
  }
  for (const p of plates) decode(p.bytes)
  return plates
}

export function compare() {
  const r: StudyRecord = JSON.parse(readFileSync(join(out, 'render.json'), 'utf8'))
  const sourceScene = polarRelay()
  const { station, ...hashes } = snapshot(sourceScene)
  for (const key of Object.keys(hashes) as (keyof typeof hashes)[]) {
    assert.equal(
      r[key],
      hashes[key],
      'Stale ' + key + ' — run npm --prefix examples/studio run reference:polar',
    )
  }
  assert.equal(sha256(readFileSync(join(out, 'station.json'))), sha256(station))
  const read = (name: string) => verified(join(out, name), r.files[name])
  const buf = read('groups.u16le')
  assert.equal(buf.length, r.frame.width * r.frame.height * 2)
  const groups = new Uint16Array(buf.length / 2)
  for (let i = 0; i < groups.length; i++) groups[i] = buf.readUInt16LE(i * 2)
  const composition = measure({ ...r.frame, names: r.names, groups })
  const source = verified(join('docs/references', target.source), target.sha256)
  const rendered = read('study.png'),
    depth = read('depth.png')
  // pngjs exposes the file's channel codes without applying its ICC profile.
  // The browser applies that profile to the unmodified embedded original.
  const tag = source.indexOf('iCCP')
  assert.ok(tag > 4, 'Reference profile is missing')
  const start = source.indexOf(0, tag + 4) + 2
  const end = tag + 4 + source.readUInt32BE(tag - 4)
  assert.equal(sha256(inflateSync(source.subarray(start, end))), monitor.profile)
  const original = toSRGB(decode(source))
  const { overlay, difference } = overlap(original, decode(rendered))
  levelPage(prepare())
  const winter = winterPlates()
  const plates: Plate[] = [
    {
      id: 'study',
      name: '구도 시안',
      note: 'Everlight · 카메라 광선 5개/픽셀 · 표면 질감, 안개와 눈발을 더한 표시용 시안',
      bytes: rendered,
    },
    ...winter.plates,
    ...optionalPlates(r, station, sourceScene),
    {
      id: 'depth',
      name: '깊이',
      note: '픽셀 중심에서 처음 만난 면까지의 거리 · 가까울수록 밝게 표시',
      bytes: depth,
    },
  ]
  const report = {
    reference: target.sha256,
    annotations: sha256(readFileSync('docs/references/polar-relay-r4.json')),
    hashes,
    development: sha256(readFileSync('examples/studio/scripts/reference/polar/develop.ts')),
    camera: r.camera,
    composition,
    ...r.report,
    pass: composition.pass && r.report.pass,
    winter: { scene: winter.scene, light: winter.light },
    display: { encoding: 'sRGB', monitor, ...displayErrors(original, plates) },
    plates: Object.fromEntries(plates.map((p) => [p.id, sha256(p.bytes)])),
    overlay: sha256(overlay),
  }
  writeFileSync(join(out, 'overlay.png'), overlay)
  writeFileSync(join(out, 'difference-x3.png'), difference)
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  geometryPage(sourceScene, hashes.scene, out)
  writeFileSync(
    join(out, 'index.html'),
    viewer(source, plates, composition, r.report.geometry, winter.light),
  )
  console.log({
    pass: report.pass,
    landmarks: composition.points.length,
    maxPixels: composition.maxPixels,
    deckIoU: composition.deckIoU,
    speedup: r.report.timing.medianSpeedup,
    plates: Object.keys(report.plates),
  })
  console.log(join(out, 'index.html'))
  if (!report.pass) throw new Error('Polar Relay comparison failed')
}
