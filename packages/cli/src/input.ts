import { z } from 'zod'
import { asIssue, declarationReader, EngineFault, issue } from './core.js'
import { checkCancelled, reject, text, type Environment } from './protocol.js'

const reader = declarationReader((value) => value)
export const source = {
  file: text.describe('JSON or YAML path, relative to the project (- for stdin)').optional(),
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

export function decode(content: string, file: string, format?: Source['inputFormat']) {
  const syntax =
    file === '-'
      ? (format ?? (/^[\s\uFEFF]*[\[{]/.test(content) ? 'json' : 'yaml'))
      : /\.json$/i.test(file)
        ? 'json'
        : /\.ya?ml$/i.test(file)
          ? 'yaml'
          : undefined
  if (!syntax)
    reject('input.format', ['arguments', 'file'], 'JSON 또는 YAML 문서가 필요합니다.', { file })
  if (!content.trim()) reject('input.empty', ['arguments', 'file'], '입력이 비어 있습니다.', { file })
  try {
    return reader[syntax](content)
  } catch (error) {
    reject(
      'input.syntax',
      ['arguments', 'file'],
      '완전한 JSON 또는 YAML 문서가 필요합니다.',
      { file, syntax },
      asIssue(error, 'validation', 'syntax.invalid'),
    )
  }
}

export function structuredArgument(raw: string, key: string) {
  try {
    return decode(raw, '-', 'json')
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    throw new EngineFault({ ...error.data, path: ['arguments', key] })
  }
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
export async function readDocument(env: Environment, args: Source) {
  const file = inputPath(args)
  return decode(await readText(env, file), file, args.inputFormat)
}
export async function readAuxiliary(env: Environment, file: string, key: string) {
  if (file === '-') reject('input.conflict', ['arguments', key], '보조 입력에는 파일 경로를 사용하세요.')
  try {
    return decode(await readText(env, file), file)
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    throw new EngineFault({ ...error.data, path: ['arguments', key] })
  }
}
