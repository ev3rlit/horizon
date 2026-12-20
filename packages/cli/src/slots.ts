import { z } from 'zod'
import {
  EngineFault,
  issue,
  ok,
  readSave,
  restoreGame,
  saveSchema,
  type EngineIssue,
  type SaveStore,
} from './core.js'
import { inspectSession, reference } from './checkpoints.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { documents, publishDocument } from './documents.js'
import { documentSource, readText, source } from './input.js'
import { sessionRef } from './journal.js'
import { play, atOrTick, timeline } from './program.js'
import { checkCancelled, identifier, reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { inspection, inspectSave, policyFrom, saveInfo } from './saves.js'

const { id, slot } = saveSchema.shape
const prefix = (game: string) => '.everlight.save.' + id.parse(game) + '.'
const suffix = '.json'
const storeKey = z.tuple([id, slot])
function address(key: string) {
  const [game, name] = storeKey.parse(key.split('/'))
  return { game, name, file: prefix(game) + name + suffix }
}
async function names(env: Environment, game: string) {
  const head = prefix(game)
  if (!env.listFiles)
    reject('storage.unavailable', ['context', 'project'], '슬롯 목록을 제공하는 호스트가 필요합니다.')
  return (await env.listFiles())
    .filter((file) => file.startsWith(head) && file.endsWith(suffix))
    .map((file) => file.slice(head.length, -suffix.length))
    .filter((name) => slot.safeParse(name).success)
    .sort()
}
function expectedRevision(raw = '0') {
  const value = Number(raw)
  if (!/^(0|[1-9][0-9]*)$/.test(raw) || !Number.isSafeInteger(value) || value >= Number.MAX_SAFE_INTEGER)
    reject(
      'save.revision',
      ['context', 'expectedRevision'],
      '저장 번호는 0부터 시작하는 안전한 정수여야 합니다.',
    )
  return value
}
function conflict(expected: number, cause?: EngineIssue): never {
  throw new EngineFault(
    issue('save.conflict', {
      kind: 'rejection',
      phase: 'effect',
      path: ['context', 'expectedRevision'],
      context: { expected, committed: false },
      ...(cause && { cause }),
    }),
  )
}

/** A private adapter for one command and key. A successful load pins the exact
 * document. The engine's numeric revision and the file CAS must both match. */
function slotStore(env: Environment, dryRun = false): SaveStore {
  let base: { key: string; text: string; revision: number } | undefined
  return {
    async read(key, signal) {
      checkCancelled(signal)
      const { game, name, file } = address(key)
      if (!(await names(env, game)).includes(name)) return ok(null)
      const text = await readText(env, file)
      const { revision } = documentSource(text, file).interpret(readSave)
      base = { key, text, revision }
      return ok({ text, revision })
    },
    async write(key, expected, text, signal) {
      checkCancelled(signal)
      if ((base?.revision ?? 0) !== expected || (base && base.key !== key)) conflict(expected)
      const storage = documents(env)
      const { file } = address(key)
      const token = base ? storage.revision(base.text) : null
      try {
        await publishDocument(storage, file, token, text, !dryRun)
      } catch (error) {
        if (error instanceof EngineFault && error.data.code === 'revision.conflict')
          conflict(expected, error.data)
        throw error
      }
      return ok(expected + 1)
    },
  }
}
const receipt = saveInfo.extend({ source: sessionRef, applied: z.boolean() })
export const slots: Resource = {
  kind: 'slot',
  aliases: ['slots'],
  summary: 'Versioned game saves in the active project',
  identifier: slot,
  async identifiers({ env, file }) {
    if (!file || file === '-') return []
    return names(env, (await policyFrom(env, { file })).ir.id)
  },
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List local slot names for the game in a persistence policy',
      args: z.strictObject({ ...source }),
      result: z.strictObject({ id, slots: z.array(slot) }),
      async run({ env }, args) {
        const { ir } = await policyFrom(env, args)
        return { id: ir.id, slots: await names(env, ir.id) }
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      id: 'required',
      summary: 'Load a slot under its policy and advance a detached game',
      args: z.strictObject({ ...source, ...timeline, trace: play.trace }),
      conditions: [atOrTick],
      result: inspection,
      async run({ command, env }, args) {
        const policy = await policyFrom(env, args, slotStore(env))
        return inspectSave(unwrap(await policy.load(command.resource.id!, env.signal)), args)
      },
    }),
    operation({
      ...runFile,
      verb: 'export',
      id: 'required',
      summary: 'Read and migrate a portable save without changing its slot',
      args: z.strictObject({ ...source, passThrough }),
      result: saveSchema,
      async run({ command, env }, args) {
        const policy = await policyFrom(env, args, slotStore(env))
        const record = unwrap(await policy.load(command.resource.id!, env.signal))
        restoreGame(record.snapshot).dispose()
        return record
      },
    }),
    operation({
      verb: 'save',
      id: 'required',
      session: 'required',
      revision: true,
      summary: 'Create a slot or replace an expected numeric revision with a session checkpoint',
      effect: 'control',
      permissions: ['read', 'filesystem', 'execute', 'control'],
      previewPermissions: ['read', 'filesystem', 'execute', 'preview'],
      args: z.strictObject({
        ...source,
        sessionRevision: identifier
          .describe('Pin the source session independently of the slot revision')
          .optional(),
        dryRun: z.boolean().describe('Check the proposed write without publishing it').optional(),
      }),
      result: receipt,
      async run({ env, command }, args) {
        const expected = expectedRevision(command.context.expectedRevision)
        const target = command.resource.id!
        const policy = await policyFrom(env, args, slotStore(env, args.dryRun))
        const { id, gameVersion } = policy.ir
        const { snapshot, source } = await inspectSession(
          env,
          command.context.session!,
          (run, doc, revision) => {
            if (args.sessionRevision && revision !== args.sessionRevision)
              reject(
                'revision.conflict',
                ['arguments', 'sessionRevision'],
                '원본 세션이 변경되었습니다.',
                { expected: args.sessionRevision, current: revision },
              )
            return { snapshot: run.snapshot(), source: reference(doc, revision) }
          },
        )
        if (expected > 0) {
          const prior = await policy.load(target, env.signal)
          if (!prior.ok && prior.error.code === 'save.missing') conflict(expected, prior.error)
          const record = unwrap(prior)
          if (record.revision !== expected) conflict(expected)
          restoreGame(record.snapshot).dispose()
        }
        const result = receipt.parse({
          id,
          gameVersion,
          slot: target,
          revision: expected + 1,
          source,
          applied: !args.dryRun,
        })
        unwrap(await policy.save(target, { snapshot: () => snapshot }, expected, env.signal))
        return result
      },
    }),
  ],
}
