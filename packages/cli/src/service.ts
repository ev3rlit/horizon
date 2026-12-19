import {
  commandSchema,
  failure,
  identifier,
  parse,
  reject,
  checkCancelled,
  type Environment,
  type Response,
} from './protocol.js'
import type { Registry } from './registry.js'

async function resolve(raw: unknown, env: Environment, registry: Registry) {
  checkCancelled(env.signal)
  const command = commandSchema.parse(raw)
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
    parse(resource.identifier ?? identifier, target.id, ['resource', 'id'])
  const permissions =
    command.arguments.dryRun === true && op.previewPermissions ? op.previewPermissions : op.permissions
  for (const permission of permissions) {
    if (!env.permissions.includes(permission))
      reject('permission.denied', ['permissions'], '명령을 실행할 권한이 없습니다.', { permission })
  }
  await env.checkProject?.()
  checkCancelled(env.signal)

  return { command, op, permissions }
}

// A structural check uses the same resolver as dispatch. It cannot read the
// subject document, test its revision or call the operation handler.
export async function preflight(raw: unknown, env: Environment, registry: Registry) {
  const { command, op, permissions } = await resolve(raw, env, registry)
  parse(op.args, command.arguments, ['arguments'])
  return { valid: true, command, effect: op.effect, permissions }
}

export async function execute(raw: unknown, env: Environment, registry: Registry): Promise<Response> {
  const id = identifier.safeParse(
    raw && typeof raw === 'object' && 'requestId' in raw ? raw.requestId : null,
  )
  try {
    const { command, op } = await resolve(raw, env, registry)
    const value = await op.invoke({ command, env, registry })
    return { protocolVersion: '1', requestId: command.requestId, ok: true, value }
  } catch (error) {
    return failure(error, id.success ? id.data : null)
  }
}
