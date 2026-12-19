import { declarationWriter } from './core.js'
import { documentSource, readText } from './input.js'
import { reject, unwrap, type Documents, type Environment } from './protocol.js'

export function documents(env: Environment) {
  return (
    env.documents ??
    reject('storage.unavailable', ['context', 'project'], '버전 관리 저장소가 연결되지 않았습니다.')
  )
}

export function publishDocument(
  store: Documents,
  file: string,
  expected: string | null,
  next: string,
  apply: boolean,
) {
  return apply ? store.commit(file, expected, next) : store.check(file, expected, next)
}

export function expectRevision(expected: string | undefined, current: string, required: boolean) {
  if (required && !expected)
    reject('revision.required', ['context', 'expectedRevision'], '계획의 기준 버전을 지정하세요.', {
      current,
    })
  if (expected && expected !== current)
    reject(
      'revision.conflict',
      ['context', 'expectedRevision'],
      '기준 버전과 현재 파일이 일치하지 않습니다.',
      { expected, current },
    )
}
export async function revisionedSource(env: Environment, file: string) {
  if (file === '-') reject('input.file', ['arguments', 'file'], '변경 대상은 일반 파일이어야 합니다.')
  const content = await readText(env, file)
  return { ...documentSource(content, file), revision: documents(env).revision(content) }
}
export async function document<T>(env: Environment, file: string, parse: (input: unknown) => T) {
  const input = await revisionedSource(env, file)
  return { file, revision: input.revision, value: input.interpret(parse) }
}
export function encode(file: string, value: unknown) {
  if (/\.ya?ml$/i.test(file)) return unwrap(declarationWriter('yaml')(value))
  if (/\.json$/i.test(file)) return unwrap(declarationWriter('json')(value))
  return reject('input.format', ['arguments', 'file'], 'JSON 또는 YAML 파일을 지정하세요.', { file })
}
export const preview = { effect: 'preview', permissions: ['read', 'filesystem', 'preview'] } as const
export const edit = {
  effect: 'edit',
  permissions: ['read', 'filesystem', 'edit'],
  previewPermissions: preview.permissions,
  revision: true,
} as const
