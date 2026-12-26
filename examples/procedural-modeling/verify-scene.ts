import {
  bilinearResolve,
  frame,
  geometry,
  present,
  simpleToneMap,
  standardMaterial,
  surfaces,
} from '../../packages/rendering/src/features'
import {
  lookAt,
  modelWorld,
  sceneData,
  type Camera,
  type RenderWorld,
  type Vec3,
} from '../../packages/rendering/src/host'
import { feature, pass, read, render, wgsl, write } from '../../packages/rendering/src/index'
import { p0Inputs } from './verify-inputs'

export const size = [1280, 720] as const
export const poses = ['still', 'orbit', 'move'] as const
export const subjects = { p0: ['box', 'gltf', 'glb', 'transform'] } as const
export type Subject = (typeof subjects)[keyof typeof subjects][number]
export type Pose = (typeof poses)[number]

export function cameraFor(subject: Subject, pose: Pose): Camera {
  const target: Vec3 = [0, 0, 0]
  const offset: Vec3 = pose === 'still' ? [13, 16, 32] : [-10, 20, 32]
  const shift = pose === 'move' ? 1.05 : 0
  const position: Vec3 = [target[0] + offset[0] + shift, target[1] + offset[1], target[2] + offset[2]]
  return {
    position,
    rotation: lookAt(offset, [0, 0, 0]),
    fov: subject === 'transform' ? 0.53 : 0.46,
    near: 0.1,
    aperture: 8,
    shutter: 1 / 125,
    iso: 100,
  }
}

// One warm corner and a different ramp on each axis make UV inversions visible.
function withGrid(world: RenderWorld): RenderWorld {
  const pixels = new Uint8Array(64 * 64 * 4)
  for (let v = 0; v < 64; v++)
    for (let u = 0; u < 64; u++) {
      const white = ((u >> 3) + (v >> 3)) % 2
      pixels.set(
        u < 8 && v < 8
          ? [255, 115, 35, 255]
          : [50 + u * 2 + white * 35, 108 + v + white * 50, 160 + white * 65, 255],
        (v * 64 + u) * 4,
      )
    }
  return {
    ...world,
    textures: [{ id: 'uv', width: 64, height: 64, encoding: 'color', pixels }],
    surfaces: world.surfaces.map((s) => ({ ...s, textures: { baseColor: 'uv' } })),
  }
}

export async function worldFor(subject: Subject) {
  const artifact = (await p0Inputs())[subject]
  return withGrid(
    modelWorld(artifact, {
      id: subject,
      paint: ({ material }) =>
        material === 'brass'
          ? { program: 'standard', baseColor: [1, 0.47, 0.078, 1] }
          : { program: 'standard' },
    }),
  )
}

// Inspection light only. The world retains the authored triangles and corner normals.
export const inspection = render.define(
  'ModelInspection',
  sceneData({ textureSize: 64 }),
  frame(),
  surfaces(),
  geometry({ occlusion: false }),
  standardMaterial(),
  feature(
    'inspection.light',
    {
      category: 'lighting',
      description:
        'Raking light and soft studio reflections for comparing silhouette, face normals and UVs.',
    },
    pass.image('inspection.light', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
      program: {
        uses: ['gbuffer.surface', 'frame.position'],
        code: wgsl`
 fn kernel(id:vec3u) -> Out {
   let p = vec2i(id.xy);
   let uv = (vec2f(id.xy)+0.5) / vec2f(u.target_size.xy);
   let d = textureLoad(depth,p,0);
   if (d == 0.0) {
     let v = (uv - vec2f(0.48,0.36))*vec2f(1.15,1.0);
     let glow = exp(-3.8*dot(v,v));
     let bg = mix(vec3f(0.009,0.014,0.024),vec3f(0.065,0.089,0.119),glow);
     return Out(vec4f(bg * 9600.0, 1.0));
   }
   let s = gbuffer_load(p);
   let n = s.normal;
   let eye = -frame_ray(uv);
   let key = normalize(vec3f(-0.48,0.86,0.48));
   let fill = normalize(vec3f(0.74,0.32,-0.6));
   let lit = max(dot(n,key),0.0);
   let edge = max(dot(n,fill),0.0);
   let r = reflect(-eye,n);
   let fresnel = pow(1.0-clamp(dot(n,eye),0.0,1.0),4.0);
   let strip = pow(max(dot(r,normalize(vec3f(-0.62,0.33,0.7))),0.0),22.0);
   let top = pow(max(dot(r,normalize(vec3f(0.4,0.56,-0.73))),0.0),16.0);
   var shadow = 0.0;
   let center = frame_position(uv,d);
   for(var i=0; i<12; i++) {
      let a = f32(i)*2.4;
      let q = clamp(p + vec2i(vec2f(cos(a),sin(a))*(3.0+1.6*f32(i))),vec2i(0),vec2i(u.target_size.xy)-1);
      let delta = frame_position((vec2f(q)+0.5)/vec2f(u.target_size.xy),textureLoad(depth,q,0)) - center;
      let dist = max(length(delta),0.00001);
      shadow += max(dot(delta,n)/dist-0.04,0.0) * (1.0-smoothstep(0.0,0.09*length(center),dist));
   }
   let ao = max(0.32,1.0-0.155*shadow);
   let diffuse = s.albedo*(vec3f(0.25,0.29,0.36)+vec3f(1.14,1.10,1.04)*lit+vec3f(0.34,0.44,0.58)*edge);
   let metal = mix(vec3f(0.28),sqrt(s.albedo),0.68);
   let gloss = metal*(0.42*strip+0.48*top+0.8*fresnel+0.08*pow(edge,5.0));
   return Out(vec4f((diffuse+gloss)*ao*9600.0,1.0));
 }`,
      },
    }),
  ),
  bilinearResolve(),
  simpleToneMap({ curve: 'linear' }),
  present(),
)
