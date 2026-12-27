/** Capture raw host, renderer, compositor, file and allocation events on a shared monotonic time base.
 * @module
 */
export type Path = 'play' | 'pair' | 'seek' | 'capture'
export interface Meta {
  run?: string
  api: 'webgpu' | 'webgl2'
  path: Path
  rep: number
  deviceGeneration: number
  build: string
  source: string
  seed: number
}
export type Event = {
  seq: number
  frame: number
  view: string
  stamp: number
  phase:
    | 'start'
    | 'cold'
    | 'warm'
    | 'request'
    | 'cpu'
    | 'submit'
    | 'complete'
    | 'gpu'
    | 'display'
    | 'input'
    | 'inputDisplay'
    | 'verify'
    | 'read'
    | 'upload'
    | 'readback'
    | 'write'
    | 'alloc'
    | 'free'
    | 'end'
    | 'note'
  proof?: string
  frames?: number
  intervals?: readonly (readonly [number, number])[]
  submission?: number
  disjoint?: boolean
  exact?: boolean
  samples?: number
  bytes?: number
  id?: string
  device?: Readonly<Record<string, unknown>>
  size?: readonly number[]
  guestSize?: readonly number[]
  scene?: readonly [string, number]
  take?: readonly [string, number]
  fps?: number
  foreground?: boolean
  scale?: number
  fresh?: boolean
  hardware?: boolean
  quality?: boolean
  completeBytes?: boolean
  [key: string]: unknown
}
export type Row = Required<Meta> & Event

/** Emit raw observations only. Queue submission is never used to infer presentation, completion or quality. */
export function collector(meta: Meta) {
  const header = { ...meta, run: meta.run ?? crypto.randomUUID() }
  const log: Row[] = []
  /** Preserve supplied timestamps; externally collected compositor events may arrive out of order. */
  function tick(event: Event) {
    const row = structuredClone({ ...header, ...event })
    log.push(row)
  }
  /** Return a detached observation set for independent offline analysis. */
  function rows() {
    return structuredClone(log)
  }
  /** Export newline-delimited records. Invalid numeric values become null and are rejected by the reader. */
  function jsonl() {
    return log.map((r) => JSON.stringify(r)).join('\n') + (log.length ? '\n' : '')
  }
  return Object.freeze({ tick, rows, jsonl })
}
