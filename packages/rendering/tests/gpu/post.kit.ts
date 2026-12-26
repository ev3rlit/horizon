/** Pictures with a formula instead of a scene, for the tests of the post passes. */
import { frame, present } from '../../src/features'
import { sceneData, sceneHost, type HostModule, type RenderScene } from '../../src/host'
import {
  f32,
  feature,
  input,
  pass,
  render,
  wgsl,
  write,
  type DocumentPart,
  type Module,
} from '../../src/index'
import { emptyWorld } from './lighting-numbers.scene'

/** `body` returns the linear colour at `uv` and `pixel`; `u.light` is the input test.light. */
export const picture = (body: string) =>
  feature(
    'test.picture',
    { category: 'debug', description: 'A picture with a formula.' },
    pass.image('test.picture', {
      writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
      uniforms: { light: f32(input('test.light')) },
      program: wgsl`
        fn picture(uv: vec2f, pixel: vec2u) -> vec3f {
          ${body}
        }
        fn kernel(id: vec3u) -> Out {
          let shift = u.light * 0.0;
          return Out(vec4f(picture((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy), id.xy) + shift, 1.0));
        }
      `,
    }),
  )
export const postScene = (
  id: string,
  size: readonly [number, number],
  parts: readonly DocumentPart[],
  options: Partial<Pick<RenderScene, 'at'>> & { modules?: readonly HostModule[] } = {},
): RenderScene => ({
  document: render.define(id, sceneData({ textureSize: 4 }), frame(), ...parts, present()),
  world: { ...emptyWorld, environment: { 'test.light': 1 } },
  // An exposure near 1, so that bright colours stay in the range of half floats.
  camera: {
    ...{ position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
    ...{ aperture: 1, shutter: 1, iso: 100 },
  },
  size,
  ...options,
  modules: [sceneHost(), ...(options.modules ?? [])],
})
/** A copy of a module under other names, so that one program can hold several of them. */
export function renamed(item: Module, id: string, names: Readonly<Record<string, string>>): Module {
  let text = JSON.stringify({ ...item, id, fills: undefined })
  for (const [from, to] of Object.entries(names)) text = text.replaceAll(from, to)
  return JSON.parse(text) as Module
}
