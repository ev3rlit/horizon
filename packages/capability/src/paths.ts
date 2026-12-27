import { existsSync, realpathSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { relativePath } from './schema.js'
import { invalid } from './diagnostics.js'

/** Check both the address in the manifest and the effective destination. */
export function inputPath(root: string, name: string, folder: string, subject: string) {
  if (!relativePath.safeParse(name).success || !name.startsWith(folder + '/'))
    invalid(subject, 'Invalid path ' + name)
  const path = join(root, name)
  if (!existsSync(path) || !statSync(path).isFile()) invalid(subject, 'Missing file ' + name)
  const real = realpathSync(path)
  if (!relative(realpathSync(root), real).startsWith(folder + '/'))
    invalid(subject, 'Path outside ' + folder + ': ' + name)
  return path
}
