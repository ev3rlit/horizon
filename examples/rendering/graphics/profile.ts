import { join } from 'node:path'
import { folder } from './freeze'

/** Keep all prerequisite captures, failed runs and speed comparisons isolated by ANGLE backend.
 * A different adapter profile must qualify from the first field sample. */
export function profile(name: string | undefined) {
  if (name === undefined) return { name: 'default', path: folder, args: [] as string[] }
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
export const driver = profile(process.argv.slice(2).find((v) => v.startsWith('--')))
