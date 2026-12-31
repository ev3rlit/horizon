import { cube, harmonics } from '../features/lighting/sphere'
import { extent, input, lifetime, module, pass, read, texture, u32, wgsl, write } from '../ir/build'
import { defineFeature } from '../ir/feature'
import { implementation } from '../ir/compose'
import type { Read, Write } from '../ir/types'

/** 16×16 captures. Each 4×4 bin is one job per SH coefficient, plus a depth reduction.
 * Keep the exact face order and basis used for the engine's reflection probes. */
const side = 16
const bin = 4
const bins = (6 * side * side) / (bin * bin)
const coefficients = 9
const width = coefficients + bins

// Normalise sphere.ts midpoint weights to 4π, before applying the cosine kernel once.
function solidAngleScale() {
  let sum = 0
  for (let y = 0; y < side; ++y) {
    for (let x = 0; x < side; ++x) {
      const u = ((x + 0.5) * 2) / side - 1
      const v = ((y + 0.5) * 2) / side - 1
      sum += 24 / (side * side * (1 + u * u + v * v) ** 1.5)
    }
  }
  return (4 * Math.PI) / sum
}

const active = input('lighting.project')

type Stage = Readonly<{
  id: string
  reads: readonly Read[]
  writes: readonly Write[]
  uses: readonly string[]
  calculate: string
  size: readonly [number, number]
}>

// The planner normally prefers an attachment for flat images. Declare the compute
// implementation explicitly so the stem and reduction can share one dispatch layout.
function projectStage(stage: Stage, compute: boolean) {
  const {
    id,
    reads,
    writes,
    uses,
    calculate,
    size: [w, h],
  } = stage
  const common = { when: active, reads, writes }
  if (!compute)
    return pass.image(id, {
      ...common,
      program: {
        uses,
        code: wgsl`
      ${calculate}
      fn kernel(id: vec3u) -> Out { return Out(project_at(id)); }
    `,
      },
    })
  return pass.compute(id, {
    ...common,
    workgroups: [Math.ceil(w / 16), h, 1],
    program: {
      uses,
      code: wgsl`
      ${calculate}
      @compute @workgroup_size(16,1)
      fn main(@builtin(global_invocation_id) id: vec3u) {
        if (id.x < ${w}u) {
          textureStore(projected_values, id.xy, project_at(id));
        }
      }
    `,
    },
  })
}

/** The image passes lower to compute or fullscreen draws. Each destination is distinct from
 * its sources, including on WebGL 2. The final small blit only replaces an inactive row. */
export const projection = defineFeature({
  id: 'lighting.projection',
  category: 'lighting',
  description: 'Project a complete world capture into directional irradiance and distance moments.',
  parameters: {},
  build: () => [
    cube,
    harmonics,
    texture('lighting.partial', {
      description: 'Contributions of sixteen rays to each SH coefficient and one distance bin.',
      format: 'rgba32float',
      size: extent.fixed(coefficients + 1, bins),
    }),
    texture('lighting.reduced', {
      description: 'One unpublished row of cosine-convolved SH and normalised distance moments.',
      format: 'rgba16float',
      size: extent.fixed(width, 1),
    }),
    texture('lighting.atlas', {
      description: 'One bank row per completed cell capture, independently addressed by the host.',
      format: 'rgba16float',
      size: extent.fixed(width, 32),
      lifetime: lifetime.persistent('world'),
      stages: ['published', 'next'],
      meaning:
        '0..8 RGB irradiance (lx) divided by A. 9..104 mean / D, second moment / D², observed count, open count.',
    }),
    implementation(
      'compute',
      { needs: ['compute'] },
      ...stages.map((stage) => projectStage(stage, true)),
    ),
    implementation('raster', {}, ...stages.map((stage) => projectStage(stage, false))),
    publish,
  ],
})

function partialCode(hitsOnly: boolean) {
  return wgsl`
        fn project_at(id: vec3u) -> vec4f {
          let face = id.y / 16u;
          let base = vec2u(id.y % 4u, (id.y / 4u) % 4u) * 4u;
          var sums = vec4f(0.0);
          for (var i = 0u; i < 16u; i++) {
            let xy = base + vec2u(i % 4u, i / 4u);
            let observed = textureLoad(cell_faces, xy, face, 0);
            let depth = observed.w;
            // Negative marks missing or back-facing samples. Only a depth of 1 sees the sky.
            if (depth < 0.0) { continue; }
            if (!(depth <= 1.0)) { return vec4f(-1.0); }
            let open_ray = depth == 1.0;
            if (id.x == 9u) {
              sums += vec4f(depth, depth * depth, 1.0, select(0.0, 1.0, open_ray));
            } else {
              let direction = cube_direction(vec3u(xy,face),16.0);
              var incoming = observed.rgb;
              if (open_ray) { ${hitsOnly ? 'continue;' : 'incoming = sky_radiance(direction,0.0);'} }
              if (!(all(incoming >= vec3f(0.0)) && all(incoming <= vec3f(65504.0)))) {
                return vec4f(-1.0);
              }
              let weight = harmonic(id.x,direction) * cube_angle(xy,16.0);
              sums += vec4f(incoming * weight,1.0);
            }
          }
          return sums;
        }
      `
}

const stages: readonly Stage[] = [
  {
    id: 'lighting.partial',
    size: [coefficients + 1, bins],
    reads: [read('lighting.faces', { as: 'cell_faces' })],
    writes: [write('lighting.partial', { as: 'projected_values' })],
    uses: ['lighting.cube', 'lighting.harmonics', 'sky.radiance'],
    calculate: partialCode(false),
  },
  {
    id: 'lighting.reduce',
    size: [width, 1],
    uses: [],
    reads: [read('lighting.partial', { as: 'blocks' })],
    writes: [write('lighting.reduced', { as: 'projected_values' })],
    calculate: wgsl`
        fn project_at(id: vec3u) -> vec4f {
          if (id.x >= 9u) {
            let moments = textureLoad(blocks,vec2u(9u,id.x - 9u),0);
            if (moments.z <= 0.0) { return vec4f(0.0); }
            return vec4f(moments.xy / moments.z,moments.zw);
          }
          var total = vec4f(0.0);
          for (var i = 0u; i < 96u; i++) {
            let partial = textureLoad(blocks,vec2u(id.x,i),0);
            if (partial.w < 0.0) { return vec4f(0.0); }
            total += partial;
          }
          if (total.w == 0.0) { return vec4f(0.0); }
          let cosine = select(select(0.7853981634,2.0943951024,id.x < 4u),3.1415926536,id.x == 0u);
          // A full constant capture peaks at 2π√π L on band 0. A scale of 16 is
          // sufficient even at the largest finite half-float input. Keep dim colours unscaled.
          let irradiance = total.rgb * (cosine * ${solidAngleScale()});
          let scale = select(1.0,16.0,any(abs(irradiance) > vec3f(60000.0)));
          return vec4f(irradiance / scale,scale);
        }
      `,
  },
]
const publish = pass.raster('lighting.publish', {
  when: active,
  viewport: input('lighting.row'),
  uniforms: { cell_index: u32(input('lighting.index')) },
  reads: [read('lighting.reduced', { as: 'complete_row' })],
  writes: [write('lighting.atlas', { as: 'published_row', stage: 'next', mode: 'modify' })],
  effect: true,
  program: wgsl`
        @fragment
        fn fragment(in: Screen) -> Out {
          let at = vec2i(in.position.xy);
          if (at.y != i32(u.cell_index)) { discard; }
          return Out(textureLoad(complete_row,vec2i(at.x,0),0));
        }
      `,
})

/** Local receiver lookup. The caller resolves the address generation, front side and
 * geometric connectivity before normalising its valid neighbour weights. */
export const projectionLookup = module('lighting.lookup', {
  description: 'Sample one committed irradiance and depth row from a world-space cell.',
  reads: [read('lighting.atlas', { as: 'cell_atlas', stage: 'published' })],
  uses: ['lighting.harmonics'],
  code: wgsl`
    fn cell_irradiance(row: i32, normal: vec3f) -> vec3f {
      var sum = vec3f(0.0);
      for (var i = 0u; i < 9u; i++) {
        let coefficient = textureLoad(cell_atlas,vec2i(i32(i),row),0);
        sum += coefficient.rgb * (coefficient.a * harmonic(i,normal));
      }
      return max(sum,vec3f(0.0));
    }

    // Inverse of lighting.cube. Integer texel access keeps adjacent face edges distinct.
    fn cell_bin(delta: vec3f) -> i32 {
      let a = abs(delta);
      var face = 0;
      var p = vec2f(0.0);
      if (a.x >= a.y && a.x >= a.z) {
        face = select(1,0,delta.x >= 0.0);
        p = vec2f(select(delta.z,-delta.z,face == 0),-delta.y);
      } else if (a.y >= a.z) {
        face = select(3,2,delta.y >= 0.0);
        p = vec2f(delta.x,select(-delta.z,delta.z,face == 2));
      } else {
        face = select(5,4,delta.z >= 0.0);
        p = vec2f(select(-delta.x,delta.x,face == 4),-delta.y);
      }
      let major = max(a.x,max(a.y,a.z));
      let xy = clamp(vec2i((p / max(major,1e-8) + 1.0) * 2.0),vec2i(0),vec2i(3));
      return 9 + face * 16 + xy.y * 4 + xy.x;
    }

    fn cell_visibility(row: i32, delta: vec3f, radius: f32, moments: bool) -> f32 {
      let r = length(delta);
      if (radius <= 0.0 || r > radius || row < 0 || row >= 32) { return 0.0; }
      if (textureLoad(cell_atlas,vec2i(0,row),0).w <= 0.0) { return 0.0; }
      let stats = textureLoad(cell_atlas,vec2i(cell_bin(delta),row),0);
      if (stats.z <= 0.0) { return 0.0; }
      let support = stats.z / 16.0;
      let mean = stats.x * radius;
      if (stats.w == stats.z || r <= mean + 0.02) { return support; }
      if (!moments) { return 0.0; }
      let variance = max((stats.y - stats.x * stats.x) * (radius * radius),0.0004);
      let difference = r - mean;
      return support * variance / (variance + difference * difference);
    }
  `,
})

/** Share receiver level selection, geometric support and normalisation with the
 * verification pass. Only verification tracks the winning row of the final level. */
export function irradianceCode(hitsOnly = false) {
  const output = (sample: string) => (hitsOnly ? `HitBlend(${sample}, strongest)` : sample)
  return `${hitsOnly ? 'struct HitBlend { value: vec4f, source: vec2f, }' : ''}
 fn ${hitsOnly ? 'hit_irradiance' : 'probe_irradiance'}(p: vec3f, n: vec3f) -> ${hitsOnly ? 'HitBlend' : 'vec4f'} {
   ${hitsOnly ? 'var strongest=vec2f(0.0);' : ''}
   var weight=0.0;
   var width=1e20;
   var rgb=vec3f(0.0);
   for (var i=0u;i<u.cell_count;i++) {
     let delta=cell_offset(i,p);
     let step_m=u.cell_center[i].w;
     if (step_m>width || dot(n,delta)>0.02) { continue; }
     let t=max(vec3f(0.0),vec3f(1.0)-abs(delta)/step_m);
     let basis=t.x*t.y*t.z;
     if (basis<=0.0) { continue; }
     let row=i32(u.cell_rows[i].x);
     let w=basis*lighting_support(row,delta,64.0*step_m);
     if(w<=0.0) { continue; }
     if(step_m<width) { width=step_m; weight=0.0; rgb=vec3f(0.0); ${hitsOnly ? 'strongest=vec2f(0.0);' : ''} }
     ${hitsOnly ? 'if(w>strongest.y){ strongest=vec2f(f32(row+1),w); }' : ''}
     weight+=w;
     rgb+=${hitsOnly ? 'hit_cell' : 'cell_irradiance'}(row,n)*w;
   }
   if(weight<=0.0){return ${output('vec4f(0.0)')};}
   return ${output('vec4f(rgb/weight,min(1.0,weight))')};
 }
 `
}

/** Optional verification companion. Project only light arriving from other
 * surfaces into the same inactive row, with the same face set and scaling.
 * It never feeds the primary lighting path or changes its publication order. */
export function hitProjection() {
  return [
    texture('lighting.hitAtlas', {
      format: 'rgba16float',
      size: extent.fixed(width, 32),
      lifetime: lifetime.persistent('world'),
      stages: ['published', 'next'],
    }),
    pass.raster('lighting.hitBegin', {
      when: input('lighting.empty'),
      writes: [write('lighting.hitAtlas', { as: 'color', mode: 'modify', stage: 'published' })],
      program: wgsl`@fragment fn fragment(in: Screen) -> Out { return Out(vec4f(0.0)); }
      `,
    }),
    texture('lighting.hitPartial', {
      format: 'rgba32float',
      size: extent.fixed(coefficients, bins),
    }),
    projectStage(
      {
        ...stages[0],
        id: 'lighting.hitPartial',
        size: [coefficients, bins],
        uses: ['lighting.cube', 'lighting.harmonics'],
        writes: [write('lighting.hitPartial', { as: 'projected_values' })],
        calculate: partialCode(true),
      },
      false,
    ),
    pass.raster('lighting.hitPublish', {
      when: active,
      viewport: input('lighting.row'),
      uniforms: { cell_index: u32(input('lighting.index')) },
      reads: [read('lighting.hitPartial', { as: 'blocks' })],
      writes: [write('lighting.hitAtlas', { as: 'hit_row', mode: 'modify', stage: 'next' })],
      effect: true,
      program: wgsl`
        ${stages[1].calculate}
        @fragment fn fragment(in: Screen) -> Out {
          let at=vec2u(in.position.xy);
          if(at.y != u.cell_index || at.x >= 9u){ discard; }
          return Out(project_at(vec3u(at.x,0u,0u)));
        }
      `,
    }),
  ]
}
