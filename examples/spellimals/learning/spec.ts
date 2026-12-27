import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cards } from '../cards'
import { space, weights } from './task'
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const spaceText = JSON.stringify(space)
const space_sha256 = sha(spaceText)
const files = [
  'battle',
  'cards',
  'flight',
  'gas',
  'grimoire',
  'journey',
  'rites',
  'spell',
  'learning/draft',
  'learning/task',
]
const game_sha256 = sha(
  JSON.stringify(
    files.map((name) => [
      name,
      sha(readFileSync(new URL('../' + name + '.ts', import.meta.url), 'utf8')),
    ]),
  ),
)
const specText = JSON.stringify({
  task: space.task,
  space_sha256,
  game_sha256,
  transform: 1,
  mask: 'true=allowed',
  terminal: 1,
  cards: [...cards.keys()].sort().map((id) => ({ id, action: cards.get(id)!.action })),
  weights,
})
export function manifest() {
  return { task: space.task, space_sha256, spec_sha256: sha(specText) }
}
export function writeSpec(dir: string) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'space.json'), spaceText, { flag: 'wx' })
  writeFileSync(join(dir, 'spec.json'), specText, { flag: 'wx' })
  return manifest()
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.argv[2]) throw Error('spec.ts OUTPUT_DIRECTORY')
  console.log(JSON.stringify(writeSpec(process.argv[2])))
}
