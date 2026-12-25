import {
  background,
  camera,
  compileScene,
  directional,
  drive,
  geometry,
  group,
  hemisphere,
  instances,
  material,
  pbr,
  mesh,
  scene,
  texture,
} from '../../packages/engine/src/scene'
import { box, disc, model, plane, polyhedron, rotate, sphere } from '../../packages/engine/src/modeling'
import { orthographic } from '../../packages/engine/src/projection'
import { forest } from './forest'
import { fox, monsters, wing } from './models'
import { foxX, foxZ, heading, plan } from './rules'

export const tilt = 0.895
function gradient() {
  const data = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < 4096; i++) {
    const d = Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) / 32
    data.set([255, 255, 255, 255 * Math.max(0, 1 - d * d) ** 3], i * 4)
  }
  return { width: 64, height: 64, data }
}

function sunlight() {
  return scene(
    background('#173e34'),
    group('follow'),
    drive('follow', 'x', foxX),
    drive('follow', 'z', foxZ),
    camera('lens', orthographic(16), {
      parent: 'follow',
      near: 0.1,
      far: 100,
      position: [0, Math.sin(tilt) * 32 + 0.53, Math.cos(tilt) * 32],
      rotation: [-tilt, 0, 0],
    }),
    directional('sun', {
      parent: 'follow',
      target: 'follow',
      color: '#fff0c5',
      intensity: 2.23,
      position: [-9, 15, -6],
      shadow: {
        width: 38,
        height: 36,
        near: 0.1,
        far: 46,
        resolution: 2048,
        normalBias: 0.026,
        bias: -0.00024,
        radius: 2,
      },
    }),
    directional('fill', { color: '#fff7ed', intensity: 0.61, position: [2, 4, 6] }),
    hemisphere('sky', { color: '#e9f5ff', ground: '#bad2ef', intensity: 1.27, position: [0, 1, 0] }),
  )
}
function batch(id: string, shape: string, paint: string, capacity: number, castShadow = false) {
  return instances(id, shape, paint, capacity, {
    order: 'YXZ',
    overflow: 'truncate',
    colors: true,
    castShadow,
  })
}
function characters() {
  return scene(
    pbr('paint', { roughness: 0.78, vertexColors: true }),
    group('hero', { parent: 'follow', scale: [1.12, 1.12, 1.12] }),
    drive('hero', 'ry', heading),
    Object.entries(fox).map(([name, parts]) => geometry(name, model(parts))),
    ['body', 'head', 'tail', 'cape', 'foot', 'rightFoot'].map((name) =>
      mesh(name, name === 'rightFoot' ? 'foot' : name, 'paint', { parent: 'hero', castShadow: true }),
    ),
    Object.entries(monsters).flatMap(([name, parts]) => [
      geometry(name, model(parts)),
      batch(name, name, 'paint', name === 'elder' ? 1 : 90, true),
    ]),
    geometry('wing', model(wing)),
    batch('wing', 'wing', 'paint', 180, true),
  )
}
function magic() {
  const translucent = { shading: 'unlit', blending: 'alpha', depthWrite: false } as const
  return scene(
    texture('gradient', 'nearest', 'linear'),
    material('plain', { shading: 'unlit' }),
    pbr('crystal', { metalness: 0.12, roughness: 0.24, emissive: '#073538', emissiveIntensity: 1.35 }),
    material('ward', { ...translucent, opacity: 0.19 }),
    material('bloom', { ...translucent, map: 'gradient', blending: 'additive' }),
    material('shade', { ...translucent, map: 'gradient', opacity: 0.74 }),
    material('outline', { ...translucent, opacity: 0.9 }),
    material('area', { ...translucent, opacity: 0.32 }),
    geometry('gem', model(polyhedron('octahedron'))),
    geometry('sphere', model(sphere({ detail: 1 }))),
    geometry('cube', model(box())),
    geometry('quad', model(plane())),
    geometry('flat', model(rotate(-Math.PI / 2, 0, 0, plane()))),
    geometry('circle', model(rotate(-Math.PI / 2, 0, 0, disc({ innerRadius: 0.96, segments: 72 })))),
    geometry('patch', model(rotate(-Math.PI / 2, 0, 0, disc({ segments: 60 })))),
    batch('diamond', 'gem', 'crystal', 360),
    batch('orb', 'sphere', 'plain', 550),
    batch('arc', 'cube', 'plain', 110),
    batch('shield', 'sphere', 'ward', 1),
    batch('sparkle', 'gem', 'plain', 768),
    batch('glow', 'quad', 'bloom', 620),
    batch('groundShadow', 'flat', 'shade', 500),
    batch('ring', 'circle', 'outline', 32),
    batch('disk', 'patch', 'area', 4),
  )
}
export function grove() {
  const { parts, assets, update } = forest()
  assets.textures.set('gradient', gradient())
  return { plan: compileScene(scene(sunlight(), parts, characters(), magic()), plan), assets, update }
}
