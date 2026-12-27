import {
  cycle,
  extent,
  lifetime,
  module,
  pass,
  read,
  texture,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { feature, implementation } from '../../ir/compose'
import type { Material } from '../../ir/types'
import { fail } from '../../ir/fault'

/** Entries use the same seed offset as noise_fractal. No view-dependent values,
 * interpolants or derivatives are ever stored in the cache. */
export function latticePages(material: Material, limit = 4) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 32)
    fail('latticeBudget', [material.id], 'Expected 0 to 32 lattice pages.')
  const ranked = new Map<number, number>()
  const steps = material.graph?.steps ?? []
  for (const { op, args, params } of steps) {
    if (op !== 'field.fractal@1' || steps[args[0]]?.op !== 'point.world@1') continue
    const { size, seed, octaves, lacunarity } = params
    if (
      typeof size !== 'number' ||
      typeof seed !== 'number' ||
      typeof octaves !== 'number' ||
      typeof lacunarity !== 'number' ||
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > 1e6
    )
      continue
    for (let i = 0; i < Math.min(octaves, 16); i++) {
      const id = seed + 101 * i
      ranked.set(id, Math.max(ranked.get(id) ?? 0, size / lacunarity ** i))
    }
  }
  return [...ranked]
    .sort(([a, x], [b, y]) => y - x || a - b)
    .slice(0, limit)
    .map(([seed]) => seed)
}

/** Page of 32³ lattice points centred at signed coordinate zero. The 2D atlas is
 * shared across cameras of a world. A miss evaluates the identical integer math.
 * The caller can omit this feature to use the direct slot everywhere. */
export function materialLattice(material: Material, limit = 4) {
  const seeds = latticePages(material, limit)
  if (!seeds.length) return []
  const key = 'lattice.s' + seeds.join('_')
  const id = key + '.values'
  return feature(
    'lattice.cache',
    { category: 'material', description: 'Resident coarse material lattice.' },
    implementation(
      'resident',
      { route: 'cache' },
      cycle(key, { update: update.once() }),
      texture(id, {
        budget: 'cache',
        size: extent.fixed(1024, 32 * seeds.length),
        format: 'rgba32float',
        lifetime: lifetime.persistent('world'),
      }),
      pass.image('lattice.populate', {
        cycle: key,
        writes: [write(id, { as: 'value' })],
        evaluation: {
          version: 1,
          domain: 'world-xyz',
          output: 'value',
          consumer: 'shared',
          depends: [],
          samples: [],
        },
        program: {
          uses: ['field.latticeMath'],
          code: wgsl`
    fn kernel(id:vec3u)->Out{
      var seeds=array<u32,${seeds.length}>(${seeds.map((v) => v + 'u').join(',')});
      let at=vec3i(vec3u(id.x%32u,id.y%32u,id.x/32u))-16;
      let v=noise_lattice(at,seeds[id.y/32u]);
      return Out(vec4f(noise_corner(v,vec3i(0)),1.0));
    }
   `,
        },
      }),
      module('lattice.read', {
        description: 'Exact table lookup for resident signed coordinates.',
        fills: 'field.lattice',
        uses: ['field.latticeMath'],
        reads: [read(id, { as: 'cached_lattice' })],
        code: wgsl`
    fn field_lattice(start:vec3u,cell:vec3i,offset:vec3i,seed:u32)->vec3f{
      let point=cell+offset;
      if(all(point>=vec3i(-16)) && all(point<vec3i(16))){
        let local=point+16;
        let base=vec2i(local.x+local.z*32,local.y);
        switch seed {
          ${seeds.map((s, i) => `case ${s}u: {return textureLoad(cached_lattice,base+vec2i(0,${i * 32}),0).rgb;}`).join('\n')}
          default: {}
        }
      }
      return noise_corner(start,offset);
    }
   `,
      }),
    ),
    implementation('evaluate', { route: 'direct' }),
  )
}
