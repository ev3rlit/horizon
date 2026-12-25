import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import {
  instanceData,
  materials,
  type Station,
} from '../../../examples/studio/polar-relay/reference/instances'
import { capture, type Primary } from '../../../examples/studio/polar-relay/reference/primary'
import { frame, polarRelay } from '../../../examples/studio/polar-relay/reference/station'
import { sha256, sourceHash } from '../record'
import { benchmark } from './benchmark'
import { toSRGB } from './colour'
import { display, study } from './study'

export const out = 'artifacts/reference/polar-relay'

export function snapshot(s: Station) {
  const data = { ...s.scene.data, ...instanceData(s) }
  return {
    scene: sha256(JSON.stringify(data)),
    station: JSON.stringify({ ...data, frame, finishes: materials }),
    tracer: sourceHash(),
    geometry: sourceHash('examples/studio/polar-relay/reference'),
    study: sha256(
      ['render', 'study', 'surfaces', 'flurries', 'benchmark', 'colour']
        .map((file) => sha256(readFileSync('scripts/reference/polar/' + file + '.ts')))
        .join('\n'),
    ),
    labels: sha256(JSON.stringify(s.baseTags)),
  }
}

function distances(p: Primary) {
  const rgb = new Float32Array(p.width * p.height * 3)
  for (let i = 0; i < p.depth.length; i++) {
    const t = p.depth[i]
    const v = t ? Math.exp(-t / 37) : 0
    rgb.set([9 + 224 * v, 16 + 230 * v, 24 + 228 * v], 3 * i)
  }
  return display(rgb, p.width, p.height)
}

// The standalone render stage never reads the photograph or the annotations.
// Centre samples carry the measured labels; the other samples only reduce
// stair-stepping on thin steel members in the visible study.
export function render(sceneOnly = false) {
  mkdirSync(out, { recursive: true })
  const station = polarRelay()
  const { station: data, ...hashes } = snapshot(station)
  writeFileSync(join(out, 'station.json'), data)
  if (sceneOnly) return
  const { image, index, report } = benchmark(station)
  console.log('Geometry', report.geometry, '\nComparison', report.pixels, report.rays)
  if (!report.pass) throw new Error('Compact and expanded geometry disagree')
  const rgb = study(station, image)
  const samples = [
    [0.5, 0.5],
    [0.125, 0.375],
    [0.625, 0.125],
    [0.875, 0.625],
    [0.375, 0.875],
  ]
  for (const [u, v] of samples.slice(1)) {
    const current = study(station, capture(station, index, frame, u, v))
    for (let i = 0; i < rgb.length; i++) rgb[i] += current[i]
  }
  for (let i = 0; i < rgb.length; i++) rgb[i] /= samples.length
  const files: Record<string, string> = {}
  function save(name: string, bytes: Buffer) {
    writeFileSync(join(out, name), bytes)
    files[name] = sha256(bytes)
  }
  save('study.png', PNG.sync.write(toSRGB(display(rgb, image.width, image.height))))
  save('depth.png', PNG.sync.write(distances(image)))
  const groups = Buffer.alloc(image.groups.length * 2)
  image.groups.forEach((id, i) => groups.writeUInt16LE(id, i * 2))
  save('groups.u16le', groups)
  save('materials.u8', Buffer.from(Uint8Array.from(image.material, (value) => value + 1)))
  const record = {
    ...hashes,
    camera: station.scene.data.camera,
    frame,
    names: image.names,
    files,
    samples,
    report,
  }
  writeFileSync(join(out, 'render.json'), JSON.stringify(record, null, 2) + '\n')
  return record
}

export type StudyRecord = NonNullable<ReturnType<typeof render>>
