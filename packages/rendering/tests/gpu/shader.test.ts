import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import type { Pass, Resource } from '../../src/ir/types'
import { linkProgram } from '../../src/shader/link'
import { packUniforms, viewLayout, type PackValue } from '../../src/shader/layout'
import type { LinkedProgram } from '../../src/shader/types'
import { capabilities, image, planOf } from '../shader-kit'
import * as corpus from './shader.corpus'
import * as stress from './shader.stress'
import { withGpuPage, type Page } from './harness'
import type { Job } from './shader.page'

const { size } = corpus
const view = packUniforms(viewLayout, {
  ...Object.fromEntries(
    viewLayout.fields.map(({ name, size: bytes }, i) => [
      name,
      bytes === 4 ? i + 1 : Array.from({ length: bytes / 4 }, (_, k) => (i + 1) * 0.5 + k),
    ]),
  ),
  cell: [-3, 2, 9],
})

const shared = {
  modules: [...corpus.modules, ...corpus.extraModules],
  slots: corpus.slots,
  resources: corpus.resources,
  absent: ['out.none'],
  capabilities: {
    ...capabilities,
    formats: {
      ...capabilities.formats,
      depth16unorm: { render: true, blend: false, filter: false, store: false },
    },
  },
}

/** Values for every uniform of a program, as the host would supply them. */
function uniformBytes(program: LinkedProgram, host: Readonly<Record<string, number>> = {}): number[] {
  const binding = program.bindings.find((item) => item.kind === 'uniforms')
  if (binding?.kind !== 'uniforms') return []
  const values: Record<string, PackValue> = {
    part_origin: [0, 0, 0],
    part_size: [size, size, 1],
    target_size: [size, size, 1],
    ...host,
  }
  for (const [name, { value }] of Object.entries(binding.values)) values[name] = value as PackValue
  return [...packUniforms(binding.layout, values)]
}

const run = (page: Page, kind: 'webgpu' | 'webgl2', job: Job): Promise<Float32Array> =>
  page.evaluate(([name, item]) => shaderPage[name](item), [kind, job] as const)

function compare(name: string, a: Float32Array, b: Float32Array, tolerance: number) {
  let worst = 0
  let at = 0
  a.forEach((value, i) => {
    const difference = Object.is(value, b[i]) ? 0 : Math.abs(value - b[i]) / Math.max(1, Math.abs(value))
    if (!(difference <= worst)) [worst, at] = [Number.isNaN(difference) ? Infinity : difference, i]
  })
  const where = `texel ${(at >> 2) % size},${Math.floor((at >> 2) / size)} channel ${at & 3}`
  assert.ok(worst <= tolerance, `${name}: ${where} is ${a[at]} and ${b[at]}, ${worst} apart`)
  return worst
}

describe('programs on a real GPU', () => {
  let page: Page
  let finish: () => void
  let session: Promise<unknown>
  before(async () => {
    const ready = Promise.withResolvers<Page>()
    const done = new Promise<void>((resolve) => (finish = resolve))
    session = withGpuPage(join(import.meta.dirname, 'shader.page.ts'), async (opened) => {
      ready.resolve(opened)
      await done
    })
    session.catch(ready.reject)
    page = await ready.promise
  })
  after(async () => {
    finish()
    await session
  })

  for (const kernel of [...corpus.kernels, ...stress.kernels])
    it(`computes ${kernel.name} alike in WGSL and GLSL`, async (test) => {
      const pass = image(kernel.code, {
        reads: kernel.reads ?? [],
        samplers: kernel.samplers ?? {},
        uniforms: corpus.uniforms,
        program: { uses: kernel.uses ?? [], code: kernel.code },
      }) as Extract<Pass, { type: 'image' }>
      const setup = { ...shared, pass }
      const link = (method: 'compute' | 'fragment', target: 'wgsl' | 'glsl') => {
        const { plan, planned } = planOf({ ...setup, method })
        return linkProgram(planned, 0, plan, target)
      }
      const job = (program: LinkedProgram): Job => ({
        program,
        width: size,
        height: size,
        uniforms: uniformBytes(program, kernel.host),
        view: [...view],
        textures: corpus.textures,
        buffers: corpus.buffers,
      })
      const compute = await run(page, 'webgpu', job(link('compute', 'wgsl')))
      const fragment = await run(page, 'webgpu', job(link('fragment', 'wgsl')))
      const webgl = await run(page, 'webgl2', job(link('fragment', 'glsl')))
      kernel.expected?.forEach((value, i) => assert.equal(compute[i], Math.fround(value)))
      assert.ok(new Set(compute).size > 4, 'The kernel must produce different values')
      compare('compute and fragment', compute, fragment, kernel.tolerance)
      const worst = compare('WebGPU and WebGL 2', compute, webgl, kernel.tolerance)
      test.diagnostic(`largest relative difference ${worst}`)
    })

  for (const drawing of corpus.drawings)
    it(`draws ${drawing.name} alike in WGSL and GLSL`, async (test) => {
      const pass: Pass = {
        kind: 'pass',
        type: 'raster',
        id: 'test.pass',
        writes: [{ resource: 'out.color', as: 'color' }],
        draw: { kind: 'vertices', count: drawing.raster?.count ?? 3 },
        ...drawing.pass,
        program: { code: drawing.code },
      }
      const { plan, planned } = planOf({ ...shared, pass })
      const draw = async (kind: 'webgpu' | 'webgl2') => {
        const program = linkProgram(planned, 0, plan, kind === 'webgpu' ? 'wgsl' : 'glsl')
        return run(page, kind, {
          program,
          width: size,
          height: size,
          uniforms: uniformBytes(program),
          view: [...view],
          textures: corpus.textures,
          buffers: corpus.buffers,
          raster: { count: 3, ...drawing.raster },
        })
      }
      const [webgpu, webgl] = [await draw('webgpu'), await draw('webgl2')]
      const worst = compare('WebGPU and WebGL 2', webgpu, webgl, drawing.tolerance)
      drawing.check((x, y) => [...webgpu.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)])
      test.diagnostic(`largest relative difference ${worst}`)
    })

  it('changes storage buffers with atomics, workgroup memory and runtime array lengths', async () => {
    const field = (name: string, type: 'u32' | 'f32' | 'vec3f') => ({ name, type })
    const resources: Resource[] = [
      {
        kind: 'buffer',
        id: 'test.particles',
        struct: 'Particle',
        fields: [field('position', 'vec3f'), field('kind', 'u32')],
        count: 64,
        lifetime: { kind: 'transient' },
      },
      {
        kind: 'buffer',
        id: 'test.tally',
        struct: 'Tally',
        fields: [field('count', 'u32'), field('highest', 'u32')],
        count: 4,
        lifetime: { kind: 'transient' },
      },
    ]
    const pass: Pass = {
      kind: 'pass',
      type: 'compute',
      id: 'test.pass',
      writes: [
        { resource: 'test.particles', as: 'particles' },
        { resource: 'test.tally', as: 'tally' },
      ],
      uniforms: { step: { type: 'f32', value: 0.5 } },
      workgroups: [4, 1, 1],
      program: {
        code: `
const width = 16u;
var<workgroup> heights: array<f32, width>;
fn note(kind: u32, index: u32) {
  let row = &tally[kind];
  atomicAdd(&row.count, 1u);
  atomicMax(&tally[kind].highest, index);
}
@compute @workgroup_size(width) fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
  let item = &particles[min(id.x, arrayLength(&particles) - 1u)];
  (*item).position.x += u.step;
  heights[local] = item.position.x;
  workgroupBarrier();
  item.position.y = heights[(local + 1u) % width];
  note(item.kind, id.x);
}`,
      },
    }
    const { plan, planned } = planOf({ pass, resources })
    const program = linkProgram(planned, 0, plan, 'wgsl')
    const floats = new Float32Array(64 * 4).map((_, i) => (i % 4 === 0 ? i / 4 : 0))
    const particles = new Uint32Array(floats.buffer).map((word, i) =>
      i % 4 === 3 ? (i >> 2) % 3 : word,
    )
    const result = await page.evaluate((job) => shaderPage.simulate(job), {
      program,
      groups: 4,
      uniforms: uniformBytes(program),
      buffers: { particles: [...particles], tally: Array.from({ length: 8 }, () => 0) },
    })
    assert.deepEqual([...result.tally], [22, 63, 21, 61, 21, 62, 0, 0])
    const moved = new Float32Array(result.particles.slice().buffer)
    assert.deepEqual([...moved.subarray(0, 2)], [0.5, 1.5])
    assert.deepEqual([...moved.subarray(31 * 4, 31 * 4 + 2)], [31.5, 16.5])
  })

  it('shares memory between the invocations of a group and writes storage textures', async () => {
    const pass: Pass = {
      kind: 'pass',
      type: 'compute',
      id: 'test.pass',
      writes: [{ resource: 'out.color', as: 'color' }],
      workgroups: { cover: 'out.color', size: [8, 8, 1] },
      program: {
        code: `
struct Shared { sum: atomic<u32>, low: atomic<i32>, high: atomic<u32>, bits: atomic<u32>, raised: atomic<u32> }
var<workgroup> tile: Shared;
var<workgroup> cells: array<array<f32, 8>, 8>;
var<workgroup> origin: vec2u;
fn raise(value: ptr<workgroup, atomic<u32>>, by: u32) {
  var old = atomicLoad(value);
  loop {
    let tried = atomicCompareExchangeWeak(value, old, old + by);
    if (tried.exchanged) { break; }
    old = tried.old_value;
  }
}
@compute @workgroup_size(8, 8)
fn main(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_id) local: vec3u,
  @builtin(local_invocation_index) index: u32,
  @builtin(workgroup_id) group: vec3u,
) {
  if (index == 0u) { atomicStore(&tile.high, 1u); atomicStore(&tile.bits, 0u); }
  workgroupBarrier();
  atomicAdd(&tile.sum, index + 1u);
  atomicMin(&tile.low, -i32(id.x * id.y));
  atomicMax(&tile.high, id.x + id.y * 16u);
  if (index < 32u) { atomicOr(&tile.bits, 1u << index); } else { atomicXor(&tile.bits, 0u); }
  raise(&tile.raised, 3u);
  cells[local.y][local.x] = f32(id.x) + f32(id.y) * 100.0;
  if (index == 5u) { origin = group.xy * 8u; }
  let start = workgroupUniformLoad(&origin);
  let mirrored = cells[7u - local.y][7u - local.x];
  let full = f32(atomicLoad(&tile.bits) == 0xffffffffu);
  textureStore(color, id.xy, vec4f(
    f32(atomicLoad(&tile.sum) + atomicLoad(&tile.raised) * 10000u),
    f32(atomicLoad(&tile.low)) - f32(atomicLoad(&tile.high)) * 1000.0,
    mirrored + full * 0.5,
    f32(start.x + start.y * 100u)));
}`,
      },
    }
    const { plan, planned } = planOf({ ...shared, pass })
    const program = linkProgram(planned, 0, plan, 'wgsl')
    const pixels = await run(page, 'webgpu', {
      program,
      width: size,
      height: size,
      uniforms: uniformBytes(program),
      view: [...view],
      textures: corpus.textures,
      buffers: corpus.buffers,
    })
    const wanted = Array.from({ length: size * size }, (_, i) => {
      const [x, y] = [i % size, Math.floor(i / size)]
      const [left, top] = [x & 8, y & 8]
      const [right, bottom] = [left + 7, top + 7]
      return [
        2080 + 64 * 3 * 10000,
        -right * bottom - (right + bottom * 16) * 1000,
        right - (x & 7) + (bottom - (y & 7)) * 100 + 0.5,
        left + top * 100,
      ]
    })
    assert.deepEqual([...pixels], wanted.flat())
  })

  for (const [name, setup] of Object.entries(corpus.shapes))
    it(`compiles ${name} on both APIs`, async () => {
      for (const target of ['wgsl', 'glsl'] as const) {
        const method =
          setup.pass.type === 'image' ? (target === 'wgsl' ? 'compute' : 'fragment') : undefined
        const { plan, planned } = planOf({ ...setup, method })
        await page.evaluate((item) => shaderPage.compile(item), linkProgram(planned, 0, plan, target))
      }
    })
})
