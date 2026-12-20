import { z } from 'zod'
import { asIssue, decodeElevation, EngineFault, issue, type SourcePath } from './core.js'
import { elevationPatch, fieldSchema, spaceSchema, windowSchema } from './core-field.js'
import { passThrough, readFile } from './contracts.js'
import { checkCancelled, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

export const relief = text.describe('Elevation directory, defaults to worlds/relief').optional()
type Options = { relief?: string; surround?: boolean; path?: SourcePath; signal?: AbortSignal }

/** The world compiler and the window exporter share the same scoped input
 * and the same decoder. Only a world requests a separate surrounding grid. */
export async function loadRelief(
  env: Environment,
  id: string,
  { relief = 'worlds/relief', surround = false, path = ['resource', 'id'], signal }: Options,
) {
  const file = relief + (surround ? '/surround/' : '/') + id + '.r16.gz'
  const check = () => {
    checkCancelled(env.signal)
    checkCancelled(signal)
  }
  check()
  if (!env.readBinary)
    reject('storage.unavailable', path, '압축 표고 자료를 제공하는 호스트가 필요합니다.', { file })
  try {
    const bytes = await env.readBinary(file)
    check()
    const grid = await decodeElevation(surround ? id + '-surround' : id, bytes)
    check()
    return { file, grid }
  } catch (error) {
    check()
    throw new EngineFault(
      issue('world.elevation', {
        phase: 'compile',
        path,
        context: { file },
        message: '월드의 표고 자료를 열 수 없습니다.',
        cause: asIssue(error, 'compile', 'elevation.read'),
      }),
    )
  }
}

const id = spaceSchema.shape.id
export const elevation: Resource = {
  kind: 'elevation',
  aliases: ['elevations'],
  identifier: id,
  summary: 'An original, unmodified central elevation grid in metres',
  operations: [
    operation({
      ...readFile,
      verb: 'inspect',
      id: 'required',
      summary: 'Read the original raster dimensions without building world geometry',
      args: z.strictObject({ relief, passThrough }),
      result: z.strictObject({ id, file: text, side: z.int().min(2), samples: z.int().min(4) }),
      async run({ env, command }, args) {
        const { file, grid } = await loadRelief(env, command.resource.id!, { relief: args.relief })
        return { id: grid.id, file, side: grid.side, samples: grid.heights.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Export a self-contained height field from a zero-based sample window',
      args: windowSchema.extend({ relief, passThrough }),
      result: fieldSchema,
      async run({ env, command }, { relief, passThrough: _, ...window }) {
        const { grid } = await loadRelief(env, command.resource.id!, { relief })
        return unwrap(elevationPatch(grid, window))
      },
    }),
  ],
}
