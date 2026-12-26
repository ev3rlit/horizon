import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EngineFault } from '../src/engine'
import { parseShader, parseShaderResult } from '../src/shader'
import type * as S from '../src/shader/syntax'

const origin = { id: 'test.module', path: ['modules', 0, 'code'] }
const parse = (code: string) => parseShader(code, origin)

/** An expression with brackets around every operation. */
function text(item: S.Expression): string {
  switch (item.kind) {
    case 'literal':
      return String(item.value)
    case 'name':
      return item.name + (item.template ? `<${item.template.map(text).join(',')}>` : '')
    case 'unary':
      return `(${item.op}${text(item.operand)})`
    case 'binary':
      return `(${text(item.left)} ${item.op} ${text(item.right)})`
    case 'member':
      return `${text(item.object)}.${item.name}`
    case 'index':
      return `${text(item.object)}[${text(item.index)}]`
    case 'call':
      return `${text(item.callee)}(${item.args.map(text).join(', ')})`
  }
}
const expression = (code: string) => {
  const [item] = parse(`const x = ${code};`).declarations
  return text((item as S.Constant).init)
}
function rejects(code: string, reason: string, line: number, column: number, message: RegExp) {
  assert.throws(
    () => parse(code),
    (error) => {
      assert.ok(error instanceof EngineFault)
      const { data } = error
      assert.equal(data.code, `render.${reason}`)
      assert.deepEqual(data.path, origin.path)
      assert.deepEqual(
        [data.context.module, data.context.line, data.context.column],
        ['test.module', line, column],
      )
      assert.match(error.message, message)
      return true
    },
  )
}

describe('the WGSL parser', () => {
  it('binds operators as WGSL does', () => {
    assert.equal(expression('a + b * c - d'), '((a + (b * c)) - d)')
    assert.equal(expression('-a * b % c'), '(((-a) * b) % c)')
    assert.equal(expression('a.b[i + 1].c * !d'), '(a.b[(i + 1)].c * (!d))')
    assert.equal(expression('(a < b && c >= d) || e'), '(((a < b) && (c >= d)) || e)')
    assert.equal(expression('(x << 2u) | (y & 3)'), '((x << 2) | (y & 3))')
    assert.equal(expression('*p.x'), '(*p.x)')
    assert.equal(expression('&list[2]'), '(&list[2])')
  })

  it('tells templates from comparisons', () => {
    assert.equal(expression('array<vec3<f32>, 4>(a, b)'), 'array<vec3<f32>,4>(a, b)')
    assert.equal(expression('vec2<f32>(a)'), 'vec2<f32>(a)')
    assert.equal(expression('(a < b) == (c > d)'), '((a < b) == (c > d))')
    assert.equal(expression('array<i32, (4 >> 1)>()'), 'array<i32,(4 >> 1)>()')
    assert.equal(expression('a[i < 2 && j > 3]'), 'a[((i < 2) && (j > 3))]')
  })

  it('reads every form of number', () => {
    assert.equal(
      expression('0x1Fu + 1i + .5 + 1.e2 + 3f + 0x1p4 + 2.5e-1h'),
      '((((((31 + 1) + 0.5) + 100) + 3) + 16) + 0.25)',
    )
    const [item] = parse('const x = 4294967295u;').declarations
    assert.equal(((item as S.Constant).init as S.Literal).value, 4294967295)
  })

  it('skips nested comments and keeps line numbers', () => {
    rejects('/* one\n/* two */\n*/ // three\nfn f( { }', 'syntax', 4, 7, /test\.module:4:7/)
  })

  it('reads all statements', () => {
    const unit = parse(`
      @must_use fn f(@location(0) a: i32, p: ptr<function, array<f32, 4>>) -> @location(1) vec4<f32> {
        var x: i32 = 1; let y = x; const z = 2;
        x += 1; x <<= 2u; x++; x--; _ = y; (*p)[1] = 2.0;
        for (var i = 0; i < 3; i++) { continue; }
        for (;;) { break; }
        while x < 4 { x = x + 1; }
        loop { if x > 3 { break; } else if (x == 2) { } else { } continuing { x++; break if x > 9; } }
        switch x { case 1, 2: { } case default { } }
        const_assert z == 2;
        f(1, p);
        discard;
        return vec4f();
      }`)
    const [f] = unit.declarations as S.Function[]
    const kinds =
      'local local local assign assign step step assign assign for for while loop switch assert call discard return'
    assert.equal(f.body.body.map(({ kind }) => kind).join(' '), kinds)
  })

  it('names the place of a mistake', () => {
    rejects('fn f() {\n  let a = 1\n  let b = 2;\n}', 'syntax', 3, 3, /Expected `;` but found `let`/)
    rejects('struct A { x: f32 y: f32 }', 'syntax', 1, 19, /Expected/)
    rejects('fn f() { let a = (1 + ; }', 'syntax', 1, 23, /./)
    rejects('fn f() {', 'syntax', 1, 9, /not closed/)
    // `<` before a list in `>` opens a template, as the specification says.
    rejects('const a = f(b < c, d > e);', 'syntax', 1, 24, /Expected `\)` but found `e`/)
    rejects('const a = 1 $ 2;', 'syntax', 1, 13, /./)
    rejects('/* never closed', 'syntax', 1, 1, /comment/i)
  })

  it('rejects what the renderer does not support', () => {
    rejects('override gain = 1.0;', 'syntax', 1, 1, /override/)
    rejects('const a = b << 2 | c;', 'syntax', 1, 18, /parentheses/)
    rejects('const a = b && c || d;', 'syntax', 1, 18, /parentheses/)
    rejects('enable f16;', 'syntax', 1, 1, /needs/)
    rejects('fn sampler_of(target: f32) {}', 'syntax', 1, 15, /target is a reserved word/)
  })

  it('returns the mistake as a value on request', () => {
    const result = parseShaderResult('fn', origin)
    assert.equal(result.ok, false)
    assert.equal(!result.ok && result.error.code, 'render.syntax')
    assert.equal(parseShaderResult('fn f() {}', origin).ok, true)
  })
})
