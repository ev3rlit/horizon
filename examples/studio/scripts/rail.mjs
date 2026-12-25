// Fit a low tracking shot to a world document using the headless engine.
import { readFile, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { parseArgs } from 'node:util'
import { parseWorld } from 'everlight-engine/core'
import { readWorld } from '../../../desktop/files.cjs'
import { compileExample } from '../../compile.mjs'
import { groundPath } from './rail/path.mjs'

const usage =
  'node examples/studio/scripts/rail.mjs 월드.json 새월드.json [--frames=192 --speed=1.5 --height=1.7 --smooth=0.22 --shift=4 --photos=사진1,사진2,사진3]'
const numeric = { type: 'string' }
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    frames: numeric,
    speed: numeric,
    height: numeric,
    smooth: numeric,
    shift: numeric,
    photos: { type: 'string' },
    help: { type: 'boolean' },
  },
})
if (values.help) console.log(usage)
else {
  const [input, target] = positionals
  if (positionals.length !== 2 || extname(target).toLowerCase() !== '.json') throw Error(usage)
  const { text } = await readWorld(input)
  const world = parseWorld(text)
  const settings = {}
  for (const [k, v] of Object.entries(values)) {
    if (k === 'photos') {
      settings.photos = v.split(',').map((s) => s.trim().toLowerCase())
      const { photos } = JSON.parse(
        await readFile(new URL('../../../docs/references/terrain.json', import.meta.url), 'utf8'),
      )
      const ids = new Set(photos.map((p) => p.serial))
      if (settings.photos.length !== 3 || settings.photos.some((id) => !ids.has(id)))
        throw Error('자료집에 있는 사진 3장을 골라 주세요.')
    } else {
      if (v.trim() === '' || !Number.isFinite(Number(v))) throw Error(usage)
      settings[k] = Number(v)
    }
  }
  const { file, report } = groundPath(world, await compileExample(world), settings)
  await writeFile(target, file, { flag: 'wx' })
  console.log(JSON.stringify(report, null, 2))
}
