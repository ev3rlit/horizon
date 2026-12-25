import { readFile, readdir, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { format } from 'prettier'
import { findNodeAtLocation, parseTree } from 'jsonc-parser'
import { defineWorld, parseWorld } from '../../../packages/engine/src/world'

// Only import trusted project modules. External documents use inspect-game.
const write = process.argv.includes('--write')
const files = (await readdir('examples/studio/works'))
  .filter((f) => /^\d\d-[a-z0-9-]+\.ts$/.test(f))
  .sort()
const updates: { file: string; path: string; json: string }[] = []
for (const file of files) {
  const world = defineWorld((await import('../works/' + file)).default)
  const path = 'examples/studio/worlds/' + file.replace(/\.ts$/, '.json')
  const source = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  const previous = source && parseWorld(source)
  if (previous && isDeepStrictEqual(world, previous)) continue
  if (!write) {
    process.exitCode = 1
    console.error(
      file + ' → ' + path + ' · 출력이 다릅니다. npm --prefix examples/studio run worlds:compose',
    )
    continue
  }
  const pretty = (doc: unknown) => format(JSON.stringify(doc), { parser: 'json', printWidth: 105 })
  const node = previous && previous.simulation && findNodeAtLocation(parseTree(source)!, ['simulation'])
  let json: string
  if (
    node &&
    world.simulation &&
    isDeepStrictEqual({ ...previous, simulation: world.simulation }, world)
  ) {
    // Keep a hand-formatted camera path and material parameters untouched.
    const score = (await pretty(world.simulation)).trimEnd().replaceAll('\n', '\n  ')
    json = source.slice(0, node.offset) + score + source.slice(node.offset + node.length)
  } else json = await pretty(world)
  if (!isDeepStrictEqual(world, parseWorld(json))) throw new Error('월드 직렬화 오류 · ' + path)
  updates.push({ file, path, json })
}
// Finish validation of every composition before changing any output.
for (const { file, path, json } of updates) {
  await writeFile(path, json)
  console.log(file + ' → ' + path)
}
console.log(files.length + '개 월드 ' + (process.exitCode ? '확인 필요' : '검증 완료'))
