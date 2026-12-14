import { readFile } from 'node:fs/promises'
import { compile, decodeElevation } from 'astra-engine/core'

export async function readSurvey(field) {
  const { id } = field
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id)) throw new Error('표고 자료 ID를 확인하세요.')
  const read = (dir) => readFile(new URL('../worlds/relief/' + dir + id + '.r16.gz', import.meta.url))
  const [base, detail] = await Promise.all([
    read(''),
    field.piedmont?.inset ? read('detail/') : undefined,
  ])
  return decodeElevation(id, base, detail)
}

export async function compileExample(world) {
  const id = world.terrain.elevation?.id
  if (!id) return compile(world)
  const grid = await readSurvey(world.terrain.elevation)
  const surround = world.terrain.elevation.surround
    ? await decodeElevation(
        id + '-surround',
        await readFile(new URL('../worlds/relief/surround/' + id + '.r16.gz', import.meta.url)),
      )
    : undefined
  return compile(world, world.render.terrainCells, grid, surround)
}
