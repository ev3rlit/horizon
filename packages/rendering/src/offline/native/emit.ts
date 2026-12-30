import { fail } from '../../ir/fault'
import type { Document } from '../../ir/types'
import type { RenderWorld } from '../../scene/types'
import type { FrameOptions } from '../frame'

// Only finite numeric literals and compiler-assigned register indices enter
// the translation unit. Source names, GPU code and arbitrary expressions never do.
function unsupported(detail: unknown): never {
  return fail(
    'op.unsupported',
    ['output', 'native'],
    'This operation has no binary64 native lowering.',
    { needs: 'native.surface', actual: detail },
  )
}
function literal(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return unsupported('finite number')
  const n = String(value)
  return /[e.]/.test(n) ? n : n + '.0'
}
const vector = (values: readonly unknown[]) =>
  'Vec{' + [0, 1, 2].map((i) => literal(values[i])).join(',') + '}'
const index = (v: unknown) => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) unsupported('index')
  return v
}
const variable = (i: number) => 'v' + index(i)
function argumentsOf(args: readonly number[], at: number) {
  if (!Array.isArray(args) || args.some((n) => index(n) >= at)) unsupported('register order')
  return args.map(variable)
}
function resultOf(value: number, length: number) {
  if (index(value) >= length) unsupported('result register')
  return variable(value)
}
const sorted = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Lower the same field records, typed material graph and instance bindings as the portable plan. */
export function lower(document: Document, world: RenderWorld, options: FrameOptions) {
  const slots = document.features
    .flatMap((f) => f.implementations.flatMap((i) => i.modules ?? []))
    .filter((m) => m.field && m.fills)
    .sort((a, b) => sorted({ id: a.fills! }, { id: b.fills! }))
  const env: string[] = []
  const read = (name: unknown) => {
    if (
      typeof name !== 'string' ||
      !Object.hasOwn(world.environment, name) ||
      typeof world.environment[name] !== 'number'
    )
      return unsupported('input')
    if (!env.includes(name)) env.push(name)
    return 'inputs[' + env.indexOf(name) + ']'
  }
  const fields = slots.map(({ field }, i) => {
    const { program, range } = field!
    if (range.length !== 2 || range[0] > range[1]) unsupported('field range')
    const code = program.steps.map(({ op, args, values, at, width }, j) => {
      const [a, b, c] = argumentsOf(args, j)
      const data = Array.isArray(values) ? values : []
      if (at !== -1 || (width !== 1 && !['join', 'offset'].includes(op))) return unsupported(op)
      const expression = () => {
        switch (op) {
          case 'constant':
            return literal(data[0])
          case 'input':
            return read((values as { id?: string })?.id)
          case 'offset':
            return 'Vec{position.x-(' + literal(data[0]) + '),position.z-(' + literal(data[1]) + '),0}'
          case 'coordinate':
            if (values === 'x' || values === 'y' || values === 'z') return 'position.' + values
            return unsupported(op)
          case 'join':
            if (width === 2 && args.length === 2) return 'Vec{' + a + ',' + b + ',0}'
            return unsupported(op)
          case 'length':
            return a + '.length()'
          case 'smooth':
            return 'smooth(' + [a, b, c].join(',') + ')'
          case 'add':
            return a + '+' + b
          case 'subtract':
            return a + '-' + b
          case 'multiply':
            return a + '*' + b
          case 'divide':
            return a + '/' + b
          case 'fract':
            return 'fract(' + a + ')'
          case 'absolute':
            return 'std::abs(' + a + ')'
          case 'exponential':
            return 'std::exp(' + a + ')'
          case 'minimum':
            return 'std::min(' + a + ',' + b + ')'
          case 'maximum':
            return 'std::max(' + a + ',' + b + ')'
          case 'clamp':
            // Match the portable field operator even when its bounds cross.
            return 'std::min(std::max(' + a + ',' + b + '),' + c + ')'
          case 'sine':
            return 'std::sin(' + a + '*2*pi)'
          default:
            return unsupported(op)
        }
      }
      return 'const auto ' + variable(j) + '=' + expression() + ';'
    })
    return (
      'inline double field' +
      i +
      '(Vec position,const double* inputs){\n' +
      code.join('\n') +
      '\nreturn std::clamp(' +
      resultOf(program.result, program.steps.length) +
      ',' +
      range.map(literal).join(',') +
      ');\n}'
    )
  })
  const surfaces = [...world.surfaces].sort(sorted)
  const bindings = surfaces.map((s) => {
    const m = document.materials.find((m) => m.id === s.program)
    if (!m) return unsupported('material')
    if (s.textures && Object.keys(s.textures).length) unsupported('texture')
    const masked =
      m.graph?.steps.some((t) => t.params.evaluator === 'cut@1') ?? (s.baseColor?.[3] ?? 1) !== 1
    if (masked && s.alphaCutoff === undefined) unsupported('partial coverage')
    const texel = options.heights?.find((b) => b.surface === s.id)?.widthM
    return {
      s,
      m,
      both: !!m.doubleSided,
      masked,
      texel: texel ?? (options.heights?.some((b) => b.surface === s.id) ? 0.0005 : 0),
    }
  })
  const programs = bindings.map(({ s, m }, i) => {
    if (!m.graph) {
      const rgba = s.baseColor ?? [1, 1, 1, 1]
      return (
        'case ' +
        i +
        ':return Material{' +
        [
          vector(rgba),
          literal(s.roughness ?? 1),
          literal(s.metallic ?? 1),
          vector(s.emissive ?? [0, 0, 0]),
          literal(rgba[3]),
        ].join(',') +
        '};'
      )
    }
    let displaced = false
    const lines = m.graph.steps.map(({ params, args }, j) => {
      const op = params.evaluator
      const source = params.sourceInput
      const p = Array.isArray(params.operands) ? params.operands : []
      const [a, b, c] = argumentsOf(args, j)
      const expression = () => {
        switch (op) {
          case 'constant@1':
            return 'Field{' + literal(p[0]) + '}'
          case 'input@1':
            return 'Field{' + read(source) + '}'
          case 'slot@1': {
            const id = slots.findIndex((m) => m.fills === source)
            if (id < 0) return unsupported('slot')
            return 'Field{field' + id + '(hit.position,inputs)}'
          }
          case 'rgb@1':
            return vector(p)
          case 'zero@1':
            return 'Field{}'
          case 'uv@1':
            return 'uvPoint(hit)'
          case 'object@1':
            return 'Point{hit.original(),white}'
          case 'world@1':
            return 'Point{hit.position,white}'
          case 'coordinate@1':
            if (index(p[0]) > 2) return unsupported(op)
            return a + '.coordinate(' + index(p[0]) + ')'
          case 'fractal@1':
            if (
              p[0] !== 2 ||
              p[1] !== 0 ||
              index(p[3]) > 16 ||
              !p[3] ||
              Number(p[2]) <= 0 ||
              Number(p[5]) <= 0 ||
              index(p[6]) > 0xffffffff ||
              m.graph!.steps[args[0]]?.params.evaluator !== 'object@1'
            )
              return unsupported(op)
            return (
              'fbm(' +
              [
                a,
                literal(p[2]),
                index(p[3]),
                literal(p[4]),
                literal(p[5]),
                index(p[6]) + 'u',
                'width',
              ].join(',') +
              ')'
            )
          case 'restEdge@1':
            return 'Field{hit.edge()}'
          case 'facing@1':
            return 'Field{dot(hit.normal,' + vector(p) + '.unit())}'
          case 'sine@1':
            return 'cycle(' + a + ')'
          case 'smooth@1':
            return 'filter(' + [a, literal(p[0]), literal(p[1]), 'width'].join(',') + ')'
          case 'clamp@1':
            if (Number(p[0]) > Number(p[1])) return unsupported(op)
            return 'limit(' + [a, literal(p[0]), literal(p[1])].join(',') + ')'
          case 'absolute@1':
            return 'absolute(' + a + ')'
          case 'invert@1':
            return 'inverse(' + a + ')'
          case 'field_add@1':
            return a + '+' + b
          case 'field_multiply@1':
            return a + '*' + b
          case 'field_subtract@1':
            return a + '-' + b
          case 'field_minimum@1':
            return a + '.v<' + b + '.v?' + a + ':' + b
          case 'field_maximum@1':
            return a + '.v>' + b + '.v?' + a + ':' + b
          case 'surface@1':
            if (p[0] !== 0) return unsupported('relief')
            return 'makeSurface(' + [a, b, c].join(',') + ')'
          case 'scale@1':
            return a + '*std::max(0.,' + b + '.v)'
          case 'cover@1':
            if (displaced || !(Number(p[0]) > 0) || p[2] !== 0) return unsupported('relief cover')
            return 'cover(' + [a, b, c, literal(p[0]), 'width'].join(',') + ')'
          case 'displace@1':
            if (p[0] !== 0 || !options.heights?.some((b) => b.surface === s.id)) return unsupported(op)
            displaced = true
            return a
          case 'emit@1':
            return a + '.emit(' + b + ')'
          case 'paint@1':
            return a + '.paint(' + b + ')'
          case 'cut@1':
            return a + '.cut(' + b + ')'
          case 'polish@1':
            return a + '.polish(' + b + ')'
          case 'metal@1':
            return a + '.metallic(' + b + ')'
          default:
            return unsupported(op)
        }
      }
      return 'const auto ' + variable(j) + '=' + expression() + ';'
    })
    return (
      'case ' +
      i +
      ':{\n' +
      lines.join('\n') +
      '\nreturn ' +
      resultOf(m.graph.result, m.graph.steps.length) +
      ';\n}'
    )
  })
  return {
    bindings,
    env,
    code: [
      '#pragma once',
      '#include "material.hpp"',
      'namespace offline {',
      ...fields,
      'constexpr unsigned inputCount=' + env.length + ';',
      'constexpr unsigned surfaceCount=' + bindings.length + ';',
      'inline Material shade(const At& hit,double width,const double* inputs){',
      'width=hit.object.texel>0?hit.object.texel:std::max(1e-9,width);',
      'switch(hit.object.material){',
      ...programs,
      'default:return {};}}',
      '}',
    ].join('\n'),
  }
}
