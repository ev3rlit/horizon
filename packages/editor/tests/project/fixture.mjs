import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import assert from 'node:assert/strict'
import { createForestLab, manifestName, forest, control, manifest } from '../../scripts/forest-lab.mjs'
export { manifestName, forest, control, manifest }
export async function fixture(tmp, name = 'Forest Lab') {
  const root = await createForestLab(join(tmp, name))
  const path = (file) => join(root, file)
  const write = (file, text) => writeFile(path(file), text)
  const read = (file) => readFile(path(file))
  const bytes = Object.fromEntries(
    await Promise.all([manifestName, forest, control].map(async (file) => [file, await read(file)])),
  )
  const world = JSON.parse(bytes[control])
  assert.match(bytes[forest].toString(), /^version: 1\n/)
  assert.deepEqual(parse(bytes[forest].toString()), world)
  assert.deepEqual(JSON.parse(bytes[manifestName]), manifest)
  const extra = async () => {
    for (const dir of ['empty', 'other', 'broken']) await mkdir(path(dir))
    await write(
      'other/forest.world.yaml',
      stringify({ ...world, name: 'North Pass', seed: world.seed + 1 }),
    )
    await write('broken/bad.world.yaml', 'version: 1\nname: [broken\n')
    await write('broken/not-a-world.json', '{"version":1,"name":"not a world"}')
  }
  return { root, path, write, read, world, bytes, extra }
}
