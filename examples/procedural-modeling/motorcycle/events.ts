import { compileExecution, type Scope } from 'everlight-engine/execution'
import { ok, err, type Result } from 'everlight-engine/result'
import type { Part, Report, Run } from 'everlight-engine/progressive'

/** Schedule permits on the engine clock. Mutation remains with the bound owner. */
export function onAssemblyEvent<T extends Part, P>(run: Run<T, P>, scope: Scope) {
  const clock = 'author'
  const source = ['step']
  const plan = compileExecution(
    {
      version: 1,
      maps: {},
      sources: { step: { clock, contract: 'advance' } },
      root: {
        kind: 'group',
        id: 'root',
        pause: 'inherit',
        inputs: { step: { port: 'step' } },
        outputs: {},
        children: [
          {
            kind: 'unit',
            id: 'advance',
            work: 'next',
            clock,
            when: { kind: 'event', from: { port: 'step' } },
            reads: {},
          },
        ],
      },
    },
    {
      contracts: { advance: 'event' },
      work: { next: { executor: 'cpu', inputs: {}, outputs: {}, writes: [], effects: [] } },
    },
  )
  if (!plan.ok) return plan
  const session = plan.value.open({
    scope,
    sources: { step: { scope, source } },
    initial: {},
    authorize: () => ok({}),
    prepare: () => ({ status: 'ready', outputs: [] }),
    commit: () => ({ status: 'committed', warnings: [] }),
    discard() {},
  })
  if (!session.ok) return session
  const scheduler = session.value
  return ok({
    async send(
      seq: number,
      through: number,
      events: readonly { at: number; revision: number }[],
    ): Promise<Result<Report[]>> {
      const tick = scheduler.advance({
        scope,
        clock,
        through,
        seq,
        cuts: {},
        inputs: events.map((event) => ({ ...event, scope, source, clock })),
      })
      if (!tick.ok) return tick
      const steps: Report[] = []
      for (const { turn, receipt } of tick.value.notices) {
        if (receipt.status !== 'committed') return err(receipt.error)
        for (const job of turn) {
          if (job.work !== 'next' || run.read().state !== 'ready') continue
          const step = await run.send({ kind: 'next' })
          if (!step.ok) return step
          steps.push(step.value)
        }
      }
      return ok(steps)
    },
    dispose() {
      scheduler.dispose()
    },
  })
}
