import { id } from '../identifier.js'
import { boxMesh } from '../geometry/tessellation/meshes.js'
import {
  extrudeMesh,
  latheMesh,
  sheetMesh,
  tubeMesh,
  type Point2,
} from '../geometry/tessellation/shapes.js'
import type { Vec3 } from '../geometry/tessellation/types.js'
import { materialize } from '../operation/geometry-artifact.js'
import type { SourcePath } from '../result.js'
import { linkFormula, type LinkedFormula } from './project-formula.js'
import type { ProjectOutput } from './project-output.js'
import type { ProjectSource } from './project-source.js'
import { checked, fail } from './source.js'

type Dict = Record<string, unknown>
type Runtime = {
  values: Record<string, number>
  out: ProjectOutput
  reserve: (cost: { rows: number }) => void
}
type Scope = {
  file: string
  args?: Record<string, LinkedFormula>
  locals: Record<string, LinkedFormula | 'u' | 'v'>
  definitions: Dict
  stack: string[]
  preview: boolean
}
type Output = (runtime: Runtime, slots: Dict, prefix: SourcePath) => void
type Reader<T> = (runtime: Runtime, slots: Dict) => T
const has = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v)
function object(raw: unknown, path: SourcePath, required: string[], optional: string[] = []) {
  if (
    !has(raw) ||
    required.some((k) => !Object.hasOwn(raw, k)) ||
    Object.keys(raw).some((k) => !required.includes(k) && !optional.includes(k))
  )
    fail('project.type', path)
  return raw
}
const validName = /^(?!(?:input|tick|seed|result|constructor|prototype)$)[A-Za-z][A-Za-z0-9_]{0,63}$/
const vector = (v: unknown, n: number, path: SourcePath) => {
  if (!Array.isArray(v) || v.length !== n || !v.every(Number.isFinite)) fail('project.type', path)
  return v
}
const zero: Vec3 = [0, 0, 0]

/** Lower the ordered prototype language into typed Operation reads and existing CPU mesh kernels.
 * Lexical row and argument slots are separate from editable root inputs. */
export function linkEmit(source: ProjectSource, prototype: unknown, path: SourcePath) {
  const inputs = new Set<string>()
  const { limits } = source
  const axis = (n: number, min: number, p: SourcePath) => {
    if (!Number.isSafeInteger(n) || n < min || n > limits.axis)
      fail('project.limit', p, { budget: 'axis', count: String(n), limit: limits.axis })
    return n
  }
  function expression(env: Scope, raw: unknown, p: SourcePath) {
    const f = linkFormula(source, raw, p, env.definitions, env)
    for (const input of f.inputs) inputs.add(input)
    return f
  }
  function reader(
    env: Scope,
    raw: unknown,
    p: SourcePath,
    type: 'number' | 'boolean' | 'angle' | 'length',
  ): Reader<number | boolean> {
    const f = expression(env, raw, p)
    const divisor = f.type === 'length.mm' ? 1000 : f.type === 'length.m' ? 1 : undefined
    if (type === 'length' ? divisor === undefined : f.type !== (type === 'angle' ? 'angle.rad' : type))
      fail('project.unit', p, { expected: type })
    return ({ values }, slots) => {
      const n = f.read(values, slots)
      if (type === 'boolean') {
        if (typeof n !== 'boolean') fail('project.type', p)
        return n
      }
      if (!Number.isFinite(n)) fail('project.type', p)
      return n / (divisor ?? 1)
    }
  }
  function tuple(env: Scope, raw: unknown, p: SourcePath, n: number, angle = false): Reader<number[]> {
    if (Array.isArray(raw)) {
      if (raw.length !== n) fail('project.type', p)
      const items = raw.map((v, i) =>
        reader(env, v, [...p, i], angle ? (typeof v === 'number' ? 'number' : 'angle') : 'length'),
      )
      return (r, s) => items.map((f) => Number(f(r, s)))
    }
    const f = expression(env, raw, p)
    const explicit = (type: string) => f.accepts({ vector: [n, type] })
    const divisor = angle
      ? explicit('angle.rad')
        ? 1
        : 0
      : explicit('length.mm')
        ? 1000
        : explicit('length.m')
          ? 1
          : 0
    if (!divisor) fail('project.unit', p)
    return ({ values }, s) => vector(f.read(values, s), n, p).map((k) => k / divisor)
  }
  function profile(env: Scope, raw: unknown, p: SourcePath, n: number): Reader<number[][]> {
    if (Array.isArray(raw)) {
      axis(raw.length, 2, p)
      const points = raw.map((pt, i) => tuple(env, pt, [...p, i], n))
      return (r, s) => points.map((f) => f(r, s))
    }
    const f = expression(env, raw, p)
    const explicit = (type: string) => f.accepts({ list: { vector: [n, type] }, max: limits.axis })
    const divisor = explicit('length.mm') ? 1000 : explicit('length.m') ? 1 : 0
    if (!divisor) fail('project.unit', p)
    return ({ values }, s) => {
      const seq = f.read(values, s)
      if (!Array.isArray(seq)) fail('project.type', p)
      axis(seq.length, 2, p)
      return seq.map((pt) => vector(pt, n, p).map((k) => k / divisor))
    }
  }
  function shape(env: Scope, node: Dict, path: SourcePath): Output {
    const role = node.role
    if (typeof role === 'string') {
      if (!Object.hasOwn(source.root.finishes ?? {}, role))
        fail('project.reference', [...path, 'role'], { name: role })
    } else {
      const arg = object(role, [...path, 'role'], ['input']).input
      if (typeof arg !== 'string' || env.args?.[arg]?.type !== 'string')
        fail('project.type', [...path, 'role'])
    }
    const at = node.at === undefined ? undefined : tuple(env, node.at, [...path, 'at'], 3)
    const turn = node.turn === undefined ? undefined : tuple(env, node.turn, [...path, 'turn'], 3, true)
    const make = node.make
    if (!has(make) || Object.keys(make).length !== 1) fail('project.type', [...path, 'make'])
    const [kind] = Object.keys(make),
      raw = make[kind]
    const p = [...path, 'make', kind]
    type Build = (r: Runtime, s: Dict, role: string, at: Vec3, turn?: Vec3) => void
    let build: Build
    switch (kind) {
      case 'box': {
        const a = object(raw, p, ['size'])
        const size = tuple(env, a.size, [...p, 'size'], 3)
        build = (r, s, role, at, turn) => {
          const extent = size(r, s) as unknown as Vec3
          if (!extent.every((n) => n > 0)) fail('project.type', [...p, 'size'])
          r.out.metric(role, at, turn, { vertices: 24, triangles: 12 }, () => boxMesh('box', extent))
        }
        break
      }
      case 'extrude': {
        const a = object(raw, p, ['profile', 'depth', 'bevel', 'crease'])
        const outline = profile(env, a.profile, [...p, 'profile'], 2)
        const depth = reader(env, a.depth, [...p, 'depth'], 'length')
        const bevel = reader(env, a.bevel, [...p, 'bevel'], 'length')
        const crease = reader(env, a.crease, [...p, 'crease'], 'angle')
        build = (r, s, role, at, turn) => {
          const points = outline(r, s) as unknown as Point2[]
          const edge = Number(bevel(r, s)),
            n = axis(points.length, 3, p)
          r.out.metric(
            role,
            at,
            turn,
            { vertices: (edge ? 14 : 6) * n, triangles: (edge ? 8 : 4) * n - 4 },
            () =>
              extrudeMesh('panel', {
                points,
                length: Number(depth(r, s)),
                bevel: edge,
                crease: Number(crease(r, s)),
              }),
          )
        }
        break
      }
      case 'revolve': {
        const a = object(raw, p, ['profile', 'segments', 'closed', 'crease'])
        const outline = profile(env, a.profile, [...p, 'profile'], 2)
        const count = reader(env, a.segments, [...p, 'segments'], 'number')
        const closed = reader(env, a.closed, [...p, 'closed'], 'boolean')
        const crease = reader(env, a.crease, [...p, 'crease'], 'angle')
        build = (r, s, role, at, turn) => {
          const points = outline(r, s) as unknown as Point2[]
          const segments = axis(Number(count(r, s)), 3, p),
            ring = Boolean(closed(r, s)),
            edges = points.length - (ring ? 0 : 1)
          r.out.metric(
            role,
            at,
            turn,
            { vertices: 2 * (segments + 1) * edges, triangles: 2 * segments * edges },
            () => latheMesh('turn', { points, segments, closed: ring, crease: Number(crease(r, s)) }),
          )
        }
        break
      }
      case 'tube': {
        const a = object(raw, p, ['path', 'radius', 'segments'])
        const line = profile(env, a.path, [...p, 'path'], 3)
        const radius = reader(env, a.radius, [...p, 'radius'], 'length')
        const count = reader(env, a.segments, [...p, 'segments'], 'number')
        build = (r, s, role, at, turn) => {
          const points = line(r, s) as unknown as Vec3[]
          const segments = axis(Number(count(r, s)), 3, p)
          r.out.metric(
            role,
            at,
            turn,
            {
              vertices: points.length * (segments + 1) + 2 * segments,
              triangles: 2 * points.length * segments - 4,
            },
            () => tubeMesh('tube', { points, segments, radius: Number(radius(r, s)) }),
          )
        }
        break
      }
      case 'sheet': {
        const a = object(raw, p, ['point', 'columns', 'rows', 'flipU'])
        const cols = reader(env, a.columns, [...p, 'columns'], 'number')
        const lines = reader(env, a.rows, [...p, 'rows'], 'number')
        const flip = reader(env, a.flipU, [...p, 'flipU'], 'boolean')
        if (
          ['u', 'v'].some(
            (name) => Object.hasOwn(env.locals, name) || Object.hasOwn(env.args ?? {}, name),
          )
        )
          fail('project.reference', p)
        const point = tuple(
          { ...env, locals: { ...env.locals, u: 'u', v: 'v' } },
          a.point,
          [...p, 'point'],
          3,
        )
        build = (r, s, role, at, turn) => {
          const columns = axis(Number(cols(r, s)), 1, p),
            rows = axis(Number(lines(r, s)), 1, p),
            reverse = flip(r, s)
          const slots = { ...s, u: 0, v: 0 }
          r.out.metric(
            role,
            at,
            turn,
            {
              vertices: (columns + 1) * (rows + 1),
              triangles: 2 * columns * rows,
              samples: (columns + 3) * (rows + 3),
            },
            () =>
              sheetMesh('sheet', {
                columns,
                rows,
                at(u, v) {
                  slots.u = reverse ? 1 - u : u
                  slots.v = v
                  return point(r, slots) as unknown as Vec3
                },
              }),
          )
        }
        break
      }
      case 'geometry': {
        const f = expression(env, raw, p)
        if (f.type !== 'geometry') fail('project.type', p)
        build = (r, s, role, at, turn) => {
          const shape = f.read(r.values, s)
          r.out.metric(
            role,
            at,
            turn,
            { vertices: shape.corners.length, triangles: shape.corners.length / 3 },
            () => checked(materialize(shape)).meshes[0],
          )
        }
        break
      }
      default:
        fail('project.external', p)
    }
    return (r, s, prefix) => {
      const binding = typeof role === 'string' ? role : s[(role as { input: string }).input]
      if (typeof binding !== 'string' || !Object.hasOwn(source.root.finishes ?? {}, binding))
        fail('project.reference', [...path, 'role'])
      r.out.key = prefix
      r.out.origin = { file: env.file, path: p }
      build(
        r,
        s,
        binding,
        at ? (at(r, s) as unknown as Vec3) : zero,
        turn?.(r, s) as unknown as Vec3 | undefined,
      )
    }
  }

  function list(env: Scope, raw: unknown, p: SourcePath): Output {
    if (!Array.isArray(raw) || !raw.length) fail('project.type', p)
    const ids = new Set<string>()
    const items = raw.map((node, i): Output => {
      const at = [...p, i]
      if (!has(node) || !id.safeParse(node.id).success) fail('project.type', [...at, 'id'])
      const name = node.id as string
      if (ids.has(name)) fail('duplicateKey', [...at, 'id'])
      ids.add(name)
      let run: Output
      if ('each' in node) {
        const block = object(node, at, ['id', 'as', 'each', 'key', 'emit'])
        const alias = block.as
        if (
          typeof alias !== 'string' ||
          !validName.test(alias) ||
          Object.hasOwn(env.locals, alias) ||
          Object.hasOwn(env.args ?? {}, alias) ||
          Object.hasOwn(env.definitions, alias)
        )
          fail('project.reference', [...at, 'as'])
        const seq = expression(env, block.each, [...at, 'each'])
        if (!has(seq.type) || !('list' in seq.type) || !Array.isArray(block.key) || !block.key.length)
          fail('project.type', [...at, 'each'])
        const nested = { ...env, locals: { ...env.locals, [alias]: seq } }
        const keys = block.key.map((k, j) => {
          const f = expression(nested, k, [...at, 'key', j])
          if (f.type !== 'number' && f.type !== 'string') fail('project.type', [...at, 'key', j])
          return f
        })
        const child = list(nested, block.emit, [...at, 'emit'])
        run = (r, s, prefix) => {
          const rows = seq.read(r.values, s) as unknown[]
          r.reserve({ rows: rows.length })
          const seen = new Set<string>()
          for (const row of rows) {
            const next = { ...s, [alias]: row }
            const path = keys.map((k) => k.read(r.values, next))
            if (!path.every((k) => Number.isSafeInteger(k) || (typeof k === 'string' && k.length)))
              fail('project.type', [...at, 'key'])
            const token = JSON.stringify(path)
            if (seen.has(token)) fail('duplicateKey', [...at, 'key'], { key: token })
            seen.add(token)
            child(r, next, [...prefix, token])
          }
        }
      } else if ('include' in node) {
        object(node, at, ['id', 'include'])
        if (!has(node.include) || !('call' in node.include)) fail('project.type', [...at, 'include'])
        run = link(env, node.include, [...at, 'include'])
      } else {
        object(node, at, ['id', 'role', 'make'], ['at', 'turn'])
        run = shape(env, node, at)
      }
      return (r, s, prefix) => run(r, s, [...prefix, name])
    })
    return (r, s, prefix) => {
      for (const item of items) item(r, s, prefix)
    }
  }
  let expanded = 0
  function link(env: Scope, raw: unknown, p: SourcePath): Output {
    if (++expanded > limits.totalNodes)
      fail('project.limit', p, { budget: 'totalNodes', limit: limits.totalNodes })
    if (!has(raw)) fail('project.type', p)
    if ('emit' in raw) return list(env, object(raw, p, ['emit']).emit, [...p, 'emit'])
    if ('quality' in raw) {
      const quality = object(
        object(raw, p, ['quality']).quality,
        [...p, 'quality'],
        ['detail', 'preview'],
      )
      const mode = env.preview ? 'preview' : 'detail'
      return link(env, quality[mode], [...p, 'quality', mode])
    }
    if (raw.op === 'logic.choose') {
      const args = object(raw, p, ['op', 'args']).args
      if (!Array.isArray(args) || args.length !== 3) fail('project.type', p)
      const condition = reader(env, args[0], [...p, 'args', 0], 'boolean')
      const yes = link(env, args[1], [...p, 'args', 1]),
        no = link(env, args[2], [...p, 'args', 2])
      return (r, s, prefix) => (condition(r, s) ? yes : no)(r, s, prefix)
    }
    const ref = object(raw, p, ['call', 'with'])
    if (typeof ref.call !== 'string') fail('project.type', p)
    const names = ref.call.split('.')
    if (names.length > 2 || !names.every((x) => validName.test(x)))
      fail('project.reference', [...p, 'call'])
    const file = names.length === 2 ? source.resolve(env.file, names[0]) : env.file
    const target = names.at(-1)!
    const funcs = source.modules[file]?.functions
    if (!funcs || !Object.hasOwn(funcs, target))
      fail('project.reference', [...p, 'call'], { name: ref.call })
    const fn = funcs[target]
    if (fn.returns !== 'prototype') fail('project.type', [...p, 'call'], { expected: 'prototype' })
    const address = JSON.stringify([file, target])
    if (env.stack.includes(address)) fail('project.cycle', p, { cycle: [...env.stack, address] })
    if (env.stack.length >= limits.callDepth)
      fail('project.limit', p, { budget: 'callDepth', limit: limits.callDepth })
    const expected = Object.keys(fn.inputs)
    const supplied = object(ref.with, [...p, 'with'], expected)
    const fields = expected.map((name) => {
      if (Object.hasOwn(fn.let ?? {}, name)) fail('project.reference', [...p, 'with', name])
      const f = expression(env, supplied[name], [...p, 'with', name])
      if (!f.accepts(fn.inputs[name])) fail('project.type', [...p, 'with', name])
      return [name, f] as const
    })
    const body = link(
      {
        file,
        preview: env.preview,
        args: Object.fromEntries(fields),
        locals: {},
        definitions: fn.let ?? {},
        stack: [...env.stack, address],
      },
      fn.result,
      ['functions', target, 'result'],
    )
    return (r, s, prefix) => {
      const args = Object.fromEntries(fields.map(([k, f]) => [k, f.read(r.values, s)]))
      body(r, args, [...prefix, address])
    }
  }
  const compile = (preview: boolean) =>
    link(
      { file: source.entry, definitions: source.root.let ?? {}, locals: {}, preview, stack: [] },
      prototype,
      path,
    )
  const detail = compile(false),
    preview = compile(true)
  return {
    inputs: [...inputs],
    run(values: Runtime['values'], out: ProjectOutput, reserve: Runtime['reserve']) {
      const key = out.key,
        origin = out.origin
      try {
        ;(out.preview ? preview : detail)({ values, out, reserve }, {}, key)
      } finally {
        out.key = key
        out.origin = origin
      }
    },
  }
}
