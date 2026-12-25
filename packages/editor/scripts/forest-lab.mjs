import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { stringify } from 'yaml'

export const manifestName = 'everlight.project.json'
export const forest = 'worlds/forest.world.yaml'
export const control = 'worlds/control.world.json'
export const manifest = {
  kind: 'everlight.project',
  version: 1,
  id: 'forest-lab',
  name: 'Forest Lab',
  entrypoints: { world: forest },
  dependencies: {},
  workspaces: [],
}

// Only create new directories. A repeated invocation must never overwrite a user's project.
export async function createForestLab(directory) {
  const source = await readFile(
    new URL('../../../examples/studio/worlds/01-boreal.json', import.meta.url),
  )
  const world = JSON.parse(source)
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), 'forest-lab-'))
  if (directory) await mkdir(root)
  await mkdir(join(root, 'worlds'))
  const write = (path, data) => writeFile(join(root, path), data, { flag: 'wx' })
  await write(forest, stringify(world, { lineWidth: 0, aliasDuplicateObjects: false }))
  await write(control, source)
  await write(manifestName, JSON.stringify(manifest, null, 2) + '\n')
  return root
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2]
  console.log(
    await createForestLab(folder ? resolve(process.env.INIT_CWD || process.cwd(), folder) : undefined),
  )
}
