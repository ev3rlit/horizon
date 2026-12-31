/** Scoped recurrent inference with pure numeric kernels and an explicit WorldRuntime adapter. @module */
import { worldAdapter } from './world.js'
export type {
  AsyncProvider,
  PolicyInstall,
  PolicyBinding,
  PolicyDecision,
  PolicyClock,
} from './world.js'
import {
  define,
  observe,
  infer,
  project,
  accept,
  recurrent,
  prepare,
  type Policy,
  type Observation,
  type Memory,
  type Provider,
} from './kernels.js'
export type { Memory, Observation, Policy, Provider } from './kernels.js'
const kernels = { define, prepare, project, infer, accept }
export type PolicyKernels = typeof kernels
export const policy = {
  /** Bind a cancellable provider to a world entity. The host owns time, stepping and recording. */
  connect: worldAdapter(kernels),
  /** Validate the model revision, tensor dimensions, limits and response deadline. */
  define,
  /** Restrict an observation to a unique ordered subset of visible components. */
  observe,
  /** Validate dimensions and isolate recurrent memory by world, entity and generation. */
  infer,
  /** Clamp actions to the approved ranges and retain the rejected component. */
  project,
  /** Match a provider completion against its originating observation and deadline. */
  accept,
  /** Construct a fixed recurrent ReLU network with a linear action head. */
  recurrent,
  /** Replay ordered observations with independent hidden state per episode. */
  rollout(p: Policy, provider: Provider, episodes: readonly (readonly Observation[])[]) {
    return episodes.map((samples) => {
      let before: Memory | undefined
      return samples.map((o) => {
        const result = infer(p, provider, o, before)
        before = result.next
        return result
      })
    })
  },
  /** Count accepted samples and actuator saturations across episodes. */
  evaluate(episodes: readonly (readonly ReturnType<typeof infer>[])[]) {
    const rows = episodes.flat()
    return {
      episodes: episodes.length,
      samples: rows.length,
      saturated: rows.filter((r) => r.loss.some((x) => x !== 0)).length,
    }
  },
  /** Use bounded rule controls if the inference provider fails validation. */
  fallback(p: Policy, provider: Provider, o: Observation, rule: readonly number[], before?: Memory) {
    try {
      return { kind: 'policy' as const, ...infer(p, provider, o, before) }
    } catch (e) {
      return {
        kind: 'rule' as const,
        ...project(rule, p.limits),
        reason: e instanceof Error ? e.message : 'policy.failed',
      }
    }
  },
}
