import { readFile } from 'node:fs/promises'
import { compile, decodeElevation } from 'everlight-engine/core'

export async function compileExample(world) {
  const id = world.terrain.elevation?.id
  if (!id) return compile(world)
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id)) throw new Error('표고 자료 ID를 확인하세요.')
  const url = new URL('./studio/worlds/relief/' + id + '.r16.gz', import.meta.url)
  const grid = await decodeElevation(id, await readFile(url))
  const surround = world.terrain.elevation.surround
    ? await decodeElevation(
        id + '-surround',
        await readFile(new URL('./studio/worlds/relief/surround/' + id + '.r16.gz', import.meta.url)),
      )
    : undefined
  return compile(world, world.render.terrainCells, grid, surround)
}
