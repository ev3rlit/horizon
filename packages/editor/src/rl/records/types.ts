import type { TrainerEvent } from './trainer'
import type { JourneyEvent } from '../../../../../examples/spellimals/learning/task'

export type Token = { slot: string; generation: number; episode: number; decision: number }
export type DecisionRow = Token & {
  key: string
  sessionRef: string
  request: number
  worker?: number
  event: JourneyEvent
  before?: JourneyEvent
  line: number
  startByte: number
  endByte: number
}
export type Comparison = {
  probes: {
    index: number
    matchingKeys?: string[]
    seed: number
    round: number
    before: number
    after: number
    beforeLabel: string
    afterLabel: string
  }[]
  changed: number
  modelVerified: boolean
  scores: { label: string; wins: number; draws: number; losses: number; total: number; reward: number }[]
  fork: { actions: number[]; reward: number }[]
}
export type Issue = { file: string; line?: number; message: string }
export type Check = { label: string; status: string }
export type Report = {
  runId: string
  task: string
  status: string
  fields: string[]
  seats: { name: string; actions: number }[]
  rows: DecisionRow[]
  issues: Issue[]
  checks: Check[]
  counts: {
    steps: number
    preparations: number
    terminals: number
    tails: number
    attempts: number
    recoveries: number
  }
  comparison: Comparison
  trainer: TrainerEvent[]
}
export type ArenaRow = {
  start: number
  end: number
  seats: { name: string; mask: boolean[]; action?: number }[]
  observation: number[]
  reward: number
  reason: string
}
export type Options = {
  replay?: boolean
  live?: boolean
  sourceRef?: string
  attemptId?: string
  hostId?: string
}
