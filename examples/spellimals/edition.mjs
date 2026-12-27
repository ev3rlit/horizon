import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tsImport } from 'tsx/esm/api'

const out =
  process.env.GAME_OUT || fileURLToPath(new URL('../../artifacts/spellimals/', import.meta.url))
const baseline = await readFile(join(out, 'Spellimals.html'), 'utf8')
const tag = /<html\b[^>]*\bdata-edition="demo"[^>]*>/g
const entries = baseline.match(tag)
if (entries?.length !== 1 || baseline.match(/data-edition="demo"/g)?.length !== 1)
  throw Error('Expected one demo edition on <html>')
// Bind this exact demo to the task compiled alongside it. The offline build
// needs only the game's existing TypeScript dependencies, never gRPC or Python.
const { manifest } = await tsImport('./learning/spec.ts', import.meta.url)
const spec = manifest().spec_sha256
const demo = baseline.replace(tag, (s) =>
  s.replace(/(?: data-draft-spec="[^"]*")?>$/, ' data-draft-spec="' + spec + '">'),
)
const rpg = demo.replace(tag, (s) => s.replace('data-edition="demo"', 'data-edition="rpg"'))
for (const path of ['art/NOTICE.txt', '../studio/assets/field-audio/NOTICE.txt']) {
  const source = await readFile(path, 'utf8')
  if (!rpg.includes(source.replaceAll('&', '&amp;').replaceAll('<', '&lt;')))
    throw Error('Missing credit ' + path)
}
await writeFile(join(out, 'Spellimals.html'), demo)
await writeFile(join(out, 'SpellimalsRPG.html'), rpg)
