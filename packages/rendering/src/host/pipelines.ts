import type { Device, DevicePipeline, PipelineDescription } from '../device/types'

/** Pipelines by program and state. Views with equal passes share them. */
export type PipelineCache = Readonly<{
  /** Compiles a pipeline, or adds a user to one that exists. */
  acquire(description: PipelineDescription): Promise<DevicePipeline>
  release(description: PipelineDescription): void
  statistics(): Readonly<{ hits: number; misses: number; live: number; milliseconds: number }>
  clear(): void
}>
type Entry = { users: number; promise: Promise<DevicePipeline>; pipeline: DevicePipeline | null }

const keyOf = ({ program, ...state }: PipelineDescription) => `${program.key} ${JSON.stringify(state)}`

/** Creates the pipeline cache of one device. */
export function createPipelineCache(device: Device): PipelineCache {
  const entries = new Map<string, Entry>()
  let hits = 0
  let misses = 0
  let milliseconds = 0
  return {
    acquire(description) {
      const key = keyOf(description)
      const known = entries.get(key)
      if (known) {
        hits++
        known.users++
        return known.promise
      }
      misses++
      const begin = performance.now()
      const entry: Entry = { users: 1, pipeline: null, promise: device.createPipeline(description) }
      entry.promise = entry.promise.then(
        (pipeline) => {
          milliseconds += performance.now() - begin
          // The last user may have left while the driver was still compiling.
          if (entry.users > 0) entry.pipeline = pipeline
          else device.release(pipeline)
          return pipeline
        },
        (error: unknown) => {
          if (entries.get(key) === entry) entries.delete(key)
          throw error
        },
      )
      entries.set(key, entry)
      return entry.promise
    },
    release(description) {
      const key = keyOf(description)
      const entry = entries.get(key)
      if (!entry || --entry.users > 0) return
      entries.delete(key)
      if (entry.pipeline) device.release(entry.pipeline)
    },
    statistics: () => ({ hits, misses, live: entries.size, milliseconds }),
    clear() {
      for (const entry of entries.values()) {
        entry.users = 0
        if (entry.pipeline) device.release(entry.pipeline)
      }
      entries.clear()
    },
  }
}
