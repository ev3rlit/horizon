import { fail } from '../../ir/fault'
import type { PackedScene } from '../packing'
import { noise } from './noise'

// Scalar fields are first-order jets (value, gradient). This keeps the filter
// width independent of raster derivatives, including for secondary rays.
const algebra = `
fn easeAt(x:f32)->f32 {return x*x*(3.0-2.0*x);}
fn ramp(x:f32,a:f32,b:f32)->f32 {return easeAt(sat((x-a)/(b-a)));}
fn scalar(x:f32)->vec4f {return vec4f(x,0.0,0.0,0.0);}
fn product(a:vec4f,b:vec4f)->vec4f {return vec4f(a.x*b.x,a.yzw*b.x+b.yzw*a.x);}
fn cycle(a:vec4f)->vec4f {
  var x:f32=6.28318530718*a.x;
  return vec4f(sin(x),a.yzw*(6.28318530718*cos(x)));
}
fn bounded(a:vec4f,lo:f32,hi:f32)->vec4f {
  if(a.x<=lo){return scalar(lo);}
  if(a.x>=hi){return scalar(hi);}
  return a;
}
fn soften(a:vec4f,l:f32,h:f32,width:f32)->vec4f {
  var d:f32=sign(h-l)/max(abs(h-l),length(a.yzw)*width+0.000001);
  var t:f32=sat((a.x-0.5*(l+h))*d+0.5);
  return vec4f(easeAt(t),a.yzw*(6.0*t*(1.0-t)*d));
}
fn maximum(a:vec4f,b:vec4f)->vec4f {if(a.x>b.x){return a;}return b;}
fn minimum(a:vec4f,b:vec4f)->vec4f {if(a.x<b.x){return a;}return b;}
fn absolute(a:vec4f)->vec4f {if(a.x<0.0){return -a;}return a;}
fn cover(a:Coat,b:Coat,mask:vec4f,soft:f32,width:f32)->Coat {
  if(mask.x<=0.0){return a;}
  var w:f32=max(soft,length(mask.yzw)*(1.0+soft)*width);
  var t:f32=easeAt(sat(mask.x*(1.0+w)/w));
  return Coat(mix(a.base,b.base,t),sqrt(sqrt(mix(pow4(a.rough),pow4(b.rough),t))),
              mix(a.metal,b.metal,t),mix(a.emission,b.emission,t),mix(a.alpha,b.alpha,t));
}
`
function unsupported(op: unknown): never {
  return fail('trace.capability', ['trace', 'surface', String(op)], 'No matching GPU surface operation')
}
function literal(x: unknown) {
  if (typeof x !== 'number' || !Number.isFinite(Math.fround(x))) return unsupported('number')
  return /[.e]/.test(String(x)) ? String(x) : x + '.0'
}
const rgb = (x: readonly unknown[]) => 'vec3f(' + [0, 1, 2].map((i) => literal(x[i])).join(',') + ')'
const reg = (i: number) => 'v' + i

// Group identical compiled programs. Different bindings to one graph only
// split if they actually change the generated expression or footprint.
function branches(programs: readonly string[]) {
  const groups = new Map<string, string[]>()
  programs.forEach((program, i) => {
    if (!program) return
    if (!groups.has(program)) groups.set(program, [])
    groups.get(program)!.push('id==' + i)
  })
  return [...groups]
    .map(([program, ids]) => 'if(' + ids.join(' || ') + '){\n' + program + '\n}')
    .join('\n')
}

/** Only evaluator labels, validated operands and prior register indices can
 * affect source. Never splice user-authored shader text, names or expressions. */
export function materials({ document, surfaces, widths, inputNames }: PackedScene) {
  const slots = document.features
    .flatMap((f) => f.implementations.flatMap((i) => i.modules ?? []))
    .filter((m) => m.field && m.fills)
  function read(key: unknown) {
    const i = typeof key === 'string' ? inputNames.indexOf(key) : -1
    if (i < 0) return unsupported('input')
    return 'sceneAt(i32(sceneAt(0).w)+' + i + ').x'
  }
  // Link only reachable fields. The provider may follow its consumer in the
  // document. GLSL also requires the provider to appear first in source.
  const fields: string[] = []
  const ready = new Set<number>(),
    active = new Set<number>()
  function fieldAt(key: unknown): string {
    const i = slots.findIndex((m) => m.fills === key)
    if (i < 0 || active.has(i)) return unsupported('slot')
    const name = 'field' + i
    if (ready.has(i)) return name
    const { field } = slots[i]
    active.add(i)
    const { program, range } = field!
    const lines = program.steps.map(({ op, args, values, at, width }, j) => {
      const [a, b, c] = args.map(reg)
      const p = Array.isArray(values) ? values : []
      if (at !== -1 || (width !== 1 && !(width === 2 && (op === 'offset' || op === 'join'))))
        return unsupported(op)
      function expression() {
        switch (op) {
          case 'constant':
            return literal(p[0])
          case 'input':
            return read((values as { id?: string })?.id)
          case 'slot':
            return fieldAt((values as { id?: string })?.id) + '(p)'
          case 'coordinate':
            if (values === 'x' || values === 'y' || values === 'z') return 'p.' + values
            return unsupported(op)
          case 'offset':
            return 'p.xz-vec2f(' + literal(p[0]) + ',' + literal(p[1]) + ')'
          case 'join':
            return 'vec2f(' + a + ',' + b + ')'
          case 'length':
            return 'length(' + a + ')'
          case 'smooth':
            return 'ramp(' + [a, b, c].join(',') + ')'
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
            return 'abs(' + a + ')'
          case 'exponential':
            return 'exp(' + a + ')'
          case 'minimum':
            return 'min(' + a + ',' + b + ')'
          case 'maximum':
            return 'max(' + a + ',' + b + ')'
          case 'clamp':
            return 'min(max(' + a + ',' + b + '),' + c + ')'
          case 'sine':
            return 'sin(6.28318530718*' + a + ')'
          default:
            return unsupported(op)
        }
      }
      return 'var ' + reg(j) + ':' + (width === 1 ? 'f32' : 'vec2f') + '=' + expression() + ';'
    })
    fields.push(
      'fn ' +
        name +
        '(p:vec3f)->f32 {\n' +
        lines.join('\n') +
        '\nreturn clamp(' +
        reg(program.result) +
        ',' +
        range.map(literal).join(',') +
        ');\n}',
    )
    active.delete(i)
    ready.add(i)
    return name
  }
  let partial = false
  const bindings = surfaces.map((s, i) => {
    const m = document.materials.find((x) => x.id === s.program)
    if (!m || Object.keys(s.textures ?? {}).length) return unsupported(s.id)
    const both = m.doubleSided ? 'return true;' : ''
    const graph = m.graph
    const fractional =
      s.alphaCutoff === undefined &&
      (graph ? graph.steps.some((x) => x.params.evaluator === 'cut@1') : (s.baseColor?.[3] ?? 1) !== 1)
    partial ||= fractional
    const cutoff = fractional
      ? 'return -1.0;'
      : s.alphaCutoff === undefined
        ? ''
        : 'return ' + literal(s.alphaCutoff) + ';'
    if (!graph) {
      const rgba = s.baseColor ?? [1, 1, 1, 1]
      const base =
        'Coat(' +
        [
          rgb(rgba),
          literal(s.roughness ?? 1),
          literal(s.metallic ?? 1),
          rgb(s.emissive ?? [0, 0, 0]),
          literal(rgba[3]),
        ].join(',') +
        ')'
      return {
        both,
        cutoff,
        full: 'return ' + base + ';',
        test: cutoff && !fractional ? 'return ' + literal(rgba[3]) + '>=alphaCut(id);' : '',
      }
    }
    const width = 'var width:f32=' + (widths[i] > 0 ? literal(widths[i]) : 'max(1e-9,cone)') + ';'
    let alpha: number | undefined
    let displaced = false
    const code = graph.steps.map(({ params, args }, j) => {
      const op = params.evaluator
      const p = Array.isArray(params.operands) ? params.operands : []
      const [a, b, c] = args.map(reg)
      const emit = (expression: string, type = 'vec4f') =>
        'var ' + reg(j) + ':' + type + '=' + expression + ';'
      const modify = (channel: string, value: string) =>
        emit(a, 'Coat') + reg(j) + '.' + channel + '=' + value + ';'
      switch (op) {
        case 'constant@1':
          return emit('scalar(' + literal(p[0]) + ')')
        case 'input@1':
          return emit('scalar(' + read(params.sourceInput) + ')')
        case 'slot@1': {
          return emit('scalar(' + fieldAt(params.sourceInput) + '(h.position))')
        }
        case 'zero@1':
          return emit('vec4f(0.0)')
        case 'rgb@1':
          return emit(rgb(p), 'vec3f')
        case 'object@1':
          return emit('h.rest', 'vec3f')
        case 'world@1':
          return emit('h.position', 'vec3f')
        case 'uv@1':
          return emit('vec3f(h.uv,0.0)', 'vec3f')
        case 'coordinate@1': {
          const axis = p[0]
          if (axis !== 0 && axis !== 1 && axis !== 2) return unsupported(op)
          const uv = graph.steps[args[0]].params.evaluator === 'uv@1'
          const g = [0, 1, 2].map((x) =>
            x !== axis ? '0.0' : uv ? (axis === 2 ? '0.0' : 'h.uvRate') : '1.0',
          )
          return emit('vec4f(' + a + '[' + axis + '],' + g.join(',') + ')')
        }
        case 'fractal@1': {
          if (
            p[0] !== 2 ||
            p[1] !== 0 ||
            typeof p[3] !== 'number' ||
            !Number.isInteger(p[3]) ||
            p[3] < 1 ||
            p[3] > 16 ||
            typeof p[6] !== 'number' ||
            !Number.isInteger(p[6]) ||
            p[6] < 0 ||
            p[6] > 0xffffffff ||
            graph.steps[args[0]].params.evaluator !== 'object@1'
          )
            return unsupported(op)
          return emit(
            'fbm(' +
              [a, literal(p[2]), p[3], literal(p[4]), literal(p[5]), p[6] + 'u', 'width'].join(',') +
              ')',
          )
        }
        case 'restEdge@1':
          if (!widths[i]) return unsupported(op)
          return emit('scalar(edgeM(h))')
        case 'facing@1':
          return emit('scalar(dot(h.normal,normalize(' + rgb(p) + ')))')
        case 'sine@1':
          return emit('cycle(' + a + ')')
        case 'smooth@1':
          return emit('soften(' + [a, literal(p[0]), literal(p[1]), 'width'].join(',') + ')')
        case 'clamp@1':
          return emit('bounded(' + [a, literal(p[0]), literal(p[1])].join(',') + ')')
        case 'absolute@1':
          return emit('absolute(' + a + ')')
        case 'invert@1':
          return emit('scalar(1.0)-' + a)
        case 'field_add@1':
          return emit(a + '+' + b)
        case 'field_multiply@1':
          return emit('product(' + a + ',' + b + ')')
        case 'field_subtract@1':
          return emit(a + '-' + b)
        case 'field_minimum@1':
          return emit('minimum(' + a + ',' + b + ')')
        case 'field_maximum@1':
          return emit('maximum(' + a + ',' + b + ')')
        case 'surface@1':
          if (p[0] !== 0) return unsupported(op)
          return emit('Coat(' + a + ',sat(' + b + '.x),sat(' + c + '.x),vec3f(0.0),1.0)', 'Coat')
        case 'scale@1':
          return emit(a + '*max(0.0,' + b + '.x)', 'vec3f')
        case 'cover@1':
          // Once displaced, relief participates in layer contact. The compiled
          // zero-relief cover is only valid before displacement.
          if (displaced || p[2] !== 0 || !(Number(p[0]) > 0)) return unsupported(op)
          return emit('cover(' + [a, b, c, literal(p[0]), 'width'].join(',') + ')', 'Coat')
        case 'displace@1':
          if (p[0] !== 0 || !widths[i]) return unsupported(op)
          displaced = true
          return emit(a, 'Coat')
        case 'emit@1':
          return modify('emission', b)
        case 'paint@1':
          return modify('base', b)
        case 'cut@1':
          alpha = args[1]
          return modify('alpha', b + '.x')
        case 'polish@1':
          return modify('rough', 'sat(' + b + '.x)')
        case 'metal@1':
          return modify('metal', 'sat(' + b + '.x)')
        default:
          return unsupported(op)
      }
    })
    const full = [width, ...code, 'return ' + reg(graph.result) + ';'].join('\n')
    let test = ''
    if (alpha !== undefined && !fractional) {
      // Only evaluate the mask subgraph for candidate occluders. A layered
      // alpha must be combined by the whole coating program.
      const use = new Set([alpha])
      for (let j = alpha; j >= 0; j--)
        if (use.has(j)) for (const arg of graph.steps[j].args) use.add(arg)
      test = graph.steps.some((s) => s.params.evaluator === 'cover@1')
        ? 'return shade(h,cone).alpha>=alphaCut(id);'
        : [
            width,
            ...code.filter((_, j) => use.has(j)),
            'return ' + reg(alpha) + '.x>=alphaCut(id);',
          ].join('\n')
    }
    return { both, cutoff, full, test }
  })
  const by = (name: keyof (typeof bindings)[number]) => branches(bindings.map((b) => b[name]))
  const code = [
    algebra,
    noise,
    ...fields,
    'fn twoSided(id:i32)->bool {\n' + by('both') + '\nreturn false;\n}',
    'fn alphaCut(id:i32)->f32 {\n' + by('cutoff') + '\nreturn 0.0;\n}',
    'fn masked(id:i32)->bool {\n' +
      branches(bindings.map((b) => (b.test ? 'return true;' : ''))) +
      '\nreturn false;\n}',
    'fn shade(h:At,cone:f32)->Coat {\nvar id:i32=h.mat;\n' +
      by('full') +
      '\nreturn Coat(vec3f(0.0),1.0,0.0,vec3f(0.0),1.0);\n}',
    'fn passes(h:At,cone:f32)->bool {\nvar id:i32=h.mat;\n' + by('test') + '\nreturn true;\n}',
  ].join('\n')
  return { code, partial }
}
