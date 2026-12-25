import { freeze } from '../declarations.js'
import { asIssue, attempt, causedBy, EngineFault, issue } from '../result.js'
import { timeUnit } from '../composition/schema.js'
import { ticks } from '../composition/plan.js'
import type { Cell } from './session.js'

export type StreamSummary = {
  chunks: number
  inline: number
  bodies: number
  deferred: { chunk: string; asset: string }[]
}

/** Inspect each local game once in declaration order. Do not focus, create
 * save slots, or let external assets request a host capability. */
export function inspectCells(cells: readonly Cell[], through?: number) {
  return attempt(
    () => {
      const streaming: StreamSummary = { chunks: cells.length, inline: 0, bodies: 0, deferred: [] }
      let entities = 0,
        rules = 0,
        outputs = 0,
        recovered = 0
      const time = through === undefined ? 0 : ticks(timeUnit.parse(through)) / 1e6
      for (const { chunk, plan, index } of cells) {
        streaming.bodies += chunk.bodies?.length ?? 0
        if ('kind' in chunk.source) {
          streaming.deferred.push({ chunk: chunk.id, asset: chunk.source.id })
          continue
        }
        if (!plan)
          throw new EngineFault(issue('stream.plan', { kind: 'invariant', path: ['chunks', index] }))
        streaming.inline++
        entities += plan.ir.entities.length
        rules += plan.graph.rules.length
        if (through === undefined) continue
        try {
          plan.checkDuration(time)
          const run = plan.prepare({
            onEmit: () => outputs++,
            onError: (_, handling) => {
              if (handling === 'handled') recovered++
            },
          })
          try {
            run.advanceTo(time)
          } finally {
            run.dispose()
          }
        } catch (problem) {
          const cause = asIssue(problem)
          throw new EngineFault(
            causedBy(
              issue('stream.unhandled', {
                kind: cause.kind,
                phase: cause.phase,
                path: ['chunks', index, 'source'],
                context: { chunk: chunk.id },
                message: '구역 ' + chunk.id + '의 실행이 중단됐습니다.',
              }),
              cause,
            ),
          )
        }
      }
      return freeze({
        streaming,
        entities,
        rules,
        outputs,
        recovered,
        time: streaming.inline ? time : 0,
      })
    },
    'validation',
    'stream.inspect',
  )
}
