import {
  bindEnvironment,
  failure,
  identifier,
  parse,
  reject,
  checkCancelled,
  type Environment,
  type Response,
  type VersionedFiles,
} from './protocol.js'
import { parseArguments } from './conditions.js'
import { stdinArgument } from './options.js'
import { parseCommand, requestIdOf } from './wire.js'
import type { Operation, Registry } from './registry.js'

export function readOnlyPermissions(env: Environment) {
  return env.permissions.filter((permission) =>
    ['read', 'filesystem', 'execute', 'preview'].includes(permission),
  )
}

/** A handler receives the host's granted capabilities. A read or preview can
 * use document hashes and checks but can never publish through the command port. */
function scopedEnvironment(
  host: Environment,
  op: Operation,
  preview: boolean,
  output?: string,
): Environment {
  const bound = bindEnvironment(host)
  const env =
    op.effect === 'execute' && !preview && host.permissions.includes('execute')
      ? bound
      : { ...bound, trialPool: undefined }
  function denied(permission: string): never {
    reject('permission.denied', ['permissions'], '명령에서 사용할 수 없는 호스트 기능입니다.', {
      permission,
    })
  }
  if (!host.permissions.includes('filesystem')) {
    return {
      ...env,
      read: async () => denied('filesystem'),
      readBinary: undefined,
      readChunks: undefined,
      listFiles: undefined,
      subscribeFile: undefined,
      documents: undefined,
      binaryFiles: undefined,
    }
  }
  function readOnly<T, R>(storage?: VersionedFiles<T, R>): VersionedFiles<T, R> | undefined {
    return (
      storage && {
        revision: storage.revision.bind(storage),
        check: storage.check.bind(storage),
        commit: async () => denied('edit'),
      }
    )
  }
  const edit = !preview && op.effect === 'edit'
  const canSave = edit || (!preview && ['control', 'workspace'].includes(op.effect))
  return {
    ...env,
    documents:
      canSave || !host.documents
        ? host.documents
        : {
            ...readOnly(host.documents)!,
            snapshot: host.documents.snapshot?.bind(host.documents),
          },
    binaryFiles: edit
      ? host.binaryFiles
      : !preview && output && host.binaryFiles
        ? {
            ...readOnly(host.binaryFiles)!,
            commit: (path, ...args) =>
              path === output ? host.binaryFiles!.commit(path, ...args) : denied('edit'),
          }
        : readOnly(host.binaryFiles),
  }
}

async function resolve(raw: unknown, env: Environment, registry: Registry) {
  checkCancelled(env.signal)
  const command = parseCommand(raw)
  const { context, resource: target } = command
  const { resource, op } = registry.resolve(command.verb, target.kind)
  target.kind = resource.kind
  if (context.project !== env.project)
    reject('context.project', ['context', 'project'], '실행 환경의 프로젝트와 일치하지 않습니다.')
  if (context.session && !op.session)
    reject('context.session', ['context', 'session'], '이 명령에서는 세션을 지정할 수 없습니다.')
  if (op.session === 'required' && !context.session)
    reject('context.session', ['context', 'session'], '세션 ID를 지정하세요.')
  if (context.expectedRevision && !op.revision)
    reject('context.revision', ['context', 'expectedRevision'], '기준 버전을 지원하지 않는 명령입니다.')
  if (!op.id && target.id !== undefined)
    reject('identifier.unexpected', ['resource', 'id'], '식별자가 필요 없는 명령입니다.')
  if (op.id === 'required' || target.id !== undefined)
    parse(op.identifier ?? resource.identifier ?? identifier, target.id, ['resource', 'id'])
  const base =
    command.arguments.dryRun === true && op.previewPermissions ? op.previewPermissions : op.permissions
  const grants = new Set(base)
  for (const [argument, extra] of Object.entries(op.argumentPermissions ?? {})) {
    if (Object.hasOwn(command.arguments, argument))
      for (const permission of extra) grants.add(permission)
  }
  const permissions = [...grants]
  for (const permission of permissions) {
    if (!env.permissions.includes(permission))
      reject('permission.denied', ['permissions'], '명령을 실행할 권한이 없습니다.', { permission })
  }
  stdinArgument(op, command.arguments)
  await env.checkProject?.()
  checkCancelled(env.signal)

  return { command, op, permissions }
}

// A structural check uses the same resolver as dispatch. It cannot read the
// subject document, test its revision or call the operation handler.
export async function preflight(raw: unknown, env: Environment, registry: Registry) {
  const { command, op, permissions } = await resolve(raw, env, registry)
  parseArguments(op.args, command.arguments)
  return { valid: true, command, effect: op.effect, permissions }
}

// Both adapters dispatch through this boundary. A transport that owns the
// original text can attach ranges before an exception becomes a wire result.
export async function dispatch(raw: unknown, env: Environment, registry: Registry): Promise<Response> {
  const { command, op } = await resolve(raw, env, registry)
  // Execution gets a single binary target only when an explicit option required edit permission.
  const output =
    op.effect === 'execute' &&
    op.argumentPermissions?.output?.includes('edit') &&
    typeof command.arguments.output === 'string'
      ? command.arguments.output
      : undefined
  const scoped = scopedEnvironment(env, op, command.arguments.dryRun === true, output)
  const value = await op.invoke({ command, env: scoped, registry })
  return { protocolVersion: '1', requestId: command.requestId, ok: true, value }
}

export async function execute(raw: unknown, env: Environment, registry: Registry): Promise<Response> {
  let id: string | null = null
  try {
    id = requestIdOf(raw)
    return await dispatch(raw, env, registry)
  } catch (error) {
    return failure(error, id)
  }
}
