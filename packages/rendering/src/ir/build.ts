import { compact, freeze } from './data'
import { fail } from './fault'
import type {
  Buffer,
  BufferField,
  ComputePass,
  CopyPass,
  Cycle,
  DebugView,
  Extent,
  HostPass,
  Id,
  ImagePass,
  Input,
  Lever,
  Lifetime,
  Material,
  Module,
  Order,
  PresentPass,
  Program,
  RasterPass,
  Read,
  ReadbackPass,
  Sampler,
  Slot,
  Texture,
  Uniform,
  Update,
  Value,
  ValueType,
  Write,
} from './types'

// An option that is `undefined` is an option left out, so it must not hide a default.
const data = <T extends object>(value: T): T => freeze(compact(value))
/** `scene.depth` becomes `sceneDepth`, the variable a shader sees unless it asks for another. */
const variable = (id: Id) => id.replace(/[.-](.)/g, (_, letter: string) => letter.toUpperCase())

// ---------------------------------------------------------------- values

/** Refers to a value that the host supplies again for every frame, such as `sun.direction`. */
export const input = (id: Id): Input => data({ kind: 'input', id })

/** Makes a uniform of any type. The helpers named after a type are shorter. */
export const uniform = (type: ValueType, value: Value | Input, unit?: string): Uniform =>
  data({ type, value, unit })
const typed =
  (type: ValueType) =>
  (value: Value | Input, unit?: string): Uniform =>
    uniform(type, value, unit)
/** Makes an `f32` uniform from a number or an input. */
export const f32 = typed('f32')
/** Makes an `i32` uniform from a number or an input. */
export const i32 = typed('i32')
/** Makes a `u32` uniform from a number or an input. */
export const u32 = typed('u32')
/** Makes a `vec2f` uniform from two numbers or an input. */
export const vec2f = typed('vec2f')
/** Makes a `vec3f` uniform from three numbers or an input. */
export const vec3f = typed('vec3f')
/** Makes a `vec4f` uniform from four numbers or an input. */
export const vec4f = typed('vec4f')
/** Makes a `vec2i` uniform from two numbers or an input. */
export const vec2i = typed('vec2i')
/** Makes a `vec3i` uniform from three numbers or an input. */
export const vec3i = typed('vec3i')
/** Makes a `vec4i` uniform from four numbers or an input. */
export const vec4i = typed('vec4i')
/** Makes a `vec2u` uniform from two numbers or an input. */
export const vec2u = typed('vec2u')
/** Makes a `vec3u` uniform from three numbers or an input. */
export const vec3u = typed('vec3u')
/** Makes a `vec4u` uniform from four numbers or an input. */
export const vec4u = typed('vec4u')
/** Makes a `mat3x3f` uniform from nine numbers, column by column, or an input. */
export const mat3x3f = typed('mat3x3f')
/** Makes a `mat4x4f` uniform from sixteen numbers, column by column, or an input. */
export const mat4x4f = typed('mat4x4f')
/** Makes a uniform array of `length` elements of type `vec4f` or `mat4x4f`. */
export const uniformArray = (
  element: 'vec4f' | 'mat4x4f',
  length: number,
  value: Value | Input,
  unit?: string,
): Uniform => uniform(`array<${element},${length}>`, value, unit)

// ---------------------------------------------------------------- resources

/** Sizes of textures. Relative sizes round up and take a ratio of two integers. */
export const extent = {
  /** A size in texels that never changes. */
  fixed: (width: number, height: number, depth?: number): Extent =>
    data({ kind: 'fixed', width, height, depth }),
  /** A ratio of the internal resolution, e.g. `extent.render(1, 2)` for half. */
  render: (numerator = 1, denominator = 1, depth?: number): Extent =>
    extent.of('render', numerator, denominator, depth),
  /** A ratio of the size the view is shown at. */
  output: (numerator = 1, denominator = 1, depth?: number): Extent =>
    extent.of('output', numerator, denominator, depth),
  /** A ratio of the size of another texture. */
  of: (to: Id, numerator = 1, denominator = 1, depth?: number): Extent =>
    data({ kind: 'relative', to, scale: [numerator, denominator] as const, depth }),
} as const

/** How long the content of a resource stays readable. */
export const lifetime = {
  transient: (): Lifetime => data({ kind: 'transient' }),
  frame: (): Lifetime => data({ kind: 'frame' }),
  history: (frames = 1): Lifetime => data({ kind: 'history', frames }),
  persistent: (scope: 'view' | 'world' | 'shared' = 'view'): Lifetime =>
    data({ kind: 'persistent', scope }),
  /** Keeps host-supplied content in the selected scope. Schedule its producer separately, for example with a cycle using `update.once()`. */
  external: (scope: 'view' | 'world' | 'shared' = 'view'): Lifetime => data({ kind: 'external', scope }),
} as const

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never
type Fields<T, Defaulted extends keyof T = never> = Omit<T, 'kind' | 'id' | 'type' | Defaulted> &
  Partial<Pick<T, Defaulted>>

/** Declares a texture. It is as large as the internal resolution and transient by default. */
export const texture = (id: Id, options: Fields<Texture, 'size' | 'lifetime'>): Texture =>
  data({
    kind: 'texture',
    id,
    size: extent.render(),
    lifetime: lifetime.transient(),
    ...compact(options),
  })
/** Declares a buffer. Fields may be given as `{ name: type }` in the order of the struct. */
export const buffer = (
  id: Id,
  options: Omit<Fields<Buffer, 'lifetime'>, 'fields'> & {
    fields: readonly BufferField[] | Readonly<Record<string, ValueType>>
  },
): Buffer =>
  data({
    kind: 'buffer',
    id,
    lifetime: lifetime.transient(),
    ...compact(options),
    fields: Array.isArray(options.fields)
      ? (options.fields as readonly BufferField[])
      : Object.entries(options.fields as Record<string, ValueType>).map(([name, type]) => ({
          name,
          type,
        })),
  })

// ---------------------------------------------------------------- access

/** Binds a resource for a pass or shader module. By default `scene.depth` becomes
 * `sceneDepth`. Use `as` to choose the shader name and declare a sampler for filtered reads. */
export const read = (resource: Id, options: Partial<Omit<Read, 'resource'>> = {}): Read =>
  data({ resource, as: variable(resource), ...compact(options) })
/** Declares a pass output. Shader outputs use the field `as` of `Out`.
 * A host operation must declare each upload target here. Use a stage and mode
 * `modify` when continuing the previous contents of a staged attachment. */
export const write = (resource: Id, options: Partial<Omit<Write, 'resource'>> = {}): Write =>
  data({ resource, as: variable(resource), ...compact(options) })
/** Describes texture filtering and addressing. The key in `samplers` names the shader binding. */
export const sampler = (options: Sampler = {}): Sampler => data(options)

// ---------------------------------------------------------------- shaders

/** Composes WGSL text, stripping common indentation and inserting strings or finite numbers.
 * Declare shader bindings on the pass or on a module in `program.uses`.
 * Interpolating a string alone adds no resource dependencies. */
export function wgsl(parts: TemplateStringsArray, ...values: readonly (string | number)[]): string {
  let text = parts[0]
  values.forEach((value, i) => {
    if (typeof value === 'number' && !Number.isFinite(value))
      fail('wgsl', [i], 'WGSL has no literal for this number', { value: String(value) }, 'validation')
    // Continuation lines of an inserted fragment take the indentation of the insertion point.
    let fragment = String(value)
    if (fragment.includes('\n')) {
      const line = text.slice(text.lastIndexOf('\n') + 1)
      const indent = /^[ \t]*/.exec(line)![0]
      fragment = fragment.replaceAll('\n', `\n${indent}`)
    }
    text += fragment + parts[i + 1]
  })
  const lines = text
    .replace(/^[ \t]*\n/, '')
    .replace(/\n[ \t]*$/, '\n')
    .split('\n')
  const used = lines.filter((line) => line.trim())
  const common = Math.min(...used.map((line) => /^[ \t]*/.exec(line)![0].length))
  return lines.map((line) => (line.trim() ? line.slice(common) : '')).join('\n')
}

/** Packages reusable WGSL helpers with their reads, uniforms and samplers.
 * Reference the module ID in `program.uses`. Keep entry points in the pass. */
export const module = (id: Id, options: Omit<Module, 'kind' | 'id'>): Module =>
  data({ kind: 'module', id, ...options })
/** Declares a function that some module supplies and others call without knowing which. */
export const slot = (id: Id, options: Omit<Slot, 'kind' | 'id'>): Slot =>
  data({ kind: 'slot', id, ...options })

// ---------------------------------------------------------------- when to run

/** When a cycle of passes runs again. */
export const update = {
  everyFrame: (): Update => data({ kind: 'everyFrame' }),
  frequency: (hertz: number): Update => data({ kind: 'frequency', hertz }),
  onChange: (...inputs: (Id | Input)[]): Update =>
    data({
      kind: 'onChange',
      inputs: inputs.map((item) => (typeof item === 'string' ? item : item.id)),
    }),
  onDemand: (): Update => data({ kind: 'onDemand' }),
  /** Runs the cycle until its first completion. For changing dependencies use `update.onChange`. */
  once: (): Update => data({ kind: 'once' }),
} as const
/** Declares one unit of work: its passes share an update policy and publish together. */
export const cycle = (id: Id, options: Omit<Cycle, 'kind' | 'id'>): Cycle =>
  data({ kind: 'cycle', id, ...options })

// ---------------------------------------------------------------- passes

type WithProgram<T> = Omit<T, 'program'> & {
  /** WGSL, or WGSL with the modules and slots it uses. */
  program: string | Program
}
const program = (source: string | Program): Program =>
  typeof source === 'string' ? { code: source } : source
const triangle: RasterPass['draw'] = { kind: 'fullscreen' }

/** Constructors of passes. Each returns plain data. */
export const pass = {
  /** Draws geometry, or a full-screen triangle when no draw is given.
   * Match vertex attributes to shader locations and use `step: 'instance'` for instance records.
   * Supply texture reads and samplers here or via `program.uses`. */
  raster: (id: Id, options: WithProgram<Fields<RasterPass, 'draw'>>): RasterPass =>
    data({
      kind: 'pass',
      type: 'raster',
      id,
      draw: triangle,
      ...compact(options),
      program: program(options.program),
    }),
  /** Evaluates `fn kernel(id: vec3u) -> Out` for every texel, on any device. */
  image: (id: Id, options: WithProgram<Fields<ImagePass>>): ImagePass =>
    data({ kind: 'pass', type: 'image', id, ...options, program: program(options.program) }),
  /** Runs a free-form compute shader. It needs the capability `compute`. */
  compute: (id: Id, options: WithProgram<Fields<ComputePass>>): ComputePass =>
    data({ kind: 'pass', type: 'compute', id, ...options, program: program(options.program) }),
  /** Runs an operation registered in a renderer host module.
   * Match `operation` to the module's operations key. List all write targets,
   * including textures initialized before their first shader read. */
  host: (id: Id, options: Fields<HostPass>): HostPass =>
    data({ kind: 'pass', type: 'host', id, ...options }),
  /** Copies one resource to another with the same description. */
  copy: (id: Id, options: Fields<CopyPass>): CopyPass =>
    data({ kind: 'pass', type: 'copy', id, ...options }),
  /** Delivers a resource to the host some frames later. */
  readback: (id: Id, options: Fields<ReadbackPass>): ReadbackPass =>
    data({ kind: 'pass', type: 'readback', id, ...options }),
  /** Shows a texture on the surface of the view. */
  present: (id: Id, options: Fields<PresentPass>): PresentPass =>
    data({ kind: 'pass', type: 'present', id, ...options }),
} as const

// ---------------------------------------------------------------- the rest of a feature

/** Declares a way to look at an intermediate result. */
export const debugView = (id: Id, options: Without<DebugView, 'id'>): DebugView =>
  data({ id, ...options })
/** Declares a knob that changes cost while running. It starts at its best level by default. */
export const lever = (
  id: Id,
  options: Omit<Lever, 'id' | 'initial'> & Partial<Pick<Lever, 'initial'>>,
): Lever => data({ id, initial: options.levels.at(-1) ?? 0, ...compact(options) })
/** Makes passes run one after another, for a document whose features do not know each other. */
export const order = (first: Id, second: Id, ...more: readonly Id[]): Order =>
  data({ kind: 'order', passes: [first, second, ...more] })
/** Declares a surface shader and the raster sets it joins. */
export const material = (
  id: Id,
  options: Omit<Material, 'kind' | 'id' | 'surface'> & Partial<Pick<Material, 'surface'>>,
): Material => {
  const surface =
    options.surface ?? options.modules.find((item) => item.fills === 'material.surface')?.id
  if (!surface)
    fail(
      'material',
      [id, 'surface'],
      'A material needs a module that fills material.surface',
      { material: id, modules: options.modules.map((item) => item.id) },
      'validation',
    )
  return data({ kind: 'material', id, ...options, surface })
}
