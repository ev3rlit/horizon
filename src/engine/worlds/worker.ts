import { attempt, EngineFault, issue } from '../result.js'
import { compileWorlds, type WorldPlan } from './index.js'
import type { JobMessage, WorkerReply } from './pool.js'
import type { WorldSnapshot } from './snapshot.js'
import { pack } from './transfer.js'

export function evaluator(thread: number) {
  let plan: WorldPlan | undefined, previous: WorldSnapshot | undefined
  return ({ ir, saved, replay }: JobMessage): WorkerReply =>
    attempt(() => {
      const start = performance.now()
      if (ir) {
        plan = compileWorlds(ir)
        previous = undefined
      }
      if (saved) previous = saved
      if (!plan || !previous) throw new EngineFault(issue('world.workerMissing'))
      const local = plan.create()
      try {
        const result = pack(local.replay(previous, replay))
        return { result, thread, computeMs: performance.now() - start }
      } finally {
        local.close()
      }
    })
}
