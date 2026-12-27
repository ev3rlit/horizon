import { ok, fail, type Result } from 'everlight-engine/cinematic/data'
import { snapshot } from 'everlight-engine/cinematic/data'

type Pose = { translation: readonly number[]; rotation: readonly number[] }
export type ExchangeCamera = Pose & { name: string; near: number; far: number } & (
    | { kind: 'perspective'; yfov: number; aspect: number }
    | { kind: 'orthographic'; width: number; height: number }
  )
export type Cue = { id: string; startUs: number; endUs: number; text: string }
type Obj = Record<string, unknown>
type Path = (string | number)[]
const loss = (path: Path, reason: string) => fail('loss', path, { reason })
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const vector = (value: unknown, n: number): value is number[] =>
  Array.isArray(value) && value.length === n && value.every(finite)
const unexpected = (obj: Obj, keys: string[]) => Object.keys(obj).find((k) => !keys.includes(k))
function validate(c: ExchangeCamera, i: number): Result<ExchangeCamera> {
  if (
    !vector(c.translation, 3) ||
    !vector(c.rotation, 4) ||
    Math.abs(Math.hypot(...c.rotation) - 1) > 1e-6
  )
    return loss(['nodes', i], 'rigid transform')
  if (!finite(c.near) || !finite(c.far) || c.near < 0 || c.far <= c.near)
    return loss(['cameras', i], 'clip planes')
  if (c.kind === 'perspective') {
    if (
      !finite(c.yfov) ||
      c.yfov <= 0 ||
      c.yfov >= Math.PI ||
      !finite(c.aspect) ||
      c.aspect <= 0 ||
      c.near === 0
    )
      return loss(['cameras', i, 'perspective'], 'lens')
  } else if (
    c.kind !== 'orthographic' ||
    !finite(c.width) ||
    !finite(c.height) ||
    c.width <= 0 ||
    c.height <= 0
  )
    return loss(['cameras', i, 'orthographic'], 'extent')
  return ok(c)
}
/** Import a static, flat camera-only glTF scene. Never infer a missing far plane or aspect. */
export function readGltf(input: unknown): Result<ExchangeCamera[]> {
  try {
    const doc = snapshot(input) as {
      asset: { version: string }
      nodes: Obj[]
      cameras: Obj[]
      scenes?: { nodes: number[] }[]
      scene?: number
    }
    if (doc.asset.version !== '2.0') return fail('version', ['asset', 'version'])
    const field = unexpected(doc, ['asset', 'nodes', 'cameras', 'scene', 'scenes'])
    if (field !== undefined) return loss([field], 'outside static cameras')
    if (!doc.nodes.length || doc.cameras.length !== doc.nodes.length)
      return loss(['cameras'], 'one camera per node')
    if (
      doc.scenes &&
      (doc.scenes.length !== 1 ||
        (doc.scene !== undefined && doc.scene !== 0) ||
        doc.scenes[0]!.nodes.length !== doc.nodes.length ||
        doc.scenes[0]!.nodes.some((n, i) => n !== i))
    )
      return loss(['scenes'], 'flat scene')
    const result: ExchangeCamera[] = []
    for (const [i, node] of doc.nodes.entries()) {
      const j = node.camera as number
      if (!Number.isInteger(j) || doc.nodes.findIndex((v) => v.camera === j) !== i || !doc.cameras[j])
        return loss(['nodes', i, 'camera'], 'reference')
      const camera = doc.cameras[j]!
      const badNode = unexpected(node, ['translation', 'rotation', 'camera', 'name'])
      if (badNode !== undefined) return loss(['nodes', i, badNode], 'non-rigid or nested')
      const type = camera.type
      if (type !== 'perspective' && type !== 'orthographic')
        return loss(['cameras', j, 'type'], 'projection')
      const bad = unexpected(camera, ['name', 'type', type])
      if (bad !== undefined) return loss(['cameras', j, bad], 'camera extension')
      const lens = camera[type] as Obj
      const extra = unexpected(lens, [
        'znear',
        'zfar',
        ...(type === 'perspective' ? ['yfov', 'aspectRatio'] : ['xmag', 'ymag']),
      ])
      if (extra !== undefined) return loss(['cameras', j, type, extra], 'lens extension')
      if (node.name && camera.name && node.name !== camera.name)
        return loss(['nodes', i, 'name'], 'conflicting names')
      const pose = {
        name: String(camera.name ?? node.name ?? ''),
        translation: (node.translation ?? [0, 0, 0]) as number[],
        rotation: (node.rotation ?? [0, 0, 0, 1]) as number[],
        near: lens.znear as number,
        far: lens.zfar as number,
      }
      const candidate: ExchangeCamera =
        type === 'perspective'
          ? { ...pose, kind: type, yfov: lens.yfov as number, aspect: lens.aspectRatio as number }
          : {
              ...pose,
              kind: type,
              width: finite(lens.xmag) ? 2 * lens.xmag : NaN,
              height: finite(lens.ymag) ? 2 * lens.ymag : NaN,
            }
      const checked = validate(candidate, i)
      if (!checked.ok) return checked
      result.push(candidate)
    }
    return ok(snapshot(result))
  } catch {
    return fail('schema', ['gltf'])
  }
}
/** Emit explicit aspect ratios, vertical radians and half-range orthographic magnitudes. */
export function writeGltf(cameras: readonly ExchangeCamera[]) {
  try {
    if (!cameras.length) return fail('missing', ['cameras'])
    const nodes = [],
      out = []
    for (const [i, c] of snapshot(cameras).entries()) {
      const key = unexpected(c as Obj, [
        'name',
        'rotation',
        'translation',
        'kind',
        'near',
        'far',
        ...(c.kind === 'perspective' ? ['yfov', 'aspect'] : ['width', 'height']),
      ])
      if (key !== undefined) return loss(['cameras', i, key], 'unknown property')
      const checked = validate(c, i)
      if (!checked.ok) return checked
      nodes.push({ camera: i, rotation: c.rotation, translation: c.translation })
      const common = { znear: c.near, zfar: c.far }
      out.push({
        name: c.name,
        type: c.kind,
        [c.kind]:
          c.kind === 'perspective'
            ? { ...common, yfov: c.yfov, aspectRatio: c.aspect }
            : { ...common, xmag: c.width / 2, ymag: c.height / 2 },
      })
    }
    return ok({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: nodes.map((_, i) => i) }],
      nodes,
      cameras: out,
    })
  } catch {
    return fail('schema', ['gltf'])
  }
}

function timestamp(ms: number) {
  const pad = (n: number, k = 2) => String(n).padStart(k, '0')
  return (
    pad(Math.floor(ms / 3600000)) +
    ':' +
    pad(Math.floor(ms / 60000) % 60) +
    ':' +
    pad(Math.floor(ms / 1000) % 60) +
    '.' +
    pad(ms % 1000, 3)
  )
}
function decode(time: string) {
  const m = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(time)
  return m
    ? ((Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4])) * 1000
    : NaN
}
/** Write UTF-8 plain cues. A sub-millisecond cue that disappears is an explicit loss. */
export function writeVtt(cues: readonly Cue[]): Result<string> {
  let previous = -1,
    result = 'WEBVTT\n\n'
  for (const [i, c] of cues.entries()) {
    const key = unexpected(c as Obj, ['id', 'startUs', 'endUs', 'text'])
    if (key !== undefined) return loss(['cues', i, key], 'style or layout')
    const a = Math.round(c.startUs / 1000),
      b = Math.round(c.endUs / 1000)
    if (
      !Number.isSafeInteger(c.startUs) ||
      !Number.isSafeInteger(c.endUs) ||
      c.startUs < previous ||
      c.startUs < 0 ||
      c.endUs <= c.startUs
    )
      return fail('range', ['cues', i])
    if (a >= b) return loss(['cues', i, 'endUs'], 'collapsed cue')
    if (
      typeof c.id !== 'string' ||
      /[\r\n]|-->|^(NOTE|STYLE|REGION)\b/.test(c.id) ||
      !c.text ||
      /^\n|\n$|\r|\n\n/.test(c.text)
    )
      return loss(['cues', i], 'cue syntax')
    const plain = c.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    result += (c.id ? c.id + '\n' : '') + timestamp(a) + ' --> ' + timestamp(b) + '\n' + plain + '\n\n'
    previous = c.startUs
  }
  return ok(result)
}
/** Decode ordered overlapping plain cues, rejecting styling and timing settings. */
export function readVtt(input: string): Result<Cue[]> {
  const blocks = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trimEnd()
    .split(/\n{2,}/)
  if (blocks.shift() !== 'WEBVTT') return fail('schema', ['header'])
  const cues: Cue[] = []
  for (const [i, block] of blocks.entries()) {
    const lines = block.split('\n'),
      id = lines[0]!.includes('-->') ? '' : lines.shift()!
    const pair = /^(\S+)\s+-->\s+(\S+)$/.exec(lines.shift() ?? '')
    if (!pair || lines.some((line) => /<|-->|&(?!(?:amp|gt|lt);)/.test(line)))
      return loss(['cues', i], 'style or layout')
    const text = lines
      .join('\n')
      .replaceAll('&gt;', '>')
      .replaceAll('&lt;', '<')
      .replaceAll('&amp;', '&')
    cues.push({ id, text, startUs: decode(pair[1]!), endUs: decode(pair[2]!) })
  }
  const checked = writeVtt(cues)
  return checked.ok ? ok(cues) : checked
}
/** Fail closed for every format outside the two supported subsets. */
export const exchange = {
  readGltf,
  writeGltf,
  readVtt,
  writeVtt,
  unsupported: (format: string) => fail('unsupported', ['format'], { format }),
}
