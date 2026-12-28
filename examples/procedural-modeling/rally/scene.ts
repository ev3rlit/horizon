import { render, feature, module, wgsl } from '../../../packages/rendering/src'
import {
  frame,
  environmentSlots,
  surfaces,
  geometry,
  lightingSlots,
  surfaceShading,
  deferredLighting,
  clusteredLights,
  imageBasedLighting,
  skyBackground,
  bilinearResolve,
  simpleToneMap,
  present,
  defineMaterial,
  standardMaterial,
  cascadedShadows,
  contactShadows,
  shadowMask,
  layeredGlass,
  shadowHost,
} from '../../../packages/rendering/src/features'
import { shading, surface } from '../../../packages/rendering/src/features/material'
import {
  sceneData,
  modelWorld,
  sceneHost,
  planeMesh,
  validateWorld,
  createRenderer,
  type Mesh,
  type Light,
  type RenderWorld,
} from '../../../packages/rendering/src/host'
import type { Device } from '../../../packages/rendering/src/device/types'
import type { ArtifactMesh, ModelArtifact } from '../../../packages/engine/src/modeling'
import type { ArtifactInstance } from '../../../packages/engine/src/modeling'
import { paint, textures } from './paint'
import type { State } from './parts'
import type { Studio } from './camera'

const lights = (style: Studio) =>
  feature(
    'garage.sky',
    { category: 'sky', description: 'Curved strip lights and broad reflection cards.' },
    module('garage.sky', {
      description: 'Soft boxes blur as surface roughness rises.',
      fills: 'sky.radiance',
      code: wgsl`
 fn garage_box(q:vec2f, halfsize:vec2f, blur:f32)->f32{
 let d=abs(q)-halfsize;
 let t=clamp(0.5-0.5*d/blur,vec2f(0.0),vec2f(1.0));
 return t.x*t.y;
 }
 fn sky_radiance(d:vec3f,roughness:f32)->vec3f{
 let k=0.012+roughness*roughness*0.75;
 let top=garage_box(vec2f(d.z+0.04,d.x-0.24),vec2f(.73,.19),k)*smoothstep(.32,.55,d.y);
 let flank=garage_box(vec2f(d.z,d.y-.23),vec2f(.68,.065),k)*smoothstep(.04,.35,abs(d.x));
 let rim=garage_box(vec2f(d.y-.37,d.x+.52),vec2f(.12,.26),k)*smoothstep(.15,.45,abs(d.z));
 let wall=mix(vec3f(165.0,166.0,183.0),vec3f(5400.0,5380.0,5480.0),smoothstep(-.08,.7,d.y));
 ${
   style === 'stripes'
     ? `let el=degrees(asin(clamp(d.y,-1.0,1.0)));
 let white=step(-30.0,el)*(1.0-step(60.0,el))*(1.0-smoothstep(3.75,4.25,fract((el+30.0)/12.0)*12.0));
 return vec3f(300.0+11700.0*white);`
     : style === 'outdoor'
       ? `return mix(vec3f(8500.,9500.,10800.),vec3f(3100.,5600.,8900.),clamp(d.y,0.,1.));`
       : `return wall + vec3f(1.,.976,.92)*(top*24500.0+rim*18700.0)+vec3f(.92,.975,1.)*flank*31900.0;`
 }
 }`,
    }),
  )
export function documentFor(style: Studio) {
  return render.define(
    'Rally' + style,
    sceneData({ textureSize: 512 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry({ occlusion: false }),
    standardMaterial('standard', { doubleSided: true }),
    standardMaterial('lit', { emissive: true, doubleSided: true }),
    defineMaterial(
      'coat',
      surface.with(surface.standard(), { shading: shading.clearCoat(0.8, 2 / 15) }),
      { doubleSided: true },
    ),
    standardMaterial('pane', { transparent: true, doubleSided: true }),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    clusteredLights(),
    imageBasedLighting(),
    lights(style),
    skyBackground(),
    cascadedShadows({ count: 2, resolution: 2048, distance: 30, nearest: 9 }),
    contactShadows({ length: 0.14, thickness: 0.025 }),
    shadowMask(),
    layeredGlass(),
    bilinearResolve(),
    simpleToneMap({ white: 4 }),
    present(),
  )
}
const floor = planeMesh('slab', { width: 160, depth: 160 })
export function studio() {
  const reuse = new WeakMap<ArtifactMesh, Mesh>()
  const make = (
    artifact: ModelArtifact,
    state: State,
    style: Studio,
    resolve: (i: ArtifactInstance, s: State) => ReturnType<typeof paint> = paint,
  ): RenderWorld => {
    const w = modelWorld(artifact, {
      id: 'rally07',
      reuse,
      textures: textures(),
      paint: (i) => {
        const p = resolve(i, state)
        if (p.program === 'glass') return { ...p, program: 'pane' }
        if (style === 'studio' || style === 'outdoor') return p
        return {
          program: 'standard',
          baseColor: [0.4, 0.4, 0.4, 1],
          roughness: style === 'clay' ? 0.71 : 0.08,
          metallic: style === 'clay' ? 0 : 0.92,
        }
      },
    })
    const outdoor = style === 'outdoor'
    const lamps: Light[] = state.lit
      ? [-1, 1].map((side) => ({
          kind: 'spot',
          id: 'beam' + side,
          position: [side * 0.618, 0.591, 1.94],
          direction: [0, -0.31, 1],
          inner: 0.19,
          outer: 0.39,
          range: 7,
          candela: 16000,
          color: [1, 0.83, 0.55],
        }))
      : []
    return validateWorld({
      ...w,
      meshes: [...w.meshes, floor],
      surfaces: [
        ...w.surfaces,
        {
          id: 'floor',
          program: 'standard',
          baseColor: [0.28, 0.273, 0.265, 1],
          metallic: 0,
          roughness: 0.66,
        },
      ],
      instances: [
        ...w.instances,
        { id: 'floor', mesh: 'slab', surface: 'floor', position: [0, 0, 0], castShadow: false },
      ],
      lights: [
        {
          kind: 'directional',
          id: 'key',
          direction: outdoor ? [-0.5, -1, 0.2] : [0.4, -1, -0.3],
          illuminance: outdoor ? 55000 : 12000,
          color: [1, 1, 1],
          angularRadius: 0.065,
        },
        ...lamps,
      ],
    })
  }
  return make
}
export function showroom(device: Device) {
  return createRenderer({ device, modules: [sceneHost(), shadowHost()] })
}
