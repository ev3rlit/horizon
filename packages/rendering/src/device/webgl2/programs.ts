import { glsl, type Binding, type LinkedProgram, type Source } from '../../shader/types'
import { programFault, sourceOf, type ProgramMessage } from '../shared/fault'
import type { Extensions, GL } from './context'
import { must } from './fault'
import type { State } from './state'

/** Kind of the binding behind each uniform block. Its position is the binding point. */
const blockKinds = [
  [glsl.viewBlock, 'view'],
  [glsl.uniformsBlock, 'uniforms'],
] as const

export type GpuProgram = {
  readonly key: string
  readonly handle: WebGLProgram
  /** Texture units with the bindings that feed them. Unused samplers are left out. */
  readonly units: readonly Readonly<{ unit: number; source: number; sampler: number | null }>[]
  /** Uniform blocks that the compiler kept, with their size and their binding. */
  readonly blocks: readonly Readonly<{ point: number; size: number; source: number }>[]
  /** Where `draw.index` goes, and what it holds. Uniforms are state of the program. */
  readonly drawIndex: WebGLUniformLocation | null
  drawn: number
  users: number
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 1))

/** Reads a GLSL compiler log and moves every message to the module it came from. */
export function readLog(log: string, source: Source): ProgramMessage[] {
  const messages: ProgramMessage[] = []
  for (const text of log.replaceAll('\0', '').split('\n')) {
    if (!text.trim()) continue
    const found = /^\s*(ERROR|WARNING):\s*(\d+):(\d+):\s*(.*)$/.exec(text)
    if (!found) {
      messages.push({ origin: null, line: 0, column: 0, severity: 'error', text: text.trim() })
      continue
    }
    const at = sourceOf(source.lines, Number(found[3]))
    messages.push({
      origin: at?.origin ?? null,
      line: at?.line ?? Number(found[3]),
      // GLSL has a source string number where other compilers print a column.
      column: 0,
      severity: found[1] === 'ERROR' ? 'error' : 'warning',
      text: found[4]!,
    })
  }
  return messages
}

export class Programs {
  private readonly all = new Map<string, Promise<GpuProgram>>()
  private readonly built = new Set<GpuProgram>()

  constructor(
    private readonly gl: GL,
    private readonly state: State,
    private readonly extensions: Extensions,
    private readonly units: number,
  ) {}

  /** Pipelines that differ in fixed state only share one compiled program. */
  async acquire(program: LinkedProgram): Promise<GpuProgram> {
    let pending = this.all.get(program.key)
    if (!pending) {
      pending = this.build(program)
      this.all.set(program.key, pending)
      pending.catch(() => this.all.delete(program.key))
    }
    const built = await pending
    // The last user may have released it while this call was waiting.
    if (this.all.get(program.key) !== pending) return this.acquire(program)
    built.users++
    this.built.add(built)
    return built
  }

  release(program: GpuProgram) {
    if (--program.users > 0) return
    this.drop(program)
  }
  private drop(program: GpuProgram) {
    this.all.delete(program.key)
    this.built.delete(program)
    this.state.forgetProgram(program.handle)
    this.gl.deleteProgram(program.handle)
  }

  get count() {
    return this.built.size
  }
  dispose() {
    for (const program of [...this.built]) this.drop(program)
  }

  private async build(program: LinkedProgram): Promise<GpuProgram> {
    const { gl } = this
    const { label } = program
    const { vertex, fragment } = program.glsl!
    const handle = gl.createProgram()
    // The replacement has as many lines, so line numbers in messages stay right.
    const code = this.extensions.clip
      ? vertex.code.replace(glsl.depthRemap, glsl.depthDirect)
      : vertex.code
    const sources = [
      ['vertex', gl.VERTEX_SHADER, { ...vertex, code }],
      ['fragment', gl.FRAGMENT_SHADER, fragment],
    ] as const
    const shaders = sources.map(([, type, source]) => {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source.code)
      gl.compileShader(shader)
      gl.attachShader(handle, shader)
      return shader
    })
    // Asking for any status now would wait for the compiler, so linking comes first and the
    // reasons are collected only after it failed.
    gl.linkProgram(handle)
    const { parallel } = this.extensions
    while (parallel && !gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR)) await pause()
    const linked = gl.getProgramParameter(handle, gl.LINK_STATUS) as boolean
    const problems = linked
      ? []
      : sources.flatMap(([stage, , source], i) =>
          gl.getShaderParameter(shaders[i]!, gl.COMPILE_STATUS)
            ? []
            : [{ stage, messages: readLog(gl.getShaderInfoLog(shaders[i]!) ?? '', source) }],
        )
    const log = linked ? '' : (gl.getProgramInfoLog(handle) ?? '')
    for (const shader of shaders) {
      gl.detachShader(handle, shader)
      gl.deleteShader(shader)
    }
    if (linked)
      try {
        return this.reflect(program, handle)
      } catch (error) {
        gl.deleteProgram(handle)
        throw error
      }
    gl.deleteProgram(handle)
    must(!gl.isContextLost(), 'deviceLost', [label], 'The device was lost while compiling')
    const [first] = problems
    if (first) throw programFault(program, first.stage, first.messages)
    throw programFault(program, 'link', readLog(log, fragment))
  }

  /** Assigns units and blocks once; both are program state and never change again. */
  private reflect(program: LinkedProgram, handle: WebGLProgram): GpuProgram {
    const { gl, state } = this
    const { bindings, label } = program
    const named = (kinds: readonly Binding['kind'][], name: string, uniform: string) => {
      const at = bindings.findIndex(
        (item) => kinds.includes(item.kind) && 'name' in item && item.name === name,
      )
      must(at >= 0, 'programBindings', [label, uniform], `Nothing in the bindings is named ${name}`, {
        uniform,
        name,
      })
      return at
    }
    state.useProgram(handle)
    const units: GpuProgram['units'][number][] = []
    const known = new Set<string>([glsl.drawIndex])
    for (const { uniform, texture, sampler } of program.glsl!.samplers) {
      known.add(uniform)
      const location = gl.getUniformLocation(handle, uniform)
      if (!location) continue
      const unit = units.length
      gl.uniform1i(location, unit)
      units.push({
        unit,
        source: named(['texture', 'buffer'], texture, uniform),
        sampler: sampler === null ? null : named(['sampler'], sampler, uniform),
      })
    }
    must(
      units.length <= this.units,
      'bindingCount',
      [label, 'bindings'],
      'The program reads too many textures and buffers for WebGL 2',
      { used: units.length, allowed: this.units },
    )
    const uniforms = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number
    const all = Array.from({ length: uniforms }, (_, i) => i)
    const owner = gl.getActiveUniforms(handle, all, gl.UNIFORM_BLOCK_INDEX) as number[]
    for (const i of all) {
      if (owner[i] !== -1) continue
      const name = gl.getActiveUniform(handle, i)!.name
      must(
        known.has(name),
        'programBindings',
        [label, name],
        `The program reads the uniform ${name}, which no binding supplies`,
      )
    }
    const blocks: GpuProgram['blocks'][number][] = []
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORM_BLOCKS) as number
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniformBlockName(handle, i)
      const point = blockKinds.findIndex(([block]) => block === name)
      const source = bindings.findIndex((item) => item.kind === blockKinds[point]?.[1])
      must(
        source >= 0,
        'programBindings',
        [label, name ?? i],
        `The program reads the uniform block ${name}, which no binding supplies`,
      )
      const size = gl.getActiveUniformBlockParameter(handle, i, gl.UNIFORM_BLOCK_DATA_SIZE) as number
      gl.uniformBlockBinding(handle, i, point)
      blocks.push({ point, size, source })
    }
    return {
      key: program.key,
      handle,
      units,
      blocks,
      drawIndex: gl.getUniformLocation(handle, glsl.drawIndex),
      drawn: 0,
      users: 0,
    }
  }
}
