import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { createMaterialGraph, materialBake, surface } from '@everlight/rendering/material'
import { print, literal } from '../../src/features/material/node'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import { extent, feature, lifetime, pass, render, texture, write } from '../../src/index'
import { catalogHost, openCatalogEntry } from '../../../../examples/rendering/materials/catalog/index'
export const size = 32
export function catalogScene(ids: readonly string[], precision: 'half' | 'full' = 'half') {
  const cases = ids.map((id, i) => {
    const file = openCatalogEntry(id)
    const extentM = file.catalog!.extentM!
    const base = createMaterialGraph({ ...catalogHost, source: file }).read().plan!.surface
    const wet = surface.wet(base, 0.34)
    const grid = { width: size, height: size, extentM }
    const bake = materialBake('part' + i, wet, { ...grid, mode: 'hybrid', retain: true, precision })
    const pixel = literal(Math.max(...extentM) / size)
    const baked = bake.surface.args[0] as typeof base
    const modes = [base, baked, bake.surface]
    const targets = ['direct', 'restored', 'hybrid'].map((v) => id + '.' + v)
    const opening = file.catalog?.response?.includes('opening') ?? false
    if (opening) targets.push(id + '.coverage')
    const programs = modes.map((m) => print(m, 'matter', pixel))
    const sample = feature(
      'read' + i,
      { category: 'test', description: 'Compare direct, restored and live finish.' },
      ...targets.map((target) =>
        texture(target, { format: 'rgba16float', size: extent.output(), lifetime: lifetime.frame() }),
      ),
      {
        ...pass.image('check' + i, {
          writes: targets.map((target, j) => write(target, { as: 'value' + j })),
          program: {
            uses: [
              ...new Set([
                'field.matter',
                'field.values',
                'field.points',
                ...programs.flatMap((v) => v.uses),
              ]),
            ],
            code:
              programs
                .map((v, j) => 'fn sample' + j + '(input: SurfaceInput) -> Matter {\n' + v.body + '\n}')
                .join('\n') +
              `
 fn kernel(id: vec3u) -> Out {
 let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
 let pos = (uv - 0.5) * vec2f(${literal(extentM[0])},${literal(-extentM[1])});
 let input = SurfaceInput(vec3f(pos,0.0),vec3f(0.0,0.0,1.0),vec4f(1.0,0.0,0.0,1.0),uv,vec4f(1.0),0u,0u,true,vec2f(0.0),vec2f(0.0),${pixel});
 let a = sample0(input);
 let b = sample1(input);
 let c = sample2(input);
 return Out(vec4f(select(vec3f(0.0),a.color,a.alpha>0.0),a.roughness),vec4f(b.color,b.roughness),vec4f(c.color,c.roughness)${opening ? ',vec4f(a.alpha,b.alpha,c.alpha,1.0)' : ''});
 }`,
          },
        }),
        effect: true,
      },
    )
    return { base, wet, bake, grid, id, sample, targets }
  })
  const scene = {
    document: render.define(
      'catalog.test',
      sceneData({ textureSize: 4 }),
      frame(),
      surfaces(),
      ...cases.flatMap((c) => [c.bake.feature, c.sample]),
      feature(
        'display',
        { category: 'test', description: 'Resolve output.' },
        pass.image('display.color', {
          writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
          program: { code: 'fn kernel(id: vec3u) -> Out {return Out(vec4f(1.0));}' },
        }),
      ),
      simpleToneMap(),
      present(),
    ),
    world: {
      id: 'empty',
      revision: 1,
      meshes: [],
      textures: [],
      surfaces: [],
      instances: [],
      lights: [],
      environment: {},
    },
    camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
    size: [size, size],
    modules: [sceneHost()],
  } satisfies RenderScene
  return { cases, scene }
}
const four = catalogScene(['concrete_wall_005', 'black_oak_veneer', 'brass', 'pane'])
export const cases = four.cases
export default four.scene
