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
import {
  combineAssembly,
  materializeModel,
  openModelSession,
} from '../../packages/engine/src/modeling/index'
import { EngineFault, type Result } from '../../packages/engine/src/result'
import { armorSource } from './armor'
import { industrialCrate } from './crate'
import { engineShapes, engineSource } from './engine'

export const size = [1280, 720] as const
export const poses = ['still', 'orbit', 'move'] as const
export const subjects = {
  p0: ['box', 'gltf', 'glb', 'transform'],
  p1: ['armor8', 'armor', 'uv', 'crate', 'engineBefore', 'engine'],
} as const
export type Subject = (typeof subjects)[keyof typeof subjects][number]
export type Pose = (typeof poses)[number]

export function cameraFor(subject: Subject, pose: Pose): Camera {
  const engine = subject === 'engine' || subject === 'engineBefore'
  const crate = subject === 'crate'
  const panels = subject === 'armor' || subject === 'armor8' || subject === 'uv'
  const target: Vec3 = engine
    ? [0.58, 1.7, -0.47]
    : crate
      ? [0, -3.05, 0.2]
      : panels
        ? [0, -0.35, 0]
        : [0, 0, 0]
  const still = pose === 'still'
  let offset: Vec3 = still ? [13, 16, 32] : [-10, 20, 32]
  let fov = subject === 'transform' ? 0.53 : 0.46
  if (engine) {
    offset = still ? [2.4, 4.5, 4.3] : [-2.6, 3, 5]
    fov = 0.61
  } else if (crate) {
    offset = still ? [12, 20, 32] : [-1.3, 36, 16]
    fov = 0.49
  } else if (panels) fov = 0.415
  const shift = pose === 'move' ? (engine ? 0.25 : 1.05) : 0
  const position: Vec3 = [target[0] + offset[0] + shift, target[1] + offset[1], target[2] + offset[2]]
  return {
    position,
    rotation: lookAt(offset, [0, 0, 0]),
    fov,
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

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

function panels(wide: boolean) {
  const session = value(openModelSession(armorSource('edited', 8)))
  try {
    const result = wide
      ? value(
          session.edit({
            document: 'armor',
            revision: session.read().plan.revision,
            call: 'plate',
            field: 'width',
            value: 10,
          }),
        )
      : session.read()
    return value(materializeModel(result.parts, result.plan.revision))
  } finally {
    session.dispose()
  }
}

export async function worldFor(subject: Subject) {
  if (subject === 'engine' || subject === 'engineBefore') {
    const edited = subject === 'engine'
    const source = engineSource(edited ? { tallBolt: 'bolt3' } : {})
    const { parts } = value(combineAssembly(source, engineShapes()))
    return modelWorld(value(materializeModel(parts, edited ? 2 : 1)), { id: subject })
  }
  if (subject === 'uv') return withGrid(modelWorld(panels(true), { id: subject }))
  if (subject === 'armor' || subject === 'armor8' || subject === 'crate') {
    const plates =
      subject === 'crate' ? value(materializeModel(industrialCrate(10), 1)) : panels(subject === 'armor')
    // Inspection colors distinguish the edited part, shared prototype and stock.
    return modelWorld(plates, {
      id: subject,
      paint: ({ part }) => ({
        program: 'standard',
        baseColor:
          part === 'port'
            ? [0.78, 0.268, 0.059, 1]
            : part === 'starboard'
              ? [0.28, 0.41, 0.54, 1]
              : [0.07, 0.13, 0.21, 1],
      }),
    })
  }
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
export function inspectionFor(material = standardMaterial()) {
  return render.define(
    'ModelInspection',
    sceneData({ textureSize: 64 }),
    frame(),
    surfaces(),
    geometry({ occlusion: false }),
    material,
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
}
export const inspection = inspectionFor()
