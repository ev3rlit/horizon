import { loadGltf } from '@everlight/rendering/host'
import { rng, obj, rot } from '../kit'
import type { Frame, Instance, Vec3 } from '../spec'
async function rock(id: string) {
  const read = async (url: URL) => {
    const r = await fetch(url)
    if (!r.ok) throw Error('Could not load ' + url)
    return new Uint8Array(await r.arrayBuffer())
  }
  const source = await read(new URL(`./${id}.gltf`, import.meta.url))
  return loadGltf(source, {
    prefix: id,
    load: (uri) => {
      const file = uri
        .split('/')
        .pop()!
        .replace(/\.jpg$/, '')
      if (file.endsWith('.bin')) return read(new URL(`./${id}.bin`, import.meta.url))
      return read(new URL(`./${file}.jpg`, import.meta.url))
    },
  })
}
export async function outcrop() {
  const [face, set] = await Promise.all([rock('rock_face_02'), rock('rock_moss_set_02')])
  const meshes = [...face.meshes, ...set.meshes]
  const surfaces = [...face.surfaces, ...set.surfaces].map((s) => ({
    ...s,
    baseColor: [0.47, 0.54, 0.62, 1] as const,
  }))
  const textures = [...face.textures, ...set.textures]
  const decor: Instance[] = [obj('lower', 'box', 'salt', [0, -0.38, 9], [14, 0.71, 7])]
  const dice = rng(34)
  function place(which: number, position: Vec3, scale: Vec3, yaw: number, pitch = 0, roll = 0) {
    const prop = which < 0 ? face.instances[0] : set.instances[which % set.instances.length]
    decor.push(
      obj('scan' + decor.length, prop.mesh, prop.surface, position, scale, rot(yaw, pitch, roll)),
    )
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = 6 - i * 2.1
      const r = 1.7 + dice() * 1.32
      place(
        -1,
        [side * (5.7 + dice() * 1.6), -1.41, z],
        [r, 1.03 + 0.14 * i + 0.7 * dice(), r],
        side < 0 ? 1.57 : -1.57,
        0.02 * (dice() - 0.5),
        0.032,
      )
    }
    for (let i = 0; i < 15; i++) {
      const r = 1.1 + dice() * 3.1
      place(i, [side * (3.7 + dice() * 6), -0.65, 5.74 + dice() * 5], [r, r * 0.78, r], dice() * 6.283)
    }
    for (let i = 0; i < 45; i++) {
      const r = 0.05 + dice() ** 2 * 0.4
      const step = Math.floor(dice() * 16)
      place(
        i,
        [
          side * (1.08 + dice() * 0.78) + Math.sin(step * 0.31) * 0.36,
          step * 0.21 - 0.015,
          5.4 - step * 0.55,
        ],
        [r, r * 0.8, r],
        dice() * 6.283,
      )
    }
    for (let i = 0; i < 25; i++) {
      const r = 0.25 + dice() ** 2 * 1.5
      place(i, [side * (1.5 + dice() * 1.45), -0.16, 5 + dice() * 5], [r, r * 0.7, r], dice() * 6.283)
    }
    for (let i = 0; i < 6; i++) {
      const r = 7 + dice() * 4
      place(
        -1,
        [side * (12 + i * 5), -3, -19 - dice() * 8],
        [r, r * (side < 0 ? 0.78 : 0.39), r],
        dice() * 1.8 - 0.66,
        0.02,
        0.32 * dice() - 0.16,
      )
    }
  }
  return (frame: Frame): Frame => ({
    ...frame,
    instances: [...frame.instances, ...decor],
    surfaces: [
      ...frame.surfaces.map((s) =>
        s.id === 'salt' ? { ...s, baseColor: [0.051, 0.054, 0.054, 1] as const } : s,
      ),
      ...surfaces,
    ],
    textures: [...(frame.textures ?? []), ...textures],
    meshes: [...(frame.meshes ?? []), ...meshes],
  })
}
