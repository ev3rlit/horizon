import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { stride } from '../../../../polar-relay/archive'
import { retained } from '../../../../polar-relay/layout'
import { views } from '../../../../polar-relay/views'
import {
  paint,
  lights,
  coating,
  ridge,
  type Payload,
  type Group,
  type Instance,
} from '../../../../polar-relay/scene'
import { add, sub, scale, type Vec } from '../../../../../../packages/reference/src/math'
import type { Triangle } from '../../../../../../packages/reference/src/scene'
import { out } from '../render'
import { input, type production } from './prepare'
import { sha256 } from '../../../../../../scripts/reference/record'

type Level = ReturnType<typeof production>
type Face = Pick<Triangle, 'a' | 'b' | 'c' | 'material' | 'light'>
const identity = { p: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] } as const
export function baseMeshes({ station, plan, caps }: Level) {
  const groups: Record<string, Group> = {}
  const instances: Instance[] = []
  const vertices: Buffer[] = [],
    indices: number[] = []
  function group(name: string, faces: readonly Face[]) {
    const table = new Map<string, number>()
    const first = indices.length
    const points = faces.flatMap((f) => [f.a, f.b, f.c])
    const min = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i]))) as unknown as Vec
    const max = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i]))) as unknown as Vec
    const size = sub(max, min),
      mid = scale(add(max, min), 0.5)
    if (size.some((s) => s <= 0)) throw Error('Invalid model ' + name)
    for (const f of faces) {
      const slot = f.light < 0 ? paint + f.material : lights + f.light
      for (const p of [f.a, f.b, f.c]) {
        const key = p.join('/') + '@' + slot
        let i = table.get(key)
        if (i === undefined) {
          table.set(key, (i = vertices.length))
          const v = Buffer.alloc(stride)
          for (let c = 0; c < 3; c++)
            v.writeUInt16LE(Math.round((65535 * (p[c] - min[c])) / size[c]), 2 * c)
          v[13] = slot
          vertices.push(v)
        }
        indices.push(i)
      }
    }
    groups[name] = { offset: 4 * first, count: indices.length - first }
    return (
      { p, u, v, w }: typeof identity | Pick<Instance, 'p' | 'u' | 'v' | 'w'> = identity,
      override = -1,
    ) => {
      instances.push({
        name,
        tag: name,
        p: add(p, add(scale(u, mid[0]), add(scale(v, mid[1]), scale(w, mid[2])))),
        u: scale(u, size[0]),
        v: scale(v, size[1]),
        w: scale(w, size[2]),
        wear: 0,
        override,
      })
    }
  }
  group('Shell', station.scene.faces)()
  group(
    'Cornice',
    caps.triangles.map(([a, b, c]) => ({
      a: caps.vertices[a],
      b: caps.vertices[b],
      c: caps.vertices[c],
      light: -1,
      material: ridge - paint,
    })),
  )()
  const base = retained(station, plan)
  for (const name of new Set(base.map((p) => p.model))) {
    const place = group(name, station.library[name].faces)
    for (const p of base) if (p.model === name) place(p, coating(p))
  }
  const bytes = Buffer.concat([...vertices, Buffer.from(Uint32Array.from(indices).buffer)])
  return { instances, groups, bytes, vertices: vertices.length }
}
export function levelPage(level: Level) {
  const { station, archive, altitude, plan } = level
  const base = baseMeshes(level)
  const pack: Payload = {
    archive,
    library: JSON.parse(input('materials.json').toString()),
    cameras: { main: station.scene.data.camera, ...views },
    lamps: level.lit.lights.map(({ corner, u, v, normal, radiance, area }) => ({
      p: add(corner, scale(add(u, v), 0.5)),
      n: normal,
      rgb: radiance,
      area,
    })),
    palette: station.scene.data.materials,
    groups: base.groups,
    vertices: base.vertices,
    instances: [...base.instances, ...plan.fixtures],
    bytes: {
      base: gzipSync(base.bytes, { level: 9 }).toString('base64'),
      exposure: gzipSync(new Uint8Array(altitude.buffer), { level: 9 }).toString('base64'),
      hardware: input('hardware.bin.gz').toString('base64'),
      fields: input('fields.bin.gz').toString('base64'),
      finishes: input('finishes.bin.gz').toString('base64'),
    },
  }
  const js = buildSync({
    entryPoints: ['examples/studio/polar-relay/browser.ts'],
    loader: { '.glsl': 'text' },
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    bundle: true,
    write: false,
    legalComments: 'none',
  }).outputFiles[0].text
  const html = readFileSync('examples/studio/scripts/reference/polar/level/page.html', 'utf8')
    .replace('/*SCRIPT*/', () => js.replaceAll('</script', '<\\/script'))
    .replace('/*PAYLOAD*/', () => JSON.stringify(pack).replaceAll('<', '\\u003c'))
  const payload = Buffer.from(html)
  writeFileSync(join(out, 'level.html'), payload)
  console.log('Offline level', payload.length, sha256(payload))
}
