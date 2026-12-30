import { z } from 'zod'
import * as operation from 'everlight-engine/operation'

// One declaration per displacement, used both by the CPU tip query and by
// the vertex shader. No renderer, compiler, or dynamic evaluation in the page.
const inputs = { x: z.number(), z: z.number(), t: z.number(), phase: z.number(), span: z.number() }
const { x, z: depth, t, phase, span } = operation.inputs(inputs)
const { add, multiply: mul, sin } = operation.math
const declarations = {
  sway: mul(0.126, sin(add(add(mul(t, 1.46), mul(x, 0.68)), mul(depth, 1.32)))),
  flutter: mul(0.061, sin(add(add(mul(t, 3.3), phase), mul(span, 4)))),
  gust: add(
    mul(0.2, sin(add(add(mul(x, 0.94), mul(depth, 1.87)), mul(t, 1.91)))),
    mul(0.085, sin(add(add(mul(depth, 5.9), mul(t, 3.3)), phase))),
  ),
}
export const wind = Object.entries(declarations).map(([name, value]) => {
  const plan = operation.compile(value, { inputs })
  if (!plan.ok) throw Error(plan.error.code)
  return { name, plan: plan.value }
})

// Lower only the scalar operations used here. Unknown nodes fail the build.
// Gather arguments from reads reachable from each output in the checked IR.
export function windSource() {
  const js = ['// Generated from wind.ts by build.mjs.']
  const glsl = []
  for (const { name, plan } of wind) {
    const reads = new Set<string>()
    function emit(v: unknown): string {
      if (typeof v === 'number' && Number.isFinite(v)) return Number.isInteger(v) ? v + '.0' : String(v)
      if (v && typeof v === 'object') {
        if ('read' in v && typeof v.read === 'string' && v.read.startsWith('input.')) {
          const key = v.read.slice(6)
          if (Object.hasOwn(inputs, key)) {
            reads.add(key)
            return key
          }
        }
        if ('args' in v && Array.isArray(v.args)) {
          if ('op' in v && (v.op === 'mul' || v.op === 'add') && v.args.length === 2)
            return '(' + emit(v.args[0]) + (v.op === 'mul' ? ' * ' : ' + ') + emit(v.args[1]) + ')'
          if (
            'id' in v &&
            v.id === 'math.sin' &&
            'version' in v &&
            v.version === 1 &&
            v.args.length === 1
          )
            return 'sin(' + emit(v.args[0]) + ')'
        }
      }
      throw Error('Unsupported wind expression in ' + name)
    }
    const expr = emit(plan.document.value)
    const args = Object.keys(inputs).filter((k) => reads.has(k))
    js.push(
      '// prettier-ignore',
      'export const ' + name + ' = (' + args.join(', ') + ') => ' + expr.replaceAll('sin(', 'Math.sin('),
    )
    glsl.push(
      'float ' + name + '(' + args.map((k) => 'float ' + k).join(', ') + ') { return ' + expr + '; }',
    )
  }
  return js.join('\n') + '\nexport const windGLSL = `\n' + glsl.join('\n') + '\n`\n'
}
