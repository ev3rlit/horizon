import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EngineFault } from '../src/engine'
import type { Material, Module, Pass, Resource, Slot } from '../src/ir/types'
import { linkProgram, linkProgramResult, type Target } from '../src/shader'
import { capabilities, image, module, planOf, texture, type Setup } from './shader-kit'

const color = texture('out.color')
const input = texture('in.color')
const kernel = (body: string) => `fn kernel(id: vec3u) -> Out {\n${body}\n}`
const plain = kernel('return Out(vec4f(1));')

function link(setup: Setup, target: Target = 'wgsl', index = 0) {
  const { plan, planned } = planOf({
    resources: [color, input],
    ...(target === 'glsl' && setup.pass.type === 'image' && { method: 'fragment' as const }),
    ...setup,
  })
  return linkProgram(planned, index, plan, target)
}
/** The program text for a kernel, in one line per declaration or statement. */
const wgsl = (setup: Setup) => link(setup).wgsl!.source.code
const glsl = (setup: Setup) => link(setup, 'glsl').glsl!.fragment.code

function fails(setup: Setup, code: string, message: RegExp, target: Target = 'wgsl', index = 0) {
  try {
    link(setup, target, index)
  } catch (error) {
    assert.ok(error instanceof EngineFault, String(error))
    assert.equal(error.data.code, `render.${code}`, error.message)
    assert.match(error.message, message)
    return error.data
  }
  return assert.fail(`Expected render.${code}`)
}
const using = (uses: readonly string[], body: string, more: Partial<Setup> = {}): Setup => ({
  pass: image('', { program: { uses, code: kernel(body) } }),
  ...more,
})
const raster = (code: string, more: Partial<Extract<Pass, { type: 'raster' }>> = {}): Pass => ({
  kind: 'pass',
  type: 'raster',
  id: 'test.pass',
  writes: [{ resource: 'out.color', as: 'color' }],
  draw: { kind: 'vertices', count: 3 },
  program: { code },
  ...more,
})
const vertex = '@vertex fn vertex() -> @builtin(position) vec4f { return vec4f(); }\n'
const buffer = (id: string, more: Partial<Extract<Resource, { kind: 'buffer' }>> = {}): Resource => ({
  kind: 'buffer',
  id,
  struct: 'Item',
  fields: [{ name: 'weight', type: 'f32' }],
  count: 4,
  lifetime: { kind: 'transient' },
  ...more,
})

describe('linking', () => {
  const modules = [
    module(
      'a.base',
      'const one = 1.0;\nfn base() -> f32 { return one; }\nfn unused() -> f32 { return u.gone; }',
      {
        uniforms: { gone: { type: 'f32', value: 1 } },
        reads: [{ resource: 'in.color', as: 'picture' }],
      },
    ),
    module(
      'a.middle',
      'struct Pair { a: f32, b: f32 }\nfn middle() -> f32 { return base() + u.kept; }',
      {
        uses: ['a.base'],
        uniforms: { kept: { type: 'f32', value: 2 }, other: { type: 'vec3f', value: [1, 2, 3] } },
      },
    ),
  ]

  it('pulls in modules transitively and drops what nothing reaches', () => {
    const setup = using(['a.middle'], 'return Out(vec4f(middle()));', { modules })
    for (const target of ['wgsl', 'glsl'] as const) {
      const program = link(setup, target)
      const code = program.wgsl?.source.code ?? program.glsl!.fragment.code
      assert.deepEqual([...program.modules].sort(), ['a.base', 'a.middle'])
      for (const gone of ['unused', 'gone', 'Pair', 'picture', 'other', 'view', 'draw'])
        assert.doesNotMatch(code, new RegExp(`\\b${gone}\\b`))
      const [uniforms] = program.bindings.filter(({ kind }) => kind === 'uniforms')
      assert.ok(uniforms.kind === 'uniforms')
      assert.deepEqual(Object.keys(uniforms.values), ['kept'])
      assert.ok(!program.bindings.some(({ kind }) => kind === 'texture'))
      assert.ok(code.indexOf('one') < code.indexOf('base('))
    }
  })

  it('gives equal programs equal keys and every difference another key', () => {
    const setup = using(['a.middle'], 'return Out(vec4f(middle()));', { modules })
    const { key } = link(setup)
    assert.equal(link(setup).key, key)
    const [base, middle] = modules
    const dead = { ...base, code: base.code.replace('return u.gone', 'return 1 + u.gone') }
    assert.equal(link({ ...setup, modules: [dead, middle] }).key, key)
    const changed = { ...base, code: base.code.replace('1.0', '1.5') }
    assert.notEqual(link({ ...setup, modules: [changed, middle] }).key, key)
    assert.notEqual(link(setup, 'glsl').key, key)
    const other = {
      ...middle,
      uniforms: { ...middle.uniforms, kept: { type: 'f32' as const, value: 3 } },
    }
    // A value of a uniform is given with each draw and is no part of the program.
    const given = link({ ...setup, modules: [base, other] })
    assert.equal(given.key, key)
    const values = given.bindings.flatMap((item) => (item.kind === 'uniforms' ? [item.values] : []))
    assert.equal(values[0].kept.value, 3)
  })

  it('gives programs of equal text but other bindings different keys', () => {
    // A format that cannot be filtered needs another layout, although the text stays the same.
    const [filtered, plainOnly] = (['rgba16float', 'rgba32float'] as const).map((format) =>
      link({
        resources: [color, texture('in.color', format)],
        pass: image(kernel('return Out(textureLoad(picture, vec2i(id.xy), 0));'), {
          reads: [{ resource: 'in.color', as: 'picture' }],
        }),
      }),
    )
    assert.equal(filtered.wgsl!.source.code, plainOnly.wgsl!.source.code)
    assert.notDeepEqual(filtered.bindings, plainOnly.bindings)
    assert.notEqual(filtered.key, plainOnly.key)
  })

  it('maps every line back to the module that wrote it', () => {
    const setup = using(['a.middle'], 'let x = middle();\nreturn Out(vec4f(x));', { modules })
    const sources = [link(setup).wgsl!.source, link(setup, 'glsl').glsl!.fragment]
    for (const { code, lines } of sources) {
      const text = code.trimEnd().split('\n')
      assert.equal(lines.length, text.length)
      const from = (pattern: RegExp) => lines[text.findIndex((line) => pattern.test(line))]
      assert.deepEqual(from(/middle\(\).*\{/), { origin: 'a.middle', line: 2 })
      assert.deepEqual(from(/x = middle/), { origin: 'test.pass', line: 2 })
    }
  })

  it('numbers bindings by their place in the list', () => {
    const { bindings, wgsl } = link({
      pass: image(kernel('return Out(textureSampleLevel(picture, smooth_, view.jitter, 0) * u.gain);'), {
        reads: [{ resource: 'in.color', as: 'picture' }],
        samplers: { smooth_: { filter: 'linear' } },
        uniforms: { gain: { type: 'f32', value: 1 } },
      }),
    })
    assert.deepEqual(
      bindings.map(({ kind }) => kind),
      ['view', 'uniforms', 'texture', 'sampler', 'storageTexture'],
    )
    bindings.forEach((item, i) => {
      const name = 'name' in item ? item.name : item.kind === 'view' ? 'view' : 'u'
      assert.match(wgsl!.source.code, new RegExp(`@group\\(0\\) @binding\\(${i}\\) var\\S* ${name}\\b`))
    })
  })

  it('returns a mistake as a value on request', () => {
    const { plan, planned } = planOf({ pass: image(plain), resources: [color] })
    assert.ok(linkProgramResult(planned, 0, plan, 'wgsl').ok)
    const result = linkProgramResult(planned, 1, plan, 'wgsl')
    assert.equal(!result.ok && result.error.code, 'render.noProgram')
  })
})

describe('slots', () => {
  const slot: Slot = {
    kind: 'slot',
    id: 'test.tint',
    description: 'Tint',
    signature: 'fn tint(x: f32) -> vec3<f32>',
    fallback: 'return vec3f(x);',
  }
  const filler = (id: string, code: string) => module(id, code, { fills: 'test.tint' })
  const red = filler('test.red', 'fn tint(x: f32) -> vec3f { return vec3f(x, 0, 0); }')
  const setup = using(['test.tint'], 'return Out(vec4f(tint(2.0), 1));', { slots: [slot] })

  it('use the fallback until a module fills them', () => {
    assert.match(wgsl(setup), /return vec3f\(x\);/)
    assert.deepEqual(link(setup).modules, ['test.tint'])
    const filled = link({ ...setup, modules: [red] })
    assert.match(filled.wgsl!.source.code, /vec3f\(x, 0, 0\)/)
    assert.deepEqual(filled.modules, ['test.red'])
  })

  it('need what the fallback uses only while no module fills them', () => {
    const helper = module('test.helper', 'fn helper(x: f32) -> vec3f { return vec3f(x); }')
    const needy = { ...slot, uses: ['test.helper'], fallback: 'return helper(x);' }
    const open = { ...setup, slots: [needy], modules: [helper] }
    assert.deepEqual([...link(open).modules].sort(), ['test.helper', 'test.tint'])
    assert.deepEqual(link({ ...open, modules: [helper, red] }).modules, ['test.red'])
  })

  it('take one filler with the promised signature', () => {
    const second = filler('test.blue', 'fn tint(x: f32) -> vec3f { return vec3f(0, 0, x); }')
    const { context } = fails(
      { ...setup, modules: [red, second] },
      'slotConflict',
      /test\.red and test\.blue/,
    )
    assert.deepEqual(context.modules, ['test.red', 'test.blue'])
    const wrong = filler('test.wrong', '\nfn tint(x: vec2f) -> vec3f { return x.xyy; }')
    const error = fails({ ...setup, modules: [wrong] }, 'slotSignature', /fn tint\(f32\) -> vec3<f32>/)
    assert.deepEqual(error.path, ['features', 0, 'implementations', 0, 'modules', 0, 'code'])
    assert.equal(error.context.line, 2)
    fails(
      { ...setup, modules: [filler('test.none', 'const x = 1;')] },
      'slotSignature',
      /no function tint/,
    )
  })

  it('report a mistake in a fallback at its own line', () => {
    const broken = { ...slot, fallback: 'let a = 1;\nreturn missing(a);' }
    const { context, path } = fails({ ...setup, slots: [broken] }, 'unknownName', /missing/)
    assert.deepEqual([context.module, context.line, context.column], ['test.tint', 2, 8])
    assert.equal(path.at(-1), 'fallback')
  })

  it('are filled by the material of each program', () => {
    const surface = { ...slot, id: 'material.surface' }
    const material = (id: string, value: string): Material => ({
      kind: 'material',
      id,
      sets: ['test.set'],
      surface: `${id}.surface`,
      modules: [
        module(`${id}.surface`, `fn tint(x: f32) -> vec3f { return vec3f(x * ${value}); }`, {
          fills: 'material.surface',
        }),
      ],
    })
    const code = `${vertex}@fragment fn fragment() -> Out { return Out(vec4f(tint(1), 1)); }`
    const shared: Setup = {
      pass: raster(code, { program: { uses: ['material.surface'], code } }),
      slots: [surface],
      materials: [material('rock', '3.0'), material('moss', '4.0')],
      programs: ['rock', 'moss'],
    }
    assert.match(link(shared).wgsl!.source.code, /x \* 3\.0/)
    assert.match(link(shared, 'wgsl', 1).wgsl!.source.code, /x \* 4\.0/)
    assert.equal(link(shared, 'wgsl', 1).label, 'test.pass/moss')
    fails({ ...shared, programs: ['sand'] }, 'unknownMaterial', /sand/)
  })

  it('keep the filler of a feature when a material carries the same module', () => {
    const surface = module('rock.surface', 'fn shade() -> f32 { return 1.0; }', {
      fills: 'material.surface',
    })
    const rock = (...modules: Module[]): Material => ({
      kind: 'material',
      id: 'rock',
      sets: ['test.set'],
      surface: 'rock.surface',
      modules: [surface, ...modules],
    })
    // A copy, as after a round trip through JSON, with its keys in another order.
    const copy = Object.fromEntries(Object.entries(red).reverse()) as Module
    const shared: Setup = { ...setup, modules: [red], materials: [rock(copy)] }
    assert.deepEqual(link(shared).modules, ['test.red'])
    assert.match(wgsl(shared), /vec3f\(x, 0, 0\)/)
    assert.deepEqual(link({ ...shared, programs: ['rock'] }).modules, ['test.red'])

    // A module of its own replaces the filler, and only inside the material.
    const blue = filler('test.blue', 'fn tint(x: f32) -> vec3f { return vec3f(0, 0, x); }')
    const own = { ...shared, materials: [rock(blue)], programs: [null, 'rock'] }
    assert.deepEqual(link(own).modules, ['test.red'])
    assert.deepEqual(link(own, 'wgsl', 1).modules, ['test.blue'])
    // Without a feature that fills the slot, other programs use the fallback.
    assert.deepEqual(link({ ...own, modules: [] }).modules, ['test.tint'])

    const both = { ...shared, materials: [rock(copy, blue)], programs: ['rock'] }
    assert.deepEqual(fails(both, 'slotConflict', /test\.red and test\.blue/).path, [
      ...['materials', 0, 'modules', 2],
      'fills',
    ])
    const changed = { ...shared, materials: [rock({ ...blue, id: 'test.red' })], programs: ['rock'] }
    fails(changed, 'duplicateModule', /test\.red has two definitions/)
  })
})

describe('names', () => {
  it('may not be declared by two modules of one program', () => {
    const modules = [module('a.one', 'fn wave() {}'), module('a.two', 'fn wave() {}')]
    const setup = using(['a.one', 'a.two'], 'return Out(vec4f(1));', { modules })
    const { context } = fails(setup, 'nameConflict', /wave is also declared by a\.one/)
    assert.deepEqual(context.modules, ['a.one', 'a.two'])
    const generated = using(['a.one'], '', { modules: [module('a.one', 'struct View { x: f32 }')] })
    fails(generated, 'nameConflict', /View is also declared by the linker/)
  })

  it('belong to the modules a text lists in uses', () => {
    const modules = [
      module('a.one', 'fn one() -> f32 { return two() + u.gain; }'),
      module('a.two', 'fn two() -> f32 { return 2; }', {
        uniforms: { gain: { type: 'f32', value: 1 } },
      }),
    ]
    const setup = using(['a.one', 'a.two'], 'return Out(vec4f(one()));', { modules })
    const { context } = fails(
      setup,
      'undeclaredUse',
      /two belongs to a\.two, which a\.one does not list/,
    )
    assert.equal(context.module, 'a.one')
    const [one, two] = modules
    fails(
      { ...setup, modules: [{ ...one, code: 'fn one() -> f32 { return u.gain; }' }, two] },
      'undeclaredUse',
      /u\.gain/,
    )
    link({ ...setup, modules: [{ ...one, uses: ['a.two'] }, two] })
  })

  it('must exist, and a missing module is reported where it is used', () => {
    const { path } = fails(using(['a.gone'], 'return Out(vec4f(1));'), 'unknownModule', /a\.gone/)
    assert.deepEqual(path.slice(-3), ['program', 'uses', 0])
    fails({ pass: image(kernel('return Out(vec4f(nothing));')) }, 'unknownName', /nothing/)
  })

  it('may not share the id of the pass that uses them', () => {
    const setup = using(['test.pass'], 'return Out(vec4f(one()));', {
      modules: [module('test.pass', 'fn one() -> f32 { return 1.0; }')],
    })
    const { context } = fails(setup, 'nameConflict', /test\.pass is a pass and a module/)
    assert.equal(context.name, 'test.pass')
  })

  it('may not call themselves in a circle', () => {
    const code = `fn ping(x: i32) -> i32 { return pong(x); }\nfn pong(x: i32) -> i32 { return ping(x); }\n${kernel('return Out(vec4f(f32(ping(1))));')}`
    const { context } = fails({ pass: image(code) }, 'recursion', /ping/)
    assert.deepEqual((context.cycle as string[]).slice().sort().slice(0, 1), ['ping'])
    const rings = [
      module('a.one', 'fn one() {}', { uses: ['a.two'] }),
      module('a.two', 'fn two() { one(); }', { uses: ['a.one'] }),
    ]
    link(using(['a.one'], 'two(); return Out(vec4f(1));', { modules: rings }))
  })
})

describe('reads', () => {
  const read = (more: object, body: string, extra: Partial<Setup> = {}): Setup => ({
    pass: image(kernel(body), { reads: [{ resource: 'in.color', as: 'picture', ...more }] }),
    ...extra,
  })

  it('say whether an optional resource exists', () => {
    const body =
      'if (has_picture) { return Out(textureLoad(picture, id.xy, 0)); }\nreturn Out(vec4f(0));'
    assert.match(wgsl(read({ optional: true }, body)), /const has_picture: bool = true;/)
    assert.match(
      wgsl(read({ optional: true }, body, { absent: ['in.color'] })),
      /has_picture: bool = false;/,
    )
    fails(
      read({}, 'return Out(textureLoad(picture, id.xy, 0));', { absent: ['in.color'] }),
      'unwrittenRead',
      /in\.color/,
    )
  })

  it('declares the GLSL uniform block when a raster stage uses only generated read metadata', () => {
    for (const [flags, expr] of [
      [{ blend: true }, 'mix_picture'],
      [{ previous: 1 }, 'select(0.0,1.0,valid_picture)'],
      [{}, 'scale_picture'],
    ] as const) {
      const code = glsl({
        pass: raster(`${vertex}@fragment fn fragment() -> Out { return Out(vec4f(${expr})); }`, {
          reads: [{ resource: 'in.color', as: 'picture', ...flags }],
        }),
      })
      assert.match(code, /layout\(std140\) uniform [^{]+\{[^}]+\} u;/)
      assert.match(code, /u\.\w*picture/)
    }
  })

  it('bring values the host fills in', () => {
    const uniforms = (setup: Setup) => {
      const [item] = link(setup).bindings.filter(({ kind }) => kind === 'uniforms')
      assert.ok(item.kind === 'uniforms')
      return item.layout.fields.map(({ name, type }) => `${name}: ${type}`)
    }
    const own = ['part_origin: vec3u', 'part_size: vec3u']
    const past = read(
      { previous: 1 },
      'if (valid_picture) { return Out(textureLoad(picture, id.xy, 0)); }\nreturn Out(vec4f(0));',
    )
    assert.deepEqual(uniforms(past).sort(), [...own, 'valid_picture: u32'])
    const blend = read(
      { blend: true },
      'return Out(mix(textureLoad(picture, id.xy, 0), textureLoad(picture_next, id.xy, 0), mix_picture * scale_picture));',
    )
    assert.deepEqual(uniforms(blend).sort(), ['mix_picture: f32', ...own, 'scale_picture: f32'])
    const copies = link(blend).bindings.flatMap((item) => (item.kind === 'texture' ? [item.copy] : []))
    assert.deepEqual(copies, ['current', 'next'])
  })

  it('reject fields that do not fit the resource', () => {
    fails(read({ previous: 1, blend: true }, ''), 'invalidRead', /not both/)
    fails(read({ compare: true }, ''), 'invalidRead', /only depth/)
    const items: Setup = { ...read({ blend: true }, ''), resources: [color, buffer('in.color')] }
    fails(items, 'invalidRead', /belongs to textures/)
  })

  it('reject filtering that the device cannot do', () => {
    const setup: Setup = {
      pass: image(kernel('return Out(textureSampleLevel(picture, smooth_, vec2f(0), 0));'), {
        reads: [{ resource: 'in.color', as: 'picture' }],
        samplers: { smooth_: { filter: 'linear' } },
      }),
      resources: [color, texture('in.color', 'rgba32float')],
    }
    const { context } = fails(setup, 'unfilterable', /picture/)
    assert.equal(context.line, 2)
    link({ ...setup, pass: { ...setup.pass, samplers: { smooth_: {} } } as Pass })
  })

  it('reject two structs of one name', () => {
    const pass = image(kernel('return Out(vec4f(a[0].weight + b[0].weight));'), {
      reads: [
        { resource: 'in.a', as: 'a' },
        { resource: 'in.b', as: 'b' },
      ],
    })
    const other = buffer('in.b', { fields: [{ name: 'weight', type: 'u32' }] })
    fails({ pass, resources: [color, buffer('in.a'), other] }, 'nameConflict', /Item/)
    link({ pass, resources: [color, buffer('in.a'), buffer('in.b')] })
  })
})

describe('entry points', () => {
  it('belong to the type of the pass', () => {
    fails({ pass: image('fn other() {}') }, 'entryPoint', /fn kernel\(id: vec3u\) -> Out/)
    fails({ pass: image(plain.replace('vec3u', 'vec2u')) }, 'entryPoint', /kernel/)
    fails(
      { pass: image(`${plain}\n@compute @workgroup_size(1) fn main() {}`) },
      'entryPoint',
      /@compute/,
    )
    fails({ pass: raster(vertex) }, 'entryPoint', /@fragment fn fragment/)
    fails({ pass: raster('@vertex fn vertices() {}') }, 'entryPoint', /must be named vertex/)
    fails(
      { pass: raster('@fragment fn fragment() -> Out { return Out(); }') },
      'entryPoint',
      /@vertex fn vertex/,
    )
    const modules = [module('a.entry', '@compute @workgroup_size(1) fn main() {}')]
    fails(using(['a.entry'], '', { modules }), 'entryPoint', /Only a pass/)
    fails({ pass: image(plain, { writes: [] }) }, 'noWrites', /writes nothing/)
  })

  it('must agree with each other and with the pass', () => {
    const varying = (output: string, given: string) =>
      raster(`struct V { @builtin(position) p: vec4f, @location(0) x: ${output} }
@vertex fn vertex() -> V { return V(); }
@fragment fn fragment(@location(${given}) -> Out { return Out(vec4f(1)); }`)
    link({ pass: varying('f32', '0) x: f32') })
    fails({ pass: varying('f32', '0) x: vec2f') }, 'varyingMismatch', /@location\(0\)/)
    fails({ pass: varying('f32', '1) x: f32') }, 'varyingMismatch', /does not write it/)
    const fragment = '@fragment fn fragment() -> @location(0) vec4u { return vec4u(); }'
    fails({ pass: raster(vertex + fragment) }, 'targetMismatch', /./)
    const attribute =
      '@vertex fn vertex(@location(2) x: f32) -> @builtin(position) vec4f { return vec4f(x); }'
    const code = `${attribute}\n@fragment fn fragment() -> Out { return Out(); }`
    fails({ pass: raster(code) }, 'vertexAttribute', /@location\(2\)/)
  })

  it('may only call what their stage has', () => {
    const sampled = {
      reads: [{ resource: 'in.color', as: 'picture' }],
      samplers: { smooth_: {} },
    } as const
    const body = 'return Out(textureSample(picture, smooth_, vec2f(0)));'
    fails(
      { pass: image(kernel(body), sampled) },
      'implicitDerivative',
      /textureSample .*level or the gradient/,
    )
    fails({ pass: image(kernel('discard;\nreturn Out();')) }, 'stage', /discard/)
    const compute: Pass = {
      kind: 'pass',
      type: 'compute',
      id: 'test.pass',
      writes: [{ resource: 'out.color', as: 'color' }],
      workgroups: { cover: 'out.color', size: [8, 8, 1] },
      program: {
        code: '@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) { textureStore(color, id.xy, vec4f(1)); }',
      },
    }
    link({ pass: compute })
    const other = { ...compute, program: { code: compute.program.code.replace('8, 8', '4, 4') } }
    fails({ pass: other }, 'workgroupSize', /./)
    fails({ pass: compute }, 'glslUnsupported', /compute/, 'glsl')
  })
})

describe('limits of the device', () => {
  const reads = Array.from({ length: 5 }, (_, i) => ({ resource: `in.${i}`, as: `t${i}` }))
  const pass = image(
    kernel(`return Out(${reads.map(({ as }) => `textureLoad(${as}, id.xy, 0)`).join(' + ')});`),
    { reads },
  )
  const resources = [color, ...reads.map(({ resource }) => texture(resource))]
  const limited = (more: object) => ({ ...capabilities, limits: { ...capabilities.limits, ...more } })

  it('are checked before a pipeline is made', () => {
    const { context } = fails(
      { pass, resources, capabilities: limited({ sampledTextures: 4 }) },
      'limit',
      /5 sampled textures/,
    )
    assert.deepEqual([context.used, context.limit], [5, 4])
    link({ pass, resources, capabilities: limited({ sampledTextures: 5 }) })
    const large = image(kernel('return Out(u.list[id.x]);'), {
      uniforms: { list: { type: 'array<vec4f,600>', value: Array.from({ length: 2400 }, () => 0) } },
    })
    fails({ pass: large, capabilities: limited({ uniformBytes: 8192 }) }, 'limit', /uniforms take/)
  })

  it('count buffers as textures in GLSL', () => {
    const mixed = image(kernel('return Out(textureLoad(t, id.xy, 0) * items[0].weight);'), {
      reads: [
        { resource: 'in.color', as: 't' },
        { resource: 'in.items', as: 'items' },
      ],
    })
    const setup = {
      pass: mixed,
      resources: [color, input, buffer('in.items')],
      capabilities: limited({ sampledTextures: 1 }),
    }
    link(setup)
    fails(setup, 'limit', /2 texture units/, 'glsl')
  })

  it('include what a module needs', () => {
    const modules = [module('a.fast', 'fn fast() {}', { needs: ['timestamps'] })]
    const { path } = fails(using(['a.fast'], '', { modules }), 'capability', /timestamps/)
    assert.equal(path.at(-1), 'needs')
  })
})

describe('type inference', () => {
  /** The type the GLSL printer gives to `let x = <value>`. */
  const typeOf = (value: string, before = '') =>
    /(\w+(?:\[\w+\])?) x = /.exec(
      glsl({
        pass: image(
          `struct Lamp { at: vec3f, on: bool, ids: array<u32, 2> }\n${kernel(`${before}\nlet x = ${value};\nlet y = x;\nreturn Out(vec4f(1));`)}`,
        ),
      }),
    )?.[1]

  it('settles numbers without a type', () => {
    const types: Record<string, string> = {
      '1': 'int',
      '1 / 2.0': 'float',
      '1u + 2': 'uint',
      '2 * id.x': 'uint',
      '1 < 2': 'bool',
      'min(1, 2.5)': 'float',
      '1.5 * vec3(1, 2, 3)': 'vec3',
      'vec2(1, 2)': 'ivec2',
      'vec3(id.xy, 1)': 'uvec3',
      '0xffffffffu >> 2': 'uint',
    }
    for (const [value, type] of Object.entries(types)) assert.equal(typeOf(value), type, value)
  })

  it('follows members, products and builtin functions', () => {
    const types: Record<string, string> = {
      'lamp.at.zy': 'vec2',
      'lamp.on': 'bool',
      'lamp.ids[1]': 'uint',
      lamp: 'Lamp',
      'mat3x3f() * lamp.at': 'vec3',
      'vec2f() * mat3x2f()': 'vec3',
      'mat2x4f() * mat3x2f()': 'mat3x4',
      'transpose(mat2x4f())': 'mat4x2',
      'mat4x4f()[1]': 'vec4',
      'dot(vec3i(), vec3i())': 'int',
      'lamp.at == vec3f()': 'bvec3',
      'any(lamp.at > vec3f())': 'bool',
      'countOneBits(id)': 'uvec3',
      'bitcast<vec2i>(lamp.at.xy)': 'ivec2',
      'select(1, 2.0, lamp.on)': 'float',
    }
    for (const [value, type] of Object.entries(types))
      assert.equal(typeOf(value, 'var lamp = Lamp();'), type, value)
  })

  it('explains a mistake where it is made', () => {
    const wrong: readonly (readonly [string, string, RegExp])[] = [
      ['let x = 1.0 + 1i;', 'type', /\+ does not work on/],
      ['let x: i32 = 1.5;', 'type', /i32/],
      ['let x = vec3f(1, 2);', 'type', /vec3<f32> cannot be made from/],
      ['let x = vec2f().z;', 'type', /z/],
      ['let x = dot(vec2f(), vec3f());', 'type', /dot does not take/],
      ['let x = sine(1.0);', 'unknownName', /sine/],
      ['let x = 1; x = 2;', 'immutable', /x cannot be changed/],
      ['var v = vec3f(); v.xy = vec2f();', 'type', /several components/],
      ['if (1) { }', 'type', /bool/],
      ['return vec4f(1);', 'type', /Out/],
      ['let x = 1; let x = 2;', 'nameConflict', /twice/],
      ['break;', 'type', /break/],
      ['var a = array<f32, 3>(); a[3] = 1.0;', 'type', /3/],
      ['const_assert 1 > 2;', 'assertion', /false/],
      ['let x = view.nothing;', 'unknownName', /View has no field nothing/],
      ['let x = u.nothing;', 'unknownName', /nothing/],
    ]
    for (const [body, code, message] of wrong) {
      const { context } = fails({ pass: image(kernel(`${body}\nreturn Out(vec4f(1));`)) }, code, message)
      assert.equal(context.module, 'test.pass', body)
      assert.equal(context.line, 2, body)
    }
  })

  it('rejects bindings written by hand', () => {
    const code = `@group(0) @binding(9) var<uniform> mine: vec4f;\n${plain}`
    fails({ pass: image(code) }, 'declaredBinding', /mine in reads, uniforms or samplers/)
  })

  it('gives constants the values they have in WGSL', () => {
    const constants: Record<string, string> = {
      'lamp.at.y': '2.0',
      'lamps[1].at.x + 1.0': '5.0',
      'pack4x8unorm(vec4f(1, 0, 0, 1))': '4278190335u',
      'reverseBits(1u)': '2147483648u',
      'countOneBits(7)': '3',
      'ldexp(1.5, 3)': '12.0',
      'extractBits(-3i, 3u, 0u)': '0',
      'determinant(mat2x2f(1, 2, 3, 4))': '-2.0',
      '(mat2x2f(0, 1, -1, 0) * vec2f(3, 4)).x': '-4.0',
    }
    const before = `struct Lamp { at: vec2f }
const lamp = Lamp(vec2f(1, 2));
const lamps = array(lamp, Lamp(vec2f(4, 5)));`
    for (const [value, text] of Object.entries(constants)) {
      const code = `${before}\nconst first = ${value};\nvar<private> made = first;\n${kernel('return Out(vec4f(f32(made)));')}`
      const found = / made = (.*);/.exec(glsl({ pass: image(code) }))
      assert.equal(found?.[1], text, value)
    }
  })

  it('rejects constants without a value in both languages', () => {
    for (const value of ['f32(1e30) * 1e30', '0xc0000000u << 1u', 'extractBits(1u, 30u, 3u)'])
      for (const target of ['wgsl', 'glsl'] as const) {
        const outside = image(`const made = ${value};\n${kernel('return Out(vec4f(f32(made)));')}`)
        fails({ pass: outside }, 'constant', /made has no value/, target)
        const inside = image(kernel(`const made = ${value};\nreturn Out(vec4f(f32(made)));`))
        assert.equal(fails({ pass: inside }, 'constant', /made/, target).context.line, 2)
      }
  })

  it('rejects constant operands that WebGPU rejects in both languages', () => {
    const wrong: Record<string, RegExp> = {
      'id.x / 0u': /divided by zero/,
      'id.x % (2u - 2u)': /divided by zero/,
      '(id.xy / vec2u(1, 0)).x': /divided by zero/,
      'id.x << 32u': /smaller than the 32 bits/,
      '1u >> 40u': /smaller than the 32 bits/,
    }
    for (const [value, message] of Object.entries(wrong))
      for (const target of ['wgsl', 'glsl'] as const)
        fails({ pass: image(kernel(`return Out(vec4f(f32(${value})));`)) }, 'constant', message, target)
    link({
      pass: image(kernel('var x = id.x;\nx <<= 31u;\nx /= 3u;\nreturn Out(vec4f(f32(x) / 0.5));')),
    })
    fails({ pass: image(kernel('var x = id.x;\nx /= 0u;\nreturn Out(vec4f(1));')) }, 'constant', /zero/)
  })

  it('leaves const off a list of matrices, which Metal cannot index', () => {
    const list = (field: string, value: string) =>
      glsl({
        pass: image(
          `struct Pose { turn: ${field} }\nconst poses = array(Pose(), Pose());\n${kernel(`return Out(vec4f(poses[id.x & 1u].${value}));`)}`,
        ),
      })
    assert.match(list('vec2f', 'turn.x'), /const Pose/)
    assert.doesNotMatch(list('mat2x2f', 'turn[0].x'), /const Pose/)
  })

  it('distinguishes half literals from generated bake identifiers and comments', () => {
    const shader = image(kernel('let bake_1uxdzg5h = 1.0; // f16\nreturn Out(vec4f(bake_1uxdzg5h));'))
    assert.doesNotMatch(wgsl({ pass: shader }), /^enable f16;/)
    fails(
      { pass: image(kernel('let x = 1.5h; return Out(vec4f(f32(x)));')) },
      'capability',
      /f16/,
      'glsl',
    )
  })

  it('needs a device with the extensions that the text uses', () => {
    const half = image(kernel('let x: f16 = 1.5h;\nreturn Out(vec4f(f32(x)));'))
    const grouped = image(kernel('return Out(vec4f(f32(subgroupAdd(id.x))));'))
    const able = { ...capabilities, supports: ['shaderF16', 'subgroups'] as const }
    for (const target of ['wgsl', 'glsl'] as const) {
      const { context } = fails({ pass: half }, 'capability', /f16/, target)
      assert.equal(context.capability, 'shaderF16')
      fails({ pass: grouped }, 'capability', /subgroups/, target)
    }
    assert.match(wgsl({ pass: half, capabilities: able }), /^enable f16;/)
    assert.match(wgsl({ pass: grouped, capabilities: able }), /^enable subgroups;/)
  })

  it('knows the length of a buffer only where every backend does', () => {
    const items = buffer('in.items')
    const reads = [{ resource: 'in.items', as: 'items' }]
    const count = 'arrayLength(&items)'
    const inFunction = `fn count(p: ptr<storage, array<Item>, read>) -> u32 { return arrayLength(p); }\n`
    const passes = [
      kernel(`return Out(vec4f(f32(${count})));`),
      kernel(`var n = 0u;\nfor (var i = 0u; i < ${count}; i++) { n += i; }\nreturn Out(vec4f(f32(n)));`),
      inFunction + kernel('return Out(vec4f(f32(count(&items))));'),
    ]
    for (const code of passes)
      for (const target of ['wgsl', 'glsl'] as const)
        fails(
          { pass: image(code, { reads }), resources: [color, items] },
          'stage',
          /image pass also runs on WebGL 2.*Pass it as a uniform/,
          target,
        )
    const drawn = {
      pass: raster(`${vertex}@fragment fn fragment() -> Out { return Out(vec4f(f32(${count}))); }`, {
        reads,
      }),
      resources: [color, items],
    }
    link(drawn)
    fails(drawn, 'glslUnsupported', /does not know the length/, 'glsl')
  })

  it('names what GLSL ES 3.00 lacks', () => {
    const lacks = kernel('return Out(vec4f(f32(textureNumLevels(picture))));')
    const pass = image(lacks, { reads: [{ resource: 'in.color', as: 'picture' }] })
    link({ pass })
    fails({ pass }, 'glslUnsupported', /cannot count mip levels/, 'glsl')
    const nested = image(
      kernel('var a = array<array<f32, 2>, 2>();\na[id.x][0] = 1.0;\nreturn Out(vec4f(a[1][0]));'),
    )
    link({ pass: nested })
    fails({ pass: nested }, 'glslUnsupported', /Put the inner array in a struct/, 'glsl')
  })

  it('hands wide results of repeated functions back through memory', () => {
    const wide = 'fn wide(x: f32) -> vec4f {\n  return vec4f(x);\n}\n'
    const narrow = 'fn narrow(x: f32) -> vec3f { return vec3f(x); }\n'
    const text = (functions: string, body: string) =>
      wgsl({ pass: image(functions + kernel(body)) }).replace(/\s+/g, ' ')

    const once = text(wide, 'return Out(wide(1.0));')
    assert.match(once, /fn wide\(x: f32\) -> vec4f \{ return vec4f\(x\); \}/)
    assert.match(
      text(narrow, 'return Out(vec4f(narrow(1.0) + narrow(2.0), 0.0));'),
      /narrow\(1\.0\) \+ narrow/,
    )

    const twice = text(wide, 'return Out(wide(1.0) + wide(2.0));')
    assert.match(
      twice,
      /fn wide\((\w+): ptr<function, vec4<f32>>, x: f32\) \{ \*\1 = vec4f\(x\); return; \}/,
    )
    assert.match(twice, /wide\(&(\w+), 1\.0\); .*wide\(&(\w+), 2\.0\); return Out\(\1 \+ \2\);/)
    // One call in a loop, or in a function that is called twice, runs repeatedly as well.
    const loop = 'var a = vec4f(0);\nfor (var i = 0; i < 3; i++) { a += wide(1.0); }\nreturn Out(a);'
    assert.match(text(wide, loop), /ptr<function, vec4<f32>>/)
    const outer = 'fn outer(x: f32) -> f32 { return wide(x).x; }\n'
    assert.match(text(wide + outer, 'return Out(vec4f(outer(1.0) + outer(2.0)));'), /ptr<function/)
  })

  it('keeps lines and names in place when it lifts a call out of a statement', () => {
    const wide = 'fn wide(x: f32) -> vec4f { return vec4f(x); }\n'
    const body = [
      'var made_1 = wide(',
      '  1.0, // near',
      ');',
      'while (wide(made_1.x).x < 3.0 &&',
      '  made_1.y < 9.0) {',
      '  made_1 += wide(2.0);',
      '}',
      'let last = 1.0;',
      'return Out(made_1 * last);',
    ]
    const { source } = link({ pass: image(wide + kernel(body.join('\n'))) }).wgsl!
    const lines = source.code.split('\n')
    const from = (text: string) => source.lines[lines.findIndex((line) => line.includes(text))]?.line
    // The kernel starts on the second line, and its body on the third.
    assert.equal(from('// near'), 4)
    assert.equal(from('made_1 +='), 8)
    assert.equal(from('let last'), 10)
    assert.doesNotMatch(source.code, /var made_1:/)
  })
})
