import { z } from 'zod'
import {
  compileNetworkResult,
  inspectRoom,
  ok,
  roomSchema,
  type NetworkPlan,
  type Room,
  type RoomState,
  type RoomSummary,
  type SaveStore,
} from './core.js'
import { documents, expectRevision, publishDocument } from './documents.js'
import { documentSource, readText } from './input.js'
import { checkCancelled, identifier, reject, unwrap, type Environment } from './protocol.js'
import type { Call } from './registry.js'

const { slot, revision } = roomSchema.shape
const count = z.int().nonnegative()
export const roomSummary = z.strictObject({
  slot,
  revision,
  peers: count,
  receipts: count,
  pending: count,
}) satisfies z.ZodType<RoomSummary>
export const inspection = z.strictObject({
  room: roomSummary,
  time: z.number(),
  entities: count,
  rules: count,
  outputs: count,
  recovered: count,
})
export const change = z.strictObject({
  room: roomSummary,
  time: z.number(),
  revision: identifier,
  applied: z.boolean(),
})
export const dryRun = z.boolean().describe('Preview one room write without publishing').optional()
export const control = {
  id: 'required',
  effect: 'control',
  permissions: ['read', 'filesystem', 'execute', 'control'],
  previewPermissions: ['read', 'filesystem', 'execute', 'preview'],
} as const

const prefix = '.everlight.room.',
  suffix = '.json'
const filename = (name: string) => prefix + slot.parse(name) + suffix
export async function listRooms({ env }: { env: Environment }) {
  if (!env.listFiles)
    reject('storage.unavailable', ['context', 'project'], '방 목록을 제공하는 호스트가 필요합니다.')
  return (await env.listFiles())
    .filter((f) => f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, -suffix.length))
    .filter((id) => slot.safeParse(id).success)
    .sort()
}

export async function loadRoom(env: Environment, name: string) {
  const file = filename(name)
  const text = await readText(env, file)
  const source = documentSource(text, file)
  const { state, info } = source.interpret((raw) => {
    const info = unwrap(inspectRoom(raw))
    if (info.room.slot !== name)
      reject('room.identity', ['slot'], '방 이름과 저장 파일의 슬롯이 일치하지 않습니다.', { name })
    return { state: roomSchema.parse(raw), info }
  })
  return { state, info, text, source, revision: documents(env).revision(text) }
}
type Saved = Awaited<ReturnType<typeof loadRoom>>
type Initial = Parameters<ReturnType<NetworkPlan['rooms']>['create']>[1]

/** Resuming claims a new host generation. Stage that write and all subsequent
 * engine writes privately, including the exact text produced by the engine.
 * Only the final validated document may be published by the command. */
async function stage(
  env: Environment,
  name: string,
  plan: NetworkPlan,
  base?: Saved,
  initial?: Initial,
) {
  let entry = base ? { revision: base.state.revision, text: base.text } : null
  const key = 'network/rooms/' + name
  const store: SaveStore = {
    read(address) {
      checkCancelled(env.signal)
      if (address !== key) reject('room.identity', ['slot'], '저장 키가 다릅니다.')
      return ok(entry)
    },
    write(address, expected, text) {
      checkCancelled(env.signal)
      if (address !== key || (entry?.revision ?? 0) !== expected)
        reject('save.conflict', ['revision'], '방의 저장 번호가 다릅니다.')
      entry = { revision: expected + 1, text }
      return ok(entry.revision)
    },
  }
  const rooms = plan.rooms(store)
  const room = unwrap(await (base ? rooms.resume(name) : rooms.create(name, initial)))
  async function publish<T extends z.ZodType>(preview: boolean, schema: T, extra: object) {
    checkCancelled(env.signal)
    if (!entry || entry.revision !== room.revision)
      reject('save.receipt', ['revision'], '저장 번호를 확인할 수 없습니다.')
    const { text } = entry
    const { room: summary, time } = unwrap(inspectRoom(JSON.parse(text)))
    const storage = documents(env)
    const result = schema.parse({
      ...extra,
      room: summary,
      time,
      revision: storage.revision(text),
      applied: !preview,
    })
    await publishDocument(storage, filename(name), base?.revision ?? null, text, !preview)
    return result
  }
  return { room, publish }
}

export async function createRoom(
  { command, env }: Call,
  plan: NetworkPlan,
  initial: Initial,
  preview = false,
) {
  const { room, publish } = await stage(env, command.resource.id!, plan, undefined, initial)
  try {
    return await publish(preview, change, {})
  } finally {
    await room.close()
  }
}

export async function reopenRoom(env: Environment, base: Saved) {
  const { state } = base
  const plan = unwrap(compileNetworkResult({ ...state.policy, game: state.snapshot.game }))
  return stage(env, state.slot, plan, base)
}

export async function changeRoom<T extends z.ZodType>(
  { env, command }: Call,
  preview: boolean | undefined,
  schema: T,
  perform: (room: Room, previous: RoomState) => Promise<object | undefined>,
) {
  const base = await loadRoom(env, command.resource.id!)
  expectRevision(command.context.expectedRevision, base.revision, !preview)
  const { room, publish } = await reopenRoom(env, base)
  try {
    const extra = await perform(room, base.state)
    if (extra === undefined)
      return schema.parse({
        room: base.info.room,
        time: base.info.time,
        revision: base.revision,
        applied: false,
      })
    return await publish(!!preview, schema, extra)
  } finally {
    await room.close()
  }
}
