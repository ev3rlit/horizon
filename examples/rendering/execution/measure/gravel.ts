// Read a single scalar from the real day material, without changing the library or its cache.
// Only the ground draw is instrumented. Unmodified lighting and RGB need a separate control run.
import type { Device } from '@everlight/rendering/device'
import type { Day } from './day'

const lanes = (name: string, axes = 'xyz') => [...axes].map((axis) => name + '.' + axis)
export const fields = [
  ...lanes('place'),
  ...lanes('cell'),
  ...lanes('size'),
  'width',
  'seed',
  ...[0, 1, 2].flatMap((i) => lanes('turn[' + i + ']')),
  'shown',
  ...lanes('id'),
  ...lanes('second'),
  ...lanes('nearest', 'xyzw'),
  ...lanes('next', 'xyzw'),
  'edge',
  ...lanes('gradient'),
]
export const taps = [
  ...[300, 310].flatMap((seed) => fields.map((f) => seed + '.' + f)),
  'moss',
  'wetness',
  ...lanes('albedo'),
]
const integer = (f: string) => /^(id|second|cell)\./.test(f) || f === 'seed'
function once(text: string, match: string, replacement: string) {
  if (text.split(match).length !== 2) throw Error('Day material changed at ' + match)
  return text.replace(match, replacement)
}

// Store four 8-bit integers as exact multiples of 1/256 in rgba16float. Negative
// metallic distinguishes our diagnostic from any ordinary surface or clear value.
export function instrument(text: string, language: Device['language'], tap: string) {
  if (!taps.includes(tap)) throw Error('Unknown gravel tap ' + tap)
  const wg = language === 'wgsl'
  const small = tap.startsWith('310.')
  const field = tap.replace(/^\d+\./, '')
  const [point, cells, edge] = small ? ['v59', 'v60', 'v74'] : ['v7', 'v8', 'v29']
  const site = small ? 'v59, 0.0208, 0.85, 310u' : 'v7, 0.065, 0.85, 300u'
  if (!text.includes(site)) throw Error('Unexpected gravel input')
  const globals = wg
    ? 'var<private> gravelBits: u32; var<private> gravelValid: bool; var<private> gravelSecond: vec3i;'
    : 'uint gravelBits = 0u; bool gravelValid = false; ivec3 gravelSecond = ivec3(0);'
  text = once(text, 'struct Point {', globals + '\nstruct Point {')
  if (field.startsWith('second.')) {
    const update = wg ? 'let closer = d < nearest.w;' : 'bool closer = d < nearest.w;'
    text = once(
      text,
      update,
      update + ' if (closer) { gravelSecond = id; } else if (d < next.w) { gravelSecond = cell + c; }',
    )
    const init = wg ? 'var next = nearest;' : 'vec4 next = nearest;'
    text = once(text, init, init + (wg ? ' gravelSecond = vec3i(0);' : ' gravelSecond = ivec3(0);'))
  }
  const external = !/^\d+\./.test(tap)
  const expr = external
    ? field === 'moss'
      ? 'v139.value'
      : field === 'wetness'
        ? 'v262.wetness'
        : 'v262.color.' + field.slice(-1)
    : field === 'edge'
      ? edge + '.value'
      : field.startsWith('gradient.')
        ? edge + '.' + field
        : field.startsWith('second.')
          ? 'gravelSecond.' + field.slice(-1)
          : (/^(id|nearest|next|shown)\b/.test(field) ? cells : point) + '.' + field
  const assign =
    'gravelBits = ' +
    (wg ? 'bitcast<u32>' : integer(field) ? 'uint' : 'floatBitsToUint') +
    '(' +
    expr +
    '); gravelValid = true;'
  const mark = external
    ? wg
      ? 'return matter_finish(input, v262);'
      : 'return matter_finish(input_, v262);'
    : wg
      ? small
        ? 'let v74 = made_56;'
        : 'let v29 = made_19;'
      : 'Field ' + edge + ' = cells_edge(' + cells + ');'
  text = once(text, mark, external ? assign + ' ' + mark : mark + ' ' + assign)
  const parts = [0, 8, 16, 24].map((n) => (wg ? 'f32' : 'float') + '((gravelBits >> ' + n + 'u) & 255u)')
  parts[3] = '-1.0 - ' + parts[3]
  const output = (wg ? 'vec4f' : 'vec4') + '(' + parts.join(', ') + ') / 256.0'
  return once(
    text,
    'surface_pack_normal(surface)',
    wg
      ? 'select(surface_pack_normal(surface), ' + output + ', gravelValid)'
      : '(gravelValid ? ' + output + ' : surface_pack_normal(surface))',
  )
}

export function traceGround(device: Device, tap: string) {
  const build = device.createPipeline
  let original = '',
    modified = ''
  device.createPipeline = (desc) => {
    const p = desc.program
    if (p.label !== 'geometry.draw/ground') return build.call(device, desc)
    const { wgsl, glsl } = p
    const body = device.language === 'wgsl' ? wgsl?.source : glsl?.fragment
    if (!body) throw Error('Missing ground shader')
    original = body.code
    modified = tap === 'control' ? original : instrument(original, device.language, tap)
    const source = { ...body, code: modified }
    const program = {
      ...p,
      key: p.key + '/diagnostic/' + tap,
      ...(device.language === 'wgsl'
        ? { wgsl: { ...wgsl!, source } }
        : { glsl: { ...glsl!, fragment: source } }),
    }
    return build.call(device, { ...desc, program })
  }
  return () => {
    device.createPipeline = build
    if (!original) throw Error('No ground pipeline')
    return { original, modified }
  }
}

export function decode(values: number[], field: string) {
  if (values[3] >= 0) return null
  const bytes = values.map((x, i) => (i === 3 ? -1 - 256 * x : 256 * x))
  if (bytes.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) throw Error('Diagnostic bits lost')
  const view = new DataView(Uint8Array.from(bytes).buffer)
  const f = field.replace(/^\d+\./, '')
  const value =
    f === 'seed'
      ? view.getUint32(0, true)
      : integer(f)
        ? view.getInt32(0, true)
        : view.getFloat32(0, true)
  if (!Number.isFinite(value)) throw Error('Invalid diagnostic scalar')
  return value
}

export function coordinates(width: number, height: number) {
  return [
    [113, 148],
    [263, 140],
  ].flatMap(([x, y]) =>
    Array.from({ length: 9 }, (_, i) => [
      Math.floor(((x + 0.5) * width) / 320) + (i % 3) - 1,
      Math.floor(((y + 0.5) * height) / 180) + Math.floor(i / 3) - 1,
    ]),
  )
}

export async function readGround(day: Day, tap: string) {
  const { data } = await day.next(false)
  const layers = tap === 'control' ? ['scene.color', 'display.color'] : ['gbuffer.normal']
  const samples = coordinates(...data.outputSize).map(([x, y]) => ({
    x,
    y,
    values: [] as (number | null)[],
  }))
  for (const id of layers) {
    const { width, height, channels, bytes } = await day.layer(id)
    if (width !== data.outputSize[0] || height !== data.outputSize[1] || channels < 3)
      throw Error('Invalid gravel layer ' + id)
    const buffer = new Float32Array(Uint8Array.fromBase64(bytes).buffer)
    for (const s of samples) {
      const start = (s.y * width + s.x) * channels
      const row = Array.from(buffer.subarray(start, start + channels))
      if (tap === 'control') s.values.push(...row.slice(0, 3))
      else s.values.push(decode(row, tap))
    }
  }
  const { seq, through, tick, revision, position, direction, renderSize, outputSize } = data
  return { seq, through, tick, revision, position, direction, renderSize, outputSize, samples }
}
