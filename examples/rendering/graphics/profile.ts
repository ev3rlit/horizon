import { join } from 'node:path'
import { folder } from './freeze'

/** Keep all prerequisite captures, failed runs and speed comparisons isolated by ANGLE backend.
 * A different adapter profile must qualify from the first field sample. */
export function profile(name: string | undefined) {
  if (name === undefined) return { name: 'default', path: folder, args: [] as string[] }
  if (name === '--review' || name === '--fences' || name === '--staged') {
    const id = name.slice(2)
    return {
      name: id,
      path: join(folder, id),
      args: [] as string[],
      batchSize: name === '--review' ? 0 : 8,
    }
  }
  if (name === '--commands')
    return { name: 'commands', path: join(folder, 'commands'), args: [] as string[] }
  if (name === '--gl')
    return {
      name: 'opengl',
      path: join(folder, 'opengl'),
      args: ['--use-cmd-decoder=passthrough', '--use-gl=angle', '--use-angle=gl'],
    }
  throw Error('Unknown hardware profile ' + name)
}
const args = process.argv.slice(2)
export const diagnostic = args.includes('--diagnostic')
export const driver = profile(args.find((v) => v.startsWith('--') && v !== '--diagnostic'))
