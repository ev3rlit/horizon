import { advanceFrequency, phaseAt } from '../chrono/frequency.js'
import { checkTree, sameData } from '../declarations.js'
import { readIssue } from '../result.js'
import type { BatchPlan } from './batch-plan.js'
import type { Outcome } from './batch-owner.js'
import { batchRequestRowSchema } from './batch-schema.js'
import { reject } from './schema.js'
import type { ExecutionRequest, Stamp } from './types.js'

export type Cursor = {
  seq: number
  attempt: number
  retry?: ExecutionRequest
  next: number | null
}

export function validateRequests(
  plan: BatchPlan,
  cursors: Cursor[],
  input: readonly ExecutionRequest[],
) {
  checkTree(input)
  if (!Array.isArray(input) || !input.length || input.length > cursors.length)
    reject('request', ['requests'])
  const seen = new Set<number>()
  return input.map((raw, ordinal) => {
    const path = ['requests', ordinal]
    const parsed = batchRequestRowSchema.safeParse(raw)
    if (!parsed.success) reject('request', [...path, ...parsed.error.issues[0].path.map(String)])
    const request = parsed.data
    const index = plan.ids.get(request.scope.id)
    if (index === undefined || seen.has(index)) reject('request', [...path, 'scope'])
    seen.add(index)
    if (!sameData(plan.source.sessions[index].scope, request.scope))
      reject('generation', [...path, 'scope'])
    const { retry, next, seq } = cursors[index]
    if (retry && !sameData(request, retry)) reject('pending', path)
    if (request.seq !== seq + 1) reject('request', [...path, 'seq'])
    if (request.through !== next) reject('request', [...path, 'through'])
    if (
      request.clock !== plan.clock ||
      request.inputs.length ||
      Object.keys(request.cuts).length ||
      (request.maxTurns ?? 1) !== 1
    )
      reject('request', path)
    return { index, ordinal, request }
  })
}

export function keys(value: unknown, names: string[]) {
  if (!value || typeof value !== 'object' || !sameData(Object.keys(value).sort(), names.toSorted()))
    reject('workerProtocol')
}

/** Check remote receipts against the linked order and each pinned selection before publication. */
export function nextCursor(
  plan: BatchPlan,
  cursor: Cursor,
  q: ExecutionRequest,
  outcome: Outcome,
): Cursor {
  const { row, next, lastSeq } = outcome
  const { scope, report, outputs } = row
  const { notices, pending, waiting, stopped } = report
  keys(row, ['scope', 'report', 'outputs'])
  keys(report, ['notices', 'pending', 'waiting', 'stopped'])
  if (
    !sameData(scope, q.scope) ||
    !Array.isArray(notices) ||
    notices.length !== 1 ||
    !sameData(pending, []) ||
    !sameData(waiting, []) ||
    typeof stopped !== 'boolean' ||
    !Array.isArray(outputs)
  )
    reject('workerProtocol')
  const notice = notices[0]
  keys(notice, ['turn', 'receipt', 'outputs'])
  const { turn, receipt } = notice
  const failed = receipt.status === 'failed'
  const { nodes } = plan
  if (
    !Array.isArray(turn) ||
    !turn.length ||
    turn.length > nodes.length ||
    (!failed && !stopped && turn.length !== nodes.length)
  )
    reject('workerProtocol')
  const { seq, clock, through: at } = q
  const expected: Stamp[] = []
  for (const [i, job] of turn.entries()) {
    const node = nodes[i]
    const { path } = node
    const ticket = { scope, clock, path, at, run: seq, attempt: cursor.attempt }
    const reads = Object.fromEntries(
      node.reads.map(({ name, port }) => [
        name,
        { scope, clock, at, revision: seq, source: [...port.producer!.path, port.name] },
      ]),
    )
    if (!sameData(job, { ticket, seq, work: node.unit.work, reason: 'frequency', reads }))
      reject('workerProtocol')
    for (const name of Object.keys(node.work.outputs).sort())
      expected.push({ scope, clock, at, revision: seq, source: [...path, name] })
  }
  if (failed) {
    keys(receipt, ['status', 'error', 'retry'])
    readIssue(receipt.error)
    if (
      stopped ||
      typeof receipt.retry !== 'boolean' ||
      lastSeq !== cursor.seq ||
      outputs.length ||
      !sameData(notice.outputs, []) ||
      next !== (receipt.retry ? at : null)
    )
      reject('workerProtocol')
    return { next, seq: cursor.seq, attempt: cursor.attempt + 1, ...(receipt.retry && { retry: q }) }
  }
  const rate = nodes[0].rate!
  const boundary = { due: at, phase: phaseAt(rate, at) }
  advanceFrequency(boundary, rate)
  if (
    !sameData(receipt, { status: 'committed', warnings: [] }) ||
    !sameData(notice.outputs, expected) ||
    (outputs.length && !nodes[turn.length - 1].work.effects.includes('publish')) ||
    lastSeq !== seq ||
    next !== (stopped ? null : boundary.due)
  )
    reject('workerProtocol')
  return { seq, next, attempt: 1 }
}
