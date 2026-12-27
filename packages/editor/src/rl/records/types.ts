import type { TrainingHistory } from '../platform/types'
import type { TrainerEvent } from './trainer'
import type { DecisionRow, Comparison } from './spellimals'
export type { DecisionRow, Comparison } from './spellimals'

export type Token = { slot: string; generation: number; episode: number; decision: number }
export type Issue = { file: string; line?: number; message: string }
export type Check = { label: string; status: string }
export type Report = {
  training?: TrainingHistory
  adapter?: 'spellimals'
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
