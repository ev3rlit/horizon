import type { Curve } from 'everlight-engine/curves'
export type MotionMarker = Readonly<{ id: string; at: number }>
export type MotionClip = Readonly<{
  duration: number
  channels: Readonly<Record<string, Curve>>
  markers: readonly MotionMarker[]
}>
export type EventPayload = Readonly<Record<string, string | number | boolean | null>>
export type MarkerRule = Readonly<{ marker: MotionMarker; payload: EventPayload }>
export type MotionCandidate = MotionMarker & Readonly<{ payload: EventPayload }>
