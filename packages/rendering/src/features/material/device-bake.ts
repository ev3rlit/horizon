import { displayModule } from '../common/display'
import {
  cycle,
  input,
  u32,
  extent,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  update,
  write,
} from '../../ir/build'
import { feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { hashText } from '../../shader/hash'
import { seededCode } from './field'
import {
  inputName,
  literal,
  node,
  print,
  steps,
  vector,
  whole,
  within,
  type Surface,
  type Node,
} from './node'

export type MaterialBakeRequest = Readonly<{
  mode: 'bake' | 'hybrid'
  /** Bind the common origin of fractal and cell seeds. Other salts stay literal. */
  seed?: Readonly<{ input: string; base: number }>
  /** Explicitly allow named field.input values in the baked layer. */
  inputs?: readonly string[]
  /** Require storage writes on a compute-capable device. Otherwise use the image planner. */
  compute?: boolean
  width: number
  height: number
  extentM: readonly [number, number]
  bytesPerSample?: number
  maxAttachments?: number
  retain?: boolean
  samples?: 1 | 4
  /** Preserve small metre differences on surfaces with a large height range. */
  precision?: 'half' | 'full'
}>
/** Partition whole RGBA16F outputs; one declaration owns the complete set of writers. */
export function materialPassGroups(count: number, bytesPerSample = 32, maxAttachments = 4) {
  const size = Math.min(Math.floor(bytesPerSample / 8), maxAttachments)
  if (!Number.isSafeInteger(size) || size < 1)
    fail('material.budget', ['bytesPerSample'], 'Cannot write a single RGBA16F plane', {
      bytesPerSample,
      maxAttachments,
    })
  whole(count, 'count', 1, 64)
  return Array.from({ length: Math.ceil(count / size) }, (_, i) =>
    Array.from({ length: Math.min(size, count - i * size) }, (_, j) => i * size + j),
  )
}
const pack = [
  'vec4f(m.color * m.alpha, m.alpha)',
  'vec4f(r2 * r2, m.metallic, m.occlusion, m.wetness)',
  'vec4f(g, dot(g,g) + m.slope.lost, m.relief * m.depth)',
  'vec4f(m.emissive, m.depth)',
]
function substitute(root: Surface, old: Surface, replacement: Surface) {
  const done = new Map<Node, Node>([[old, replacement]])
  for (const item of steps(root)) {
    if (done.has(item)) continue
    const args = item.args.map((a) => done.get(a)!)
    done.set(item, args.every((v, i) => v === item.args[i]) ? item : { ...item, args })
  }
  return done.get(root) as Surface
}
export function bakeBasis(id: string, root: Surface, request: MaterialBakeRequest) {
  const { width, height, extentM } = request
  whole(width, 'width', 1, 8192)
  whole(height, 'height', 1, 8192)
  for (const n of extentM) within(n, 'extentM', 1e-6, 1e6)
  const base = request.mode === 'hybrid' && root.op === 'wet' ? (root.args[0] as Surface) : root
  const live = new Set(request.inputs ?? [])
  const used = new Set<string>()
  const seed = request.seed
  let largest = -1
  if (seed) {
    whole(seed.base, 'seed.base', 0, 1e6)
    if (!seed.input || live.has(seed.input))
      fail('material.seed', [id], 'Expected a distinct seed input')
  }
  for (const item of steps(base)) {
    if (item.op === 'input' && item.input && live.has(item.input)) used.add(item.input)
    if (seed && (item.op === 'fractal' || item.op === 'cells')) {
      const offset = whole(item.literals!.at(-1)! - seed.base, 'seed.offset', 0, 1e6 - seed.base)
      largest = Math.max(largest, offset)
    }
    if (
      !item.op ||
      (item.input !== undefined && (item.op !== 'input' || !live.has(item.input))) ||
      (item.derives && item.op !== 'uv') ||
      ['instance', 'shade', 'react'].includes(item.op)
    )
      fail(
        'material.unsupported',
        [id, item.op ?? item.gives],
        'Expected standard XY fields with declared inputs',
        { input: item.input },
      )
    if (
      item.op === 'surface' &&
      !item.literals![0] &&
      (item.args[3].op !== 'constant' || item.args[3].literals![0] !== 0.5)
    )
      fail('material.unsupported', [id, 'relief'], 'A zero-depth varying relief requires an extra plane')
  }
  const samples = request.samples ?? 1
  if (samples !== 1 && samples !== 4) fail('material.samples', ['samples'], 'Use one or four samples')
  if (used.size !== live.size) fail('material.inputs', [id], 'Unused field input')
  if (seed && largest < 0) fail('material.seed', [id], 'No fractal or cell seeds to bind')
  const pixel = literal(Math.max(extentM[0] / width, extentM[1] / height) / Math.sqrt(samples))
  const expression = (item: Node) => {
    if (!seed || (item.op !== 'fractal' && item.op !== 'cells')) return item.code
    const args = item.literals!
    return seededCode(item.op, args, `(u.${inputName(seed.input)} + ${args.at(-1)! - seed.base}u)`)
  }
  const printed = print(base, 'matter', pixel, expression)
  if (seed) {
    used.add(seed.input)
    printed.uniforms[inputName(seed.input)] = u32(input(seed.input))
  }
  const policy = used.size ? update.onChange(...used) : update.once()
  const bindings = used.size ? { uniforms: printed.uniforms } : {}
  const seedBinding = seed && { id: id + '.seed', input: seed.input, maximum: 1e6 - largest }
  return { base, samples, width, height, extentM, pixel, printed, policy, bindings, seedBinding }
}

/** Supply one validated seed per frame. The binding, unlike the host module, is plain data. */
export function materialSeedHost(
  binding: NonNullable<ReturnType<typeof bakeBasis>['seedBinding']>,
  readSeed: () => number,
) {
  const { id, input, maximum } = binding
  return { id, inputs: { [input]: () => whole(readSeed(), input, 0, maximum) } }
}

export function bakeProgram(
  basis: ReturnType<typeof bakeBasis>,
  group: number[],
  compact = false,
  x = 0,
  y = 0,
  storage = false,
) {
  const {
    width,
    height,
    extentM,
    samples,
    pixel,
    printed: { uses, body },
  } = basis
  const offset = x || y ? `+ vec2f(${x}.0,${y}.0)` : ''
  const result = group.map((n) => (samples === 4 ? 'sum' + n : pack[n]))
  const finish = compact
    ? `
  let a = ${result[0]};
  let b = ${result[1]};
  let c = ${result[2]};
  let variance = max(0.0, c.z - dot(c.xy,c.xy));
  let rough = sqrt(sqrt(clamp(b.x + variance, 0.0, 1.0)));
  let gradient_size = inverseSqrt(1.0 + dot(c.xy, c.xy));
  let tangent_normal = vec3f(-c.x, -c.y, 1.0) * gradient_size;
  let coat = vec4f(display_encode(a.rgb / max(a.a, 1e-8)), a.a);
  return Out(vec4u(bake_encode(coat),
    bake_encode(vec4f(tangent_normal * 0.5 + vec3f(0.5), 1.0)),
    bake_encode(vec4f(b.z, rough, b.y, 1.0)), bitcast<u32>(c.w)));`
    : `return Out(${result.join(', ')});`
  return {
    uses: [
      ...new Set([
        'field.values',
        'field.matter',
        'field.points',
        ...uses,
        ...(compact ? ['display.srgb'] : []),
      ]),
    ],
    code: `${storage ? 'struct Out { ' + group.map((n) => 'p' + n + ': vec4f,').join(' ') + ' }' : ''}
${
  compact
    ? `
 // Keep quantization identical on both backends. Repeated pack4x8unorm calls
 // in a single vector yielded an empty second word on the Metal test device.
 fn bake_encode(value: vec4f) -> u32 {
   let q = vec4u(clamp(value, vec4f(0.0), vec4f(1.0)) * 255.0 + vec4f(0.5));
   return q.x | (q.y << 8u) | (q.z << 16u) | (q.w << 24u);
 }`
    : ''
}
 fn bake_point(p: vec3f, width: f32) -> Point {
  return Point(vec3i(0),p,vec3f(1024.0),mat3x3f(1.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,1.0),width,0u);
 }
 fn bake_uv(uv: vec2f, width: f32) -> Point {
  let scale = ${vector([1 / extentM[0], -1 / extentM[1]], 'extentM')};
  let turn = mat3x3f(scale.x,0.0,0.0,0.0,scale.y,0.0,0.0,0.0,0.0);
  return Point(vec3i(0),vec3f(uv,0.0),vec3f(1024.0),turn,width*max(scale.x,-scale.y),0u);
 }
 fn bake_evaluate(input: SurfaceInput) -> Matter {
 ${body}
 }
 fn kernel(id: vec3u) -> Out {
  ${
    samples === 4
      ? group.map((n) => 'var sum' + n + ' = vec4f(0.0);').join('\n  ') +
        `
  for (var tap = 0u; tap < 4u; tap++) {
  let offset_xy = (vec2f(f32(tap % 2u), f32(tap / 2u)) + 0.5) * 0.5;`
      : 'let offset_xy = vec2f(0.5);'
  }
  let uv = (vec2f(id.xy) ${offset} + offset_xy) / vec2f(${width}.0,${height}.0);
  let pos = (uv - 0.5) * ${vector([extentM[0], -extentM[1]], 'extentM')};
  let input = SurfaceInput(vec3f(pos,0.0),vec3f(0.0,0.0,1.0),vec4f(1.0,0.0,0.0,1.0),uv,vec4f(1.0),0u,0u,true,vec2f(0.0),vec2f(0.0),${pixel});
  let m = bake_evaluate(input);
  let g = m.slope.vector.xy;
  let r2 = m.roughness * m.roughness;
  ${samples === 4 ? group.map((n) => 'sum' + n + ' += ' + pack[n] + ' * 0.25;').join('\n  ') + '\n  }' : ''}
  ${finish}
 }`,
  }
}

/** A display-only projection of the same linear samples as materialBake. One 16-byte
 * record per pixel stores three packed RGBA8 words and a bit-exact float height in metres.
 * The tile origin is expressed on the full grid, so moving a crop never changes the footprint. */
export function materialPreviewBake(
  id: string,
  root: Surface,
  request: Pick<MaterialBakeRequest, 'width' | 'height' | 'extentM' | 'samples' | 'inputs' | 'seed'> & {
    region?: Readonly<{ x: number; y: number; width: number; height: number }>
  },
) {
  const basis = bakeBasis(id, root, { ...request, mode: 'bake' })
  const { x, y, width, height } = request.region ?? {
    x: 0,
    y: 0,
    width: request.width,
    height: request.height,
  }
  whole(x, 'x', 0, basis.width - 1)
  whole(y, 'y', 0, basis.height - 1)
  whole(width, 'width', 1, basis.width - x)
  whole(height, 'height', 1, basis.height - y)
  const prefix = id + '.preview',
    plane = prefix + '.packed'
  return {
    ...(basis.seedBinding && { seedBinding: basis.seedBinding }),
    plane,
    bytes: width * height * 16,
    feature: feature(
      prefix,
      {
        category: 'material',
        description: 'Filtered display maps and linear elevation on one physical tile.',
      },
      displayModule,
      texture(plane, {
        format: 'rgba32uint',
        size: extent.fixed(width, height),
        lifetime: lifetime.persistent(),
      }),
      cycle(prefix, { update: basis.policy }),
      pass.image(prefix + '.pack', {
        ...basis.bindings,
        cycle: prefix,
        effect: true,
        writes: [write(plane, { as: 'packed' })],
        program: bakeProgram(basis, [0, 1, 2], true, x, y),
      }),
    ),
  }
}

/** Bake once or when declared inputs change, then restore Matter before live effects. */
export function materialBake(id: string, root: Surface, request: MaterialBakeRequest) {
  const basis = bakeBasis(id, root, request)
  const { width, height, base } = basis
  const key = 'bake_' + hashText(id).slice(0, 8)
  const prefix = id + '.bake'
  const planes = ['color', 'properties', 'geometry', 'emission'].map((name) => prefix + '.' + name)
  const full = request.precision === 'full'
  const groups = materialPassGroups(
    4,
    (request.bytesPerSample ?? (request.compute && full ? 64 : 32)) / (full ? 2 : 1),
    request.maxAttachments,
  )
  const passes = groups.map((group, i) => {
    const name = prefix + '.pass' + i
    const options = {
      ...basis.bindings,
      cycle: prefix,
      ...(request.retain && { effect: true as const }),
      writes: group.map((n) => write(planes[n], { as: 'plane' + n })),
    }
    const program = bakeProgram(basis, group, false, 0, 0, request.compute)
    if (!request.compute) return pass.image(name, { ...options, program })
    return pass.compute(name, {
      ...options,
      workgroups: [Math.ceil(width / 8), Math.ceil(height / 8), 1],
      program: {
        ...program,
        code:
          program.code +
          `
 @compute @workgroup_size(8,8)
 fn main(@builtin(global_invocation_id) id: vec3u) {
   if (id.x >= ${width}u || id.y >= ${height}u) { return; }
   let value = kernel(id);
   ${group.map((n) => `textureStore(plane${n}, id.xy, value.p${n});`).join('\n   ')}
 }`,
      },
    })
  })
  const restore = module(prefix + '.restore', {
    description: 'Reconstruct intrinsic roughness, height and slope variance in the mesh tangent frame.',
    uses: ['field.matter'],
    reads: planes.map((p, i) => read(p, { as: key + '_' + i })),
    samplers: { [key + '_filter']: sampler() },
    code: `fn ${key}(input: SurfaceInput) -> Matter {
  ${planes.map((_, i) => `let p${i} = textureSampleLevel(${key}_${i}, ${key}_filter, input.uv, 0.0);`).join('\n  ')}
  let t = input.tangent.xyz;
  let b = cross(input.normal,t) * input.tangent.w;
  let g = t*p2.x + b*p2.y;
  let l = max(0.0,p2.z - dot(p2.xy,p2.xy));
  let relief = select(0.5,p2.w / max(1e-8,p3.w),p3.w>0.0);
  var m = matter_of(p0.rgb / max(1e-8,p0.a),sqrt(sqrt(max(p1.x,0.0))),p1.y,field_constant(relief),p3.w,Slope(g,l));
  m.alpha = p0.a;
  m.occlusion = p1.z;
  m.wetness = p1.w;
  m.emissive = p3.rgb;
  return m;
 }`,
  })
  let baked = node('surface', key + '(input)', [], { uses: [restore.id] })
  for (const role of ['cuts', 'emits'] as const)
    if (steps(base).some((n) => n.role === role)) baked = node('surface', '$0', [baked], { role })
  return {
    ...(basis.seedBinding && { seedBinding: basis.seedBinding }),
    planes,
    groups,
    surface: substitute(root, base, baked),
    feature: feature(
      prefix,
      { category: 'material', description: 'A fixed XY material with a live tangent-space reader.' },
      ...planes.map((p) =>
        texture(p, {
          format: full ? 'rgba32float' : 'rgba16float',
          size: extent.fixed(width, height),
          lifetime: lifetime.persistent(),
        }),
      ),
      cycle(prefix, { update: basis.policy }),
      ...passes,
      restore,
    ),
  }
}
