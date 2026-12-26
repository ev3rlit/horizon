import { extent, pass, read, texture, u32, wgsl, write } from '../../ir/build'
import { implementation, type FeaturePart } from '../../ir/compose'
import type { Id, Pass, Program, Texture } from '../../ir/types'

type Part = Texture | Pass

/** Sums of waves over a square, from their complex amplitudes: x[p] = sum of X[n] e^(2 pi i n p / N)
 * along both axes. There is no division by N. */

// ---------------------------------------------------------------- on the CPU

/** Prepares transforms of squares of a size that is a power of two. */
export function createFourier(size: number): Readonly<{
  /** Transforms `size` x `size` complex numbers in place, real and imaginary parts in turns. Rows
   * without waves cost nothing. */
  inverse(data: Float64Array): void
}> {
  const bits = Math.log2(size)
  const reversed = Uint32Array.from({ length: size }, (_, i) => {
    let value = 0
    for (let b = 0; b < bits; b++) value |= ((i >> b) & 1) << (bits - 1 - b)
    return value
  })
  const turns = Float64Array.from({ length: size }, (_, i) => {
    const angle = (2 * Math.PI * (i >> 1)) / size
    return i & 1 ? Math.sin(angle) : Math.cos(angle)
  })
  const line = new Float64Array(size * 2)
  /** Radix 2, decimation in time. */
  const run = (data: Float64Array, start: number, step: number) => {
    let any = false
    for (let i = 0; i < size; i++) {
      const from = (start + reversed[i] * step) * 2
      line[2 * i] = data[from]
      line[2 * i + 1] = data[from + 1]
      any ||= data[from] !== 0 || data[from + 1] !== 0
    }
    if (!any) return
    for (let span = 1; span < size; span *= 2) {
      const skip = size / span
      for (let j = 0; j < span; j++) {
        const [c, s] = [turns[j * skip], turns[j * skip + 1]]
        for (let i = j; i < size; i += 2 * span) {
          const [a, b] = [2 * i, 2 * (i + span)]
          const re = line[b] * c - line[b + 1] * s
          const im = line[b] * s + line[b + 1] * c
          line[b] = line[a] - re
          line[b + 1] = line[a + 1] - im
          line[a] += re
          line[a + 1] += im
        }
      }
    }
    for (let i = 0; i < size; i++) {
      const to = (start + i * step) * 2
      data[to] = line[2 * i]
      data[to + 1] = line[2 * i + 1]
    }
  }
  return {
    inverse(data) {
      for (let row = 0; row < size; row++) run(data, row * size, 1)
      for (let column = 0; column < size; column++) run(data, column, size)
    },
  }
}

// ---------------------------------------------------------------- on the GPU

/** Splits a transform into passes of at most four points each. */
export function fourierStages(size: number): readonly Readonly<{ radix: number; span: number }>[] {
  const stages: { radix: number; span: number }[] = []
  for (let span = 1; span < size;) {
    const radix = size / span >= 4 ? 4 : 2
    stages.push({ radix, span })
    span *= radix
  }
  return stages
}

const complexCode = wgsl`
  /** Two complex numbers at once, times one. */
  fn fourier_multiply(a: vec4f, b: vec2f) -> vec4f {
    return vec4f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x,
      a.z * b.x - a.w * b.y, a.z * b.y + a.w * b.x);
  }
  fn fourier_turn(angle: f32) -> vec2f { return vec2f(cos(angle), sin(angle)); }
`

export type FourierOptions = Readonly<{
  id: Id
  /** Power of two from 16 to 512. */
  size: number
  layers: number
  /** One or two textures `rgba32float`, 2d-array, with two complex signals each. */
  from: readonly Id[]
  /** Textures of the same size that get the sums. They have a format for storage and drawing. */
  to: readonly Readonly<{ id: Id; value: string }>[]
}>

/** Transforms every layer of textures. Devices with compute do it in two passes in the memory of
 * workgroups, others with a drawn pass for every four points. `to` says what is stored, as
 * expressions over `sums[i]`, the pair of complex sums of the texture `from[i]`. */
export function fourierTransform(options: FourierOptions): readonly FeaturePart[] {
  return [
    implementation('compute', { needs: ['compute', 'storageWrite'] }, ...computed(options)),
    implementation('drawn', {}, ...drawn(options)),
  ]
}

const between = (id: Id, size: number, layers: number) =>
  texture(id, {
    description: 'Partial sums of a Fourier transform.',
    format: 'rgba32float',
    shape: '2d-array',
    size: extent.fixed(size, size, layers),
  })
const names = (count: number, name: string) => Array.from({ length: count }, (_, i) => `${name}${i}`)

function computed({ id, size, layers, from, to }: FourierOptions): readonly Part[] {
  const half = size / 2
  const pairs = from.length
  const program = (axis: 'rows' | 'columns'): Program => ({
    code: wgsl`
      ${complexCode}
      var<workgroup> points: array<vec4f, ${size * pairs}>;
      fn place(along: u32, line: vec2u) -> vec3u {
        return vec3u(${axis === 'rows' ? 'along, line.x' : 'line.x, along'}, line.y);
      }
      fn load_point(i: u32, line: vec2u) {
        // Bits in reverse order, because the sums start with neighbours.
        let at = place(reverseBits(i) >> ${32 - Math.log2(size)}u, line);
        ${from.map((_, i) => `points[i + ${i * size}u] = textureLoad(source${i}, at.xy, at.z, 0);`).join('\n')}
      }
      fn store_point(i: u32, line: vec2u) {
        let id = place(i, line);
        var sums: array<vec4f, ${pairs}>;
        ${from.map((_, i) => `sums[${i}] = points[i + ${i * size}u];`).join('\n')}
        ${
          axis === 'rows'
            ? from.map((_, i) => `textureStore(target${i}, id.xy, id.z, sums[${i}]);`).join('\n')
            : to.map(({ value }, i) => `textureStore(target${i}, id.xy, id.z, ${value});`).join('\n')
        }
      }
      @compute @workgroup_size(${half})
      fn main(@builtin(local_invocation_index) own: u32, @builtin(workgroup_id) group: vec3u) {
        load_point(own, group.yz);
        load_point(own + ${half}u, group.yz);
        for (var span = 1u; span < ${size}u; span *= 2u) {
          workgroupBarrier();
          let j = own % span;
          let a = (own / span) * span * 2u + j;
          let turn = fourier_turn(3.14159265 * f32(j) / f32(span));
          for (var i = 0u; i < ${size * pairs}u; i += ${size}u) {
            let first = points[a + i];
            let second = fourier_multiply(points[a + span + i], turn);
            points[a + i] = first + second;
            points[a + span + i] = first - second;
          }
        }
        workgroupBarrier();
        store_point(own, group.yz);
        store_point(own + ${half}u, group.yz);
      }
    `,
  })
  const rows = names(pairs, `${id}.rows`)
  return [
    ...rows.map((name) => between(name, size, layers)),
    pass.compute(`${id}.rows`, {
      description: 'Sums along rows.',
      reads: from.map((resource, i) => read(resource, { as: `source${i}` })),
      writes: rows.map((resource, i) => write(resource, { as: `target${i}` })),
      workgroups: [1, size, layers],
      program: program('rows'),
    }),
    pass.compute(`${id}.columns`, {
      description: 'Sums along columns.',
      reads: rows.map((resource, i) => read(resource, { as: `source${i}` })),
      writes: to.map((target, i) => write(target.id, { as: `target${i}` })),
      workgroups: [1, size, layers],
      program: program('columns'),
    }),
  ]
}

/** Stockham's order needs no reversal of bits, so every texel of a pass finds its inputs by itself. */
function drawn({ id, size, layers, from, to }: FourierOptions): readonly Part[] {
  const steps = (['x', 'y'] as const).flatMap((axis) =>
    fourierStages(size).map((stage) => ({ axis, ...stage })),
  )
  let sources = from
  return steps.flatMap(({ axis, radix, span }, n) => {
    const last = n === steps.length - 1
    const targets = names(from.length, `${id}.step${n}`)
    const given = sources
    sources = targets
    const parts: Part[] = [
      pass.image(`${id}.step${n}`, {
        description: `Sums of ${radix} along ${axis === 'x' ? 'rows' : 'columns'}.`,
        reads: given.map((resource, i) => read(resource, { as: `source${i}` })),
        writes: last
          ? to.map((target, i) => write(target.id, { as: `target${i}` }))
          : targets.map((resource, i) => write(resource, { as: `target${i}` })),
        // Passes that differ in numbers only share a shader.
        uniforms: { span: u32(span) },
        program: {
          code: wgsl`
            ${complexCode}
            fn kernel(id: vec3u) -> Out {
              let i = id.${axis};
              let whole = u.span * ${radix}u;
              let first = (i / whole) * u.span + i % u.span;
              let angle = 6.28318531 * f32(i % whole) / f32(whole);
              var sums: array<vec4f, ${from.length}>;
              for (var m = 0u; m < ${radix}u; m++) {
                let along = first + m * ${size / radix}u;
                let at = ${axis === 'x' ? 'vec2u(along, id.y)' : 'vec2u(id.x, along)'};
                let turn = fourier_turn(angle * f32(m));
                ${given.map((_, k) => `sums[${k}] += fourier_multiply(textureLoad(source${k}, at, id.z, 0), turn);`).join('\n')}
              }
              return Out(${last ? to.map(({ value }) => value).join(', ') : given.map((_, k) => `sums[${k}]`).join(', ')});
            }
          `,
        },
      }),
    ]
    return last ? parts : [...targets.map((name) => between(name, size, layers)), ...parts]
  })
}
