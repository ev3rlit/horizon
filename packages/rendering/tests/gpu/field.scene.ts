/** Evaluates the probes through slots, and one of them baked, into textures that a test reads. */
import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { sceneData, sceneHost, type HostModule, type RenderScene } from '../../src/host'
import {
  extent,
  feature,
  lifetime,
  pass,
  read,
  render,
  texture,
  vec3f,
  wgsl,
  write,
} from '../../src/index'
import { bakeField, declareField, fieldHost, gridOf, rasterFeature } from './field.kit'
import { names, probeEye, probeInput, probeInputs, probeRaster, probes, probeSize } from './field.probes'

const pad = (call: string, width: number) =>
  width === 4 ? call : `vec4f(${call}${', 0.0'.repeat(4 - width)})`
const show = (name: string, width: number) => [
  texture(`out.${name}`, {
    format: 'rgba32float',
    size: extent.fixed(probeSize, probeSize),
    lifetime: lifetime.frame(),
  }),
  pass.image(`out.${name}`, {
    effect: true,
    writes: [write(`out.${name}`, { as: 'value' })],
    program: {
      uses: [`probe.${name}`],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let t = vec2f(id.xy);
          let p = vec3f(t.x * 13.37 - 40.11, (t.x - t.y) * 3.3, t.y * 11.93 - 220.7);
          return Out(${pad(`probe_${name}(p)`, width)});
        }
      `,
    },
  }),
]
const wide = { range: [-1000, 1000], slot: true } as const
export const bakedArea = gridOf({
  size: [1536, 1024],
  spacing: 8,
  center: [Math.round(probeEye[0] / 8) * 8, Math.round(probeEye[2] / 8) * 8],
})
const inputs: HostModule = {
  id: 'probe',
  inputs: { 'probe.wind': () => probeInputs['probe.wind'] },
}
/** The device samples nothing here, so the picture is only a backdrop. */
const backdrop = feature(
  'test.backdrop',
  { category: 'test', description: 'Shows the first probe.' },
  pass.image('test.backdrop', {
    reads: [read('out.fbm', { as: 'source' })],
    writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
    uniforms: { tint: vec3f([1, 1, 1]) },
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        let at = id.xy * textureDimensions(source, 0) / u.target_size.xy;
        return Out(vec4f(u.tint * (textureLoad(source, vec2i(at), 0).x * 0.5 + 0.5), 1.0));
      }
    `,
  }),
)
export default {
  document: render.define(
    'fields',
    sceneData({ textureSize: 64 }),
    frame(),
    surfaces(),
    rasterFeature('probe.map', { size: [64, 64], channels: 2, precision: 'full' }),
    declareField('probe.input', probeInput, wide),
    ...names.map((name) => declareField(`probe.${name}`, probes[name], wide)),
    bakeField('probe.baked', probes.fbm, { ...wide, area: bakedArea, precision: 'full' }),
    declareField('probe.coarse', probes.fbm, { ...wide, sampling: 30 }),
    feature(
      'test.probes',
      { category: 'test', description: 'Writes the probes into textures.' },
      ...names.flatMap((name) => show(name, probes[name].width)),
      ...show('baked', 1),
      ...show('coarse', 1),
    ),
    backdrop,
    simpleToneMap(),
    present(),
  ),
  world: {
    id: 'fields',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: { 'weather.rain': probeInputs['weather.rain'] },
  },
  camera: { position: probeEye, rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [64, 64],
  modules: [sceneHost(), fieldHost({ rasters: { 'probe.map': probeRaster } }), inputs],
} satisfies RenderScene
