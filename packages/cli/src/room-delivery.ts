import { z } from 'zod'
import {
  errorSchema,
  networkActionSchema,
  networkCommandSchema,
  networkReceiptSchema,
  networkWriteSchema,
} from './core.js'
import { runFile } from './contracts.js'
import { readSource, source } from './input.js'
import { fieldRef } from './field-address.js'
import { localReplica, lostReplies } from './local-replica.js'
import { entityId } from './program.js'
import { ObservedFailure, parse, reject, unwrap } from './protocol.js'
import { operation } from './registry.js'
import { change, changeRoom, control, dryRun, loadRoom, reopenRoom } from './room-storage.js'

const peer = entityId.describe('Local replica sending or confirming the write')
const sent = change.extend({
  peer,
  request: networkWriteSchema,
  deliveries: z.int().positive(),
})
const accepted = sent.extend({ outcome: z.literal('accepted'), receipt: networkReceiptSchema })
const report = z.discriminatedUnion('outcome', [
  accepted,
  sent.extend({ outcome: z.literal('rejected'), receipt: networkReceiptSchema }),
  sent.extend({ outcome: z.literal('unconfirmed'), error: errorSchema }),
])
export const runDelivery = operation({
  ...control,
  revision: true,
  verb: 'run',
  summary: 'Submit one granted action or field input to a pinned local room',
  args: z.strictObject({
    peer,
    action: networkActionSchema.shape.id.optional(),
    field: networkCommandSchema.shape.field.optional(),
    value: networkActionSchema.shape.value.describe(
      'Granted action value (number or JSON object), or one number for a field',
    ),
    lostReplies,
    dryRun,
  }),
  result: accepted,
  async run(call, args) {
    const { action, field, value, peer } = args
    if (action && field)
      reject('input.conflict', ['arguments', 'field'], '행동과 필드 입력을 한 번에 보낼 수 없습니다.')
    if (!action && !field)
      reject('input.required', ['arguments', 'action'], '행동 ID 또는 필드 경로를 지정하세요.')
    if (field && value === undefined)
      reject('input.required', ['arguments', 'value'], '필드에 보낼 값을 지정하세요.')
    // Field commands stay numeric even if a granted action accepts a record.
    const fieldValue = field
      ? parse(networkCommandSchema.shape.value, value, ['arguments', 'value'])
      : undefined
    const task = { signal: call.env.signal }
    const result = await changeRoom(call, args.dryRun, report, async (room) => {
      const local = localReplica(room, peer)
      const { client, link } = local
      unwrap(await link.join(task))
      const request = action
        ? unwrap(client.act(action, value))
        : unwrap(client.command(fieldRef(field!), fieldValue!))
      local.begin(args.lostReplies)
      const reply = await link.send(request, task)
      const { deliveries } = local
      // Only a deliberately dropped receipt proves the host has processed a
      // write. Infrastructure errors without a receipt discard the whole stage.
      if (!reply.ok && reply.error.code === 'network.unavailable' && deliveries > 0)
        return { peer, request, deliveries, outcome: 'unconfirmed', error: reply.error }
      const receipt = unwrap(reply)
      return { peer, request, deliveries, receipt, outcome: receipt.result.ok ? 'accepted' : 'rejected' }
    })
    if (result.outcome === 'accepted') return result
    const error =
      result.outcome === 'unconfirmed'
        ? result.error
        : !result.receipt.result.ok
          ? result.receipt.result.error
          : reject('room.receipt', ['receipt', 'result'], '거부된 처리 결과가 필요합니다.')
    // A public denial is also a durable receipt. Mark the failed command
    // explicitly, and make the recovery action visible even in text mode.
    const hint = result.applied
      ? '방에 처리 기록이 저장되었습니다. 같은 프로젝트에서 확인하세요. everlight confirm room ' +
        result.room.slot +
        ' --peer ' +
        peer +
        ' --sequence ' +
        result.request.sequence
      : '미리보기여서 방을 변경하지 않았습니다.'
    throw new ObservedFailure(
      { ...error, message: [error.message, hint].filter(Boolean).join(' ') },
      result,
    )
  },
})

export const confirmDelivery = operation({
  ...runFile,
  id: 'required',
  verb: 'confirm',
  summary: 'Read the original peer receipt by sequence or exact saved write without sending it again',
  args: z.strictObject({
    ...source,
    peer,
    sequence: networkActionSchema.shape.sequence
      .describe('A retained sequence for this peer')
      .optional(),
  }),
  result: networkReceiptSchema,
  async run({ env, command }, args) {
    const { sequence, peer } = args
    if (sequence !== undefined && (args.file || args.stdin || args.inputFormat))
      reject('input.conflict', ['arguments', 'file'], '저장된 번호와 원본 입력 중 하나를 지정하세요.')
    const base = await loadRoom(env, command.resource.id!)
    const request =
      sequence === undefined
        ? (await readSource(env, args)).interpret(networkWriteSchema.parse)
        : base.state.history
            .find((item) => item.peer === peer)
            ?.deliveries.find((item) => item.command.sequence === sequence)?.command
    if (!request)
      reject(
        'room.request',
        ['arguments', 'sequence'],
        '보관된 번호가 없습니다. 원래 전송한 입력을 파일로 지정하세요.',
      )
    const { room } = await reopenRoom(env, base)
    try {
      const { link } = localReplica(room, peer)
      const task = { signal: env.signal }
      unwrap(await link.join(task))
      return unwrap(await link.confirm(request, task))
    } finally {
      await room.close()
    }
  },
})
