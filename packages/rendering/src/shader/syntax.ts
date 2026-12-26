/** The syntax tree of the WGSL that rendering code uses. */

export type Span = Readonly<{ line: number; column: number; start: number; end: number }>

export type Literal = Readonly<{
  kind: 'literal'
  at: Span
  value: number | boolean
  type: 'bool' | 'abstractInt' | 'abstractFloat' | 'i32' | 'u32' | 'f32' | 'f16'
}>
/** A name with optional template arguments: a value, a function or a type. */
export type Name = Readonly<{ kind: 'name'; at: Span; name: string; template?: readonly Expression[] }>
export type Call = Readonly<{ kind: 'call'; at: Span; callee: Name; args: readonly Expression[] }>
export type Index = Readonly<{ kind: 'index'; at: Span; object: Expression; index: Expression }>
export type Member = Readonly<{ kind: 'member'; at: Span; object: Expression; name: string }>
export type Unary = Readonly<{
  kind: 'unary'
  at: Span
  op: '-' | '!' | '~' | '*' | '&'
  operand: Expression
}>
export type Binary = Readonly<{
  kind: 'binary'
  at: Span
  op: BinaryOperator
  left: Expression
  right: Expression
}>
export type BinaryOperator =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '&'
  | '|'
  | '^'
  | '<<'
  | '>>'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||'
export type Expression = Literal | Name | Call | Index | Member | Unary | Binary

export type Attribute = Readonly<{ name: string; at: Span; args: readonly Expression[] }>

export type Block = Readonly<{ kind: 'block'; at: Span; body: readonly Statement[] }>
export type Local = Readonly<{
  kind: 'local'
  at: Span
  form: 'var' | 'let' | 'const'
  name: string
  type?: Name
  init?: Expression
}>
export type Assign = Readonly<{
  kind: 'assign'
  at: Span
  /** Null for `_ = value`. */
  target: Expression | null
  /** The operator of a compound assignment. */
  op?: BinaryOperator
  value: Expression
}>
export type Step = Readonly<{ kind: 'step'; at: Span; target: Expression; by: 1 | -1 }>
export type If = Readonly<{ kind: 'if'; at: Span; test: Expression; then: Block; else?: Block | If }>
export type SwitchCase = Readonly<{
  at: Span
  /** `default` stands beside other selectors. */
  selectors: readonly (Expression | 'default')[]
  body: Block
}>
export type Switch = Readonly<{
  kind: 'switch'
  at: Span
  value: Expression
  cases: readonly SwitchCase[]
}>
export type Loop = Readonly<{
  kind: 'loop'
  at: Span
  body: Block
  continuing?: Block
  /** `break if` at the end of `continuing`. */
  until?: Expression
}>
export type While = Readonly<{ kind: 'while'; at: Span; test: Expression; body: Block }>
export type For = Readonly<{
  kind: 'for'
  at: Span
  init?: Statement
  test?: Expression
  update?: Statement
  body: Block
}>
export type Return = Readonly<{ kind: 'return'; at: Span; value?: Expression }>
export type Statement =
  | Block
  | Local
  | Assign
  | Step
  | If
  | Switch
  | Loop
  | While
  | For
  | Return
  | Readonly<{ kind: 'call'; at: Span; call: Call }>
  | Readonly<{ kind: 'break' | 'continue' | 'discard'; at: Span }>
  | Assertion

export type Assertion = Readonly<{ kind: 'assert'; at: Span; test: Expression }>

export type Field = Readonly<{
  name: string
  at: Span
  type: Name
  attributes: readonly Attribute[]
}>
export type Struct = Readonly<{ kind: 'struct'; at: Span; name: string; fields: readonly Field[] }>
export type Alias = Readonly<{ kind: 'alias'; at: Span; name: string; type: Name }>
export type Constant = Readonly<{
  kind: 'const'
  at: Span
  name: string
  type?: Name
  init: Expression
}>
export type Variable = Readonly<{
  kind: 'var'
  at: Span
  name: string
  attributes: readonly Attribute[]
  /** `private`, `workgroup`, `uniform`, `storage` or `handle` for textures and samplers. */
  space: string
  access?: string
  type?: Name
  init?: Expression
}>
export type Function = Readonly<{
  kind: 'function'
  at: Span
  name: string
  attributes: readonly Attribute[]
  params: readonly Field[]
  result?: Name
  resultAttributes: readonly Attribute[]
  body: Block
}>
export type Declaration = Struct | Alias | Constant | Variable | Function

export type Unit = Readonly<{
  code: string
  declarations: readonly Declaration[]
  assertions: readonly Assertion[]
}>
