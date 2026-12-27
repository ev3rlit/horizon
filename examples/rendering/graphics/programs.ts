import { createHash } from 'node:crypto'
import type { Device } from '@everlight/rendering/device'

export const hash = (text: string) => createHash('sha256').update(text).digest('hex')

/** Use on one disposable recording device per comparison. */
export function tracePrograms(device: Device) {
  const pipelines: [string, string][] = []
  const create = device.createPipeline.bind(device)
  device.createPipeline = async (desc) => {
    const { key: _key, ...program } = desc.program
    // Omit derived cache keys, debug line origins, blank lines and indentation.
    // Preserve every non-empty line, stage, binding, target and raster state.
    const value = JSON.stringify({ ...desc, program }, (_, v) =>
      v && typeof v.code === 'string' && Array.isArray(v.lines)
        ? v.code
            .split('\n')
            .map((line: string) => line.trim())
            .filter(Boolean)
        : v,
    )
    pipelines.push([program.label, hash(value)])
    return create(desc)
  }
  return pipelines
}
