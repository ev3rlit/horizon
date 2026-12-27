// A committed transition. Identity is scoped to its run, attempt and source version.
// Observations and permitted actions describe the input to this step. Reward follows it.
export type Step = {
  key: string
  sessionRef: string
  slot: string
  generation: number
  episode: number
  decision: number
  reward: number
  terminal: boolean
  reason?: string
  worker?: number
  ticks?: number
  observation?: number[]
  agents?: { name: string; action?: number; mask?: boolean[] }[]
}
export type MetricSample = { step: number; values: Record<string, number> }
export type Checkpoint = { id: string; step: number; label?: string }
export type TrainingHistory = {
  steps: Step[]
  elapsedMs?: number
  metrics?: MetricSample[]
  checkpoints?: Checkpoint[]
  buffered?: number
  updates?: number
}
