import { z } from 'zod'
import {
  asIssue,
  declarationSource,
  EngineFault,
  issue,
  sourceSpanSchema,
  type EngineIssue,
  type SourcePath,
  type Diagnostic,
} from './core-command.js'
import {
  bindEnvironment,
  inputFile,
  checkCancelled,
  LocatedFailure,
  ObservedFailure,
  reject,
  type Environment,
} from './protocol.js'

/** Compare independently linked games against the same bytes, including
 * a shared replay, clock or catalog. The cache never spans requests. */
export function comparisonInputs(host: Environment): Environment {
  const env = bindEnvironment(host)
  const files = new Map<string, Promise<string>>()
  let input: Promise<string> | undefined
  const stdin = env.stdin
  return {
    ...env,
    stdin: stdin ? () => (input ??= stdin()) : undefined,
    read(file) {
      const pending = files.get(file) ?? env.read(file)
      files.set(file, pending)
      return pending
    },
  }
}

export const source = {
  file: inputFile('JSON or YAML path, relative to the project (- for stdin)').optional(),
  stdin: z.boolean().describe('Read one complete declaration from stdin').optional(),
  inputFormat: z.enum(['json', 'yaml']).describe('Stdin syntax (otherwise inferred)').optional(),
}
export type Source = z.infer<z.ZodObject<typeof source>>

export function inputPath(args: Source) {
  if (args.stdin && args.file !== undefined)
    reject('input.conflict', ['arguments', 'file'], '--file과 --stdin 중 하나만 지정하세요.')
  const path = args.stdin ? '-' : args.file
  if (!path) reject('input.required', ['arguments', 'file'], '--file 또는 --stdin을 지정하세요.')
  if (args.inputFormat && path !== '-')
    reject('input.format', ['arguments', 'inputFormat'], '--input-format은 표준 입력에만 사용하세요.')
  return path
}

export type Diagnose = (error: EngineIssue) => readonly Diagnostic[]

// The linker reports the other conflicting field in context.previous.
// Resolve it through the same document projection, including --with lists.
// Keep both locations on the original issue and preserve its cause tree.
function issueLocations(diagnose: Diagnose, problem: EngineIssue) {
  const primary = diagnose(problem)
  const { code, kind, phase, context } = problem
  if (!primary.length || !code.startsWith('field.') || !Array.isArray(context.previous)) return primary
  const previous = sourceSpanSchema.shape.source.safeParse(context.previous)
  if (!previous.success || previous.data.length === 0) return primary
  const path = previous.data
  if (
    primary.some(
      (row) => row.path.length === path.length && path.every((part, i) => row.path[i] === part),
    )
  )
    return primary
  const [other] = diagnose(issue(code, { kind, phase, path }))
  return other?.match === 'exact' ? [...primary, other] : primary
}

/** Restrict attribution to the synchronous interpreter of this document.
 * Commands may read more than one source and may run concurrently. */
export function located<T>(diagnose: Diagnose, interpret: () => T): T {
  try {
    return interpret()
  } catch (error) {
    if (error instanceof LocatedFailure && error.locations) throw error
    const problem = asIssue(error, 'validation', 'command.invalid')
    const locations = issueLocations(diagnose, problem)
    if (!locations.length) throw error
    if (error instanceof ObservedFailure) throw new ObservedFailure(problem, error.observed, locations)
    throw new LocatedFailure(problem, locations)
  }
}

function declarationText(
  content: string,
  file: string,
  format?: Source['inputFormat'],
  key = 'file',
  editing = false,
) {
  const syntax =
    file === '-'
      ? (format ?? (/^[\s\uFEFF]*[\[{]/.test(content) ? 'json' : 'yaml'))
      : /\.json$/i.test(file)
        ? 'json'
        : /\.ya?ml$/i.test(file)
          ? 'yaml'
          : undefined
  if (!syntax) reject('input.format', ['arguments', key], 'JSON 또는 YAML 문서가 필요합니다.', { file })
  if (!editing && !content.trim())
    reject('input.empty', ['arguments', key], '입력이 비어 있습니다.', { file })
  return { name: file, format: syntax, text: content }
}
export async function readDeclarationText(
  env: Environment,
  args: Source,
  options?: { editing: boolean },
) {
  const file = inputPath(args)
  return declarationText(await readText(env, file), file, args.inputFormat, 'file', options?.editing)
}
export function documentSource(
  content: string,
  file: string,
  format?: Source['inputFormat'],
  key = 'file',
) {
  const { format: syntax } = declarationText(content, file, format, key)
  const source = declarationSource(content, syntax, file)
  const doc = source.read()
  if (!doc.ok)
    throw new LocatedFailure(
      issue('input.syntax', {
        kind: 'rejection',
        phase: 'validation',
        path: ['arguments', key],
        message: '완전한 JSON 또는 YAML 문서가 필요합니다.',
        context: { file, syntax },
        cause: doc.error,
      }),
      source.diagnose(doc.error),
    )
  return {
    value: doc.value,
    span: source.span,
    trace: source.trace,
    diagnose: source.diagnose,
    diagnoseWith: source.diagnoseWith,
    interpret: <T>(read: (value: unknown) => T) => located(source.diagnose, () => read(doc.value)),
  }
}

export type SourceDocument = ReturnType<typeof documentSource>

// A generated member can move as its enclosing declarations are assembled.
// Keep the engine's lazy projection and change only the outer call address.
// declarationSource catches invalid host projections and preserves the issue.
type ProjectPath = Parameters<SourceDocument['trace']>[3]
export function relocateProjection(
  project: ProjectPath,
  origin: SourcePath,
  target: SourcePath,
): ProjectPath {
  return project && ((path) => [...target, ...project(path).slice(origin.length)])
}

export function decode(content: string, file: string, format?: Source['inputFormat']) {
  return documentSource(content, file, format).value
}

export function structuredArgument(raw: string, key: string) {
  return documentSource(raw, '-', 'json', key).value
}

export async function readText(env: Environment, file: string) {
  checkCancelled(env.signal)
  try {
    const content =
      file === '-'
        ? await (env.stdin?.() ??
            reject('input.stdin', ['arguments', 'stdin'], '표준 입력을 사용할 수 없습니다.'))
        : await env.read(file)
    checkCancelled(env.signal)
    return content
  } catch (error) {
    if (error instanceof EngineFault) throw error
    throw new EngineFault(
      issue('input.read', {
        phase: 'validation',
        path: ['arguments', 'file'],
        context: { file },
        cause: asIssue(error, 'validation', 'file.read'),
      }),
    )
  }
}
export async function readSource(env: Environment, args: Source) {
  const file = inputPath(args)
  return documentSource(await readText(env, file), file, args.inputFormat)
}
export async function readDocument(env: Environment, args: Source) {
  return (await readSource(env, args)).value
}
async function auxiliaryContent(env: Environment, file: string, key: string) {
  if (file === '-') reject('input.conflict', ['arguments', key], '보조 입력에는 파일 경로를 사용하세요.')
  try {
    return await readText(env, file)
  } catch (error) {
    if (!(error instanceof EngineFault) || error instanceof LocatedFailure) throw error
    throw new EngineFault({ ...error.data, path: ['arguments', key] })
  }
}
export async function auxiliarySource(env: Environment, file: string, key: string) {
  return documentSource(await auxiliaryContent(env, file, key), file, undefined, key)
}
export async function readOperandText(env: Environment, file: string, key: string) {
  const content = file === '-' ? await readText(env, file) : await auxiliaryContent(env, file, key)
  return declarationText(content, file, undefined, key, true)
}
export async function readOperand(env: Environment, file: string, key: string) {
  return file === '-'
    ? documentSource(await readText(env, file), file, undefined, key)
    : auxiliarySource(env, file, key)
}

export async function readAuxiliary(env: Environment, file: string, key: string) {
  return (await auxiliarySource(env, file, key)).value
}
