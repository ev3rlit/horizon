import type { Binding, Layout, LinkedProgram } from '../src/shader/types'

type Stage = LinkedProgram['stages'][number]

/** A program written by hand, as the linker would return it. Every line belongs to the
 * module `test.<label>`, except for a first line that the linker would have generated. */
export function wgslProgram(
  label: string,
  stages: readonly Stage[],
  bindings: readonly Binding[],
  code: string,
): LinkedProgram {
  const lines = ['// generated', ...code.split('\n')]
  return {
    key: `test ${label}`,
    label,
    stages,
    bindings,
    modules: [`test.${label}`],
    wgsl: {
      source: {
        code: lines.join('\n'),
        lines: lines.map((_, i) => (i ? { origin: `test.${label}`, line: i } : null)),
      },
      entries: Object.fromEntries(stages.map((stage) => [stage, stage])),
    },
  }
}

export const uniforms = (layout: Layout): Binding => ({ kind: 'uniforms', layout, values: {} })

/** The vertex stage of a full-screen triangle. */
export const fullscreen = /* wgsl */ `
@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
}`
