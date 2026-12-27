import { groundInputs } from './ground'
import { extent, feature, pass, render, texture, wgsl, write } from '../../../packages/rendering/src'
import { sphereMesh, type RenderWorld, type Camera } from '../../../packages/rendering/src/host'
import { type Environment } from './environment'
import { photoDocument } from './photography'

// Read the production sky, filtered reflection, exposure and display functions directly.
// This is a separate retained diagnostic. Never attach these outputs to a timed view.
const readings = feature(
  'rally.measure',
  { category: 'output', description: 'Card and directional samples' },
  texture('rally.measure', { format: 'rgba32float', size: extent.fixed(16, 3) }),
  pass.image('rally.measure', {
    effect: true,
    writes: [write('rally.measure', { as: 'measured' })],
    program: {
      uses: ['sky.radiance', 'environment.radiance', 'tone.chain', 'exposure.factor'],
      code: wgsl`
   fn kernel(id:vec3u)->Out {
     let k=id.x%3u;
     let v=select(-1.0,1.0,id.x<3u);
     let d=vec3f(select(0.0,v,k==0u),select(0.0,v,k==1u),select(0.0,v,k==2u));
     if(id.y==0u){return Out(vec4f(sky_radiance(d,0.0),1.0));}
     if(id.y==1u){return Out(vec4f(environment_radiance(vec3f(0.0),d,0.0),1.0));}
     let value=select(exp2(f32(id.x)),0.0,id.x==0u);
     let exposed=value*exposure_factor();
     let linear=tone_curve(grade_scene(vec3f(exposed)));
     return Out(vec4f(value,exposed,linear.g,tone_chain(vec3f(exposed)).g));
   }`,
    },
  }),
)
export const specimenCamera: Camera = {
  position: [0, 0, 4],
  rotation: [0, 0, 0, 1],
  fov: 0.65,
  near: 0.02,
  iso: 100,
  aperture: 8,
  shutter: 1 / 125,
}
export function specimenDocument(env: Environment) {
  return render.define('RallySpecimen', photoDocument('outdoor', env, 'photo', true), readings)
}
export function specimenWorld(env: Environment): RenderWorld {
  const gray = [0.18, 0.18, 0.18, 1] as const
  const paint = [0.02, 0.16, 0.17, 1] as const
  return {
    id: 'samples/' + env.digest,
    revision: 1,
    meshes: [sphereMesh('sphere', { radius: 0.39, segments: 96 })],
    textures: [],
    lights: [],
    environment: groundInputs({ steer: 0, travel: 0 }),
    surfaces: [
      { id: 'card', program: 'standard', baseColor: gray, roughness: 0.9, metallic: 0 },
      { id: 'mirror', program: 'standard', baseColor: [1, 1, 1, 1], roughness: 0.012, metallic: 1 },
      ...[0, 1, 2, 3].map((i) => ({
        id: 'coat' + i,
        program: 'coat',
        baseColor: paint,
        roughness: 0.31,
        metallic: 0.45,
        extra: [i === 0 ? 0 : 0.8, i / 15],
      })),
      {
        id: 'tire',
        program: 'compound',
        baseColor: [0.02, 0.02, 0.02, 1],
        roughness: 0.76,
        metallic: 0,
      },
      {
        id: 'wheel',
        program: 'machined',
        baseColor: [0.65, 0.65, 0.65, 1],
        roughness: 0.28,
        metallic: 1,
      },
    ],
    instances: ['card', 'mirror', 'coat0', 'coat1', 'coat2', 'coat3', 'tire', 'wheel'].map(
      (surface, i) => ({
        id: surface,
        mesh: 'sphere',
        surface,
        position: [((i % 4) - 1.5) * 1.04, i < 4 ? 0.53 : -0.53, 0],
      }),
    ),
  }
}

export function markedEnvironment(kind: 'constant' | 'axes' | 'rotated'): Environment {
  const pixels = new Uint16Array(2048 * 1024 * 4)
  // Binary16 values 1, 2 and 4. Distinguish the +Z marker from all five other axes.
  for (let y = 0; y < 1024; y++)
    for (let x = 0; x < 2048; x++) {
      const k = (2048 * y + x) * 4
      const mark = Math.abs(x - 1024) < 180 && Math.abs(y - 512) < 160
      pixels[k] = kind === 'constant' || mark ? 0x4400 : 0x3c00
      pixels[k + 1] = kind === 'constant' ? 0x4400 : mark ? 0x3c00 : 0x4000
      pixels[k + 2] = kind === 'constant' ? 0x4400 : mark ? 0x4000 : 0x4400
      pixels[k + 3] = 0x3c00
    }
  return {
    name: 'studio',
    digest: 'synthetic-' + kind,
    pixels,
    rotation: kind === 'rotated' ? Math.PI / 2 : 0,
    key: {
      id: 'key',
      kind: 'directional',
      direction: [0, -1, 0],
      color: [1, 1, 1],
      illuminance: 0,
      angularRadius: 0,
    },
  }
}
