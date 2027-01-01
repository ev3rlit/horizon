import { compileSpatialProfile, observationMath } from '../../engine'
import { cycle, extent, lifetime, pass, read, texture, write } from '../../ir/build'
import { feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { bakeBasis, bakeProgram, type MaterialBakeRequest } from './device-bake'
import type { Surface } from './node'

// Same neutral datum and intrinsic roughness as materialSpatialTile, before display filtering.
const channels = {
  height: 'v.p2.w - 0.5 * v.p3.w',
  roughness: 'sqrt(sqrt(v.p1.x))',
  metallic: 'v.p1.y',
  normalX: 'normalize(vec3f(-v.p2.xy, 1.0)).x',
  normalY: 'normalize(vec3f(-v.p2.xy, 1.0)).y',
  normalZ: 'normalize(vec3f(-v.p2.xy, 1.0)).z',
}

function pairProfile(data: unknown) {
  const parsed = compileSpatialProfile(data)
  if (!parsed.ok) fail('material.profile', ['request'], 'Invalid spatial request')
  const { nodes, features, document, profileKey } = parsed.value
  const [pair, result] = nodes
  if (
    features.length !== 1 ||
    nodes.length !== 2 ||
    pair.use !== 'pair@1' ||
    pair.offset.some((n) => n !== 0) ||
    result.use !== 'correlation@1' ||
    result.from[0] !== pair.id
  )
    fail('material.profile', ['request'], 'Expected one co-located channel correlation')
  const expressions = pair.from.map((name) => {
    const spec = document.profile.inputs[name]
    const height = name === 'height'
    if (
      !Object.hasOwn(channels, name) ||
      !spec ||
      !('unit' in spec) ||
      spec.unit !== (height ? 'm' : 'normalized') ||
      spec.quantity !== (height ? 'height' : 'ratio')
    )
      fail('material.channel', [name], 'Expected a calibrated material channel')
    return channels[name as keyof typeof channels]
  })
  return { names: pair.from, expressions, profileKey, output: features[0] }
}

// Two adjacent texels encode (count, mass, meanX, meanY) and (xx, yy, xy, difference2).
// Combine disjoint regions with the centered parallel formula of observationMath.mergePairs.
// Empty lanes participate in every barrier, including the incomplete edge groups.
function reduce(width: number, height: number, sample?: readonly string[]) {
  return `
var<workgroup> groups_a: array<vec4f,64>;
var<workgroup> groups_b: array<vec4f,64>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32,
        @builtin(workgroup_id) group: vec3u) {
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  if (id.x < ${width}u && id.y < ${height}u) {
    ${
      sample
        ? `let v = kernel(id);
    let w = v.p0.w;
    if (w > 0.0) {
      let x = ${sample[0]};
      let y = ${sample[1]};
      a = vec4f(1.0, w, x, y);
      b.w = w * (x-y) * (x-y);
    }`
        : `let p = vec2u(2u*id.x,id.y);
    a = textureLoad(previous_pairs,p,0);
    b = textureLoad(previous_pairs,p+vec2u(1u,0u),0);`
    }
  }
  groups_a[i] = a;
  groups_b[i] = b;
  workgroupBarrier();
  for (var d = 32u; d > 0u; d = d / 2u) {
    if (i < d) {
      let c = groups_a[i+d];
      if (c.y > 0.0) {
        let mass = a.y + c.y;
        let ratio = c.y / mass;
        let delta = c.zw - a.zw;
        let k = ratio * a.y;
        a = vec4f(a.x+c.x,mass,a.zw+ratio*delta);
        b += groups_b[i+d] + vec4f(k*delta*delta,k*delta.x*delta.y,0.0);
        groups_a[i] = a;
        groups_b[i] = b;
      }
    }
    workgroupBarrier();
  }
  if (i == 0u) {
    let p = vec2u(2u*group.x,group.y);
    textureStore(output_pairs,p,a);
    textureStore(output_pairs,p+vec2u(1u,0u),b);
  }
}`
}

/** Evaluate one full-grid pair correlation as a GPU screening statistic. Pass an analysis.request
 * with channel names as slots. Capture only the returned plane, then call decode on its data.
 * This does not publish a descriptor or replace a permission-checked observation session. */
export function materialPairBake(
  id: string,
  root: Surface,
  request: Pick<MaterialBakeRequest, 'width' | 'height' | 'extentM' | 'samples' | 'seed' | 'inputs'>,
  analysis: unknown,
) {
  const { expressions, names, output, profileKey } = pairProfile(analysis)
  const basis = bakeBasis(id, root, { ...request, mode: 'bake' })
  // Float32 counts are exact through 2^24. Larger grids need separate partial counts.
  const pixels = basis.width * basis.height
  if (pixels > 2 ** 24) fail('material.range', [id], 'Pair reduction exceeds exact f32 count range')
  const program = bakeProgram(basis, [0, 1, 2, 3], false, 0, 0, true)
  const prefix = id + '.pair'
  let w = basis.width,
    h = basis.height,
    plane = '',
    bytes = 0,
    stages = 0
  const parts = []
  do {
    const x = Math.ceil(w / 8),
      y = Math.ceil(h / 8)
    const last = x === 1 && y === 1
    const name = prefix + '.level' + stages++
    bytes += x * y * 32
    parts.push(
      texture(name, {
        format: 'rgba32float',
        size: extent.fixed(x * 2, y),
        lifetime: last ? lifetime.persistent() : lifetime.transient(),
      }),
    )
    parts.push(
      pass.compute(name + '.reduce', {
        cycle: prefix,
        ...(last && { effect: true as const }),
        ...(plane ? { reads: [read(plane, { as: 'previous_pairs' })] } : basis.bindings),
        writes: [write(name, { as: 'output_pairs' })],
        workgroups: [x, y, 1],
        program: plane
          ? { code: reduce(w, h) }
          : { uses: program.uses, code: program.code + reduce(w, h, expressions) },
      }),
    )
    plane = name
    w = x
    h = y
  } while (w > 1 || h > 1)
  function decode(data: Float32Array) {
    const [count, mass, meanX, meanY, xx, yy, xy, difference2] = data
    if (
      data.length !== 8 ||
      !data.every(Number.isFinite) ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > pixels ||
      mass < 0 ||
      mass > count ||
      !count !== !mass ||
      xx < 0 ||
      yy < 0 ||
      difference2 < 0
    )
      fail('material.pairs', [id], 'Invalid GPU reduction')
    const sums = { count, mass, meanX, meanY, xx, yy, xy, difference2 }
    const { correlation, covariance } = observationMath.mergePairs(sums, { ...sums, count: 0, mass: 0 })
    return {
      count,
      mass,
      mean: mass ? [meanX, meanY] : null,
      variance: mass ? [xx / mass, yy / mass] : null,
      covariance,
      correlation,
      state: !mass ? 'empty' : correlation === null ? 'constant' : 'ok',
    }
  }
  return {
    names,
    output,
    profileKey,
    plane,
    bytes,
    stages,
    decode,
    ...(basis.seedBinding && { seedBinding: basis.seedBinding }),
    feature: feature(
      prefix,
      {
        category: 'material',
        description: 'Reduce generated channel pairs before readback.',
        needs: ['compute'],
      },
      cycle(prefix, { update: basis.policy }),
      ...parts,
    ),
  }
}
