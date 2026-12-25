import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { encodePfm, layers, preview } from '../../../../../../packages/reference/src/film'
import { frame } from '../../../../polar-relay/reference/station'
import { sha256 } from '../../../../../../scripts/reference/record'
import { out } from '../render'
import { prepare } from './prepare'
import { traceInputs, traceWinter, winterHash } from './trace'

const { values } = parseArgs({
  options: {
    width: { type: 'string', default: String(frame.width) },
    jobs: { type: 'string', default: '4' },
    spp: { type: 'string', default: '64' },
    view: { type: 'string', default: 'main' },
    out: { type: 'string' },
  },
})
const width = Number(values.width),
  height = Math.round((width * frame.height) / frame.width)
const spp = Number(values.spp),
  jobs = Number(values.jobs),
  view = values.view
const level = prepare()
const data = traceInputs(level, view)
const directory =
  values.out ??
  join(out, view === 'main' && width === frame.width ? 'winter-path' : 'winter-' + view + '-' + width)
const scene = sha256(readFileSync(join(out, 'level.json')))
const source = winterHash()
const { film, stats } = await traceWinter(
  data,
  { width, height, mode: 'path', sampling: 'spatial', seed: 7 },
  spp,
  jobs,
)
const files: Record<string, string> = {}
mkdirSync(directory, { recursive: true })
function save(name: string, data: Buffer) {
  files[name] = sha256(data)
  writeFileSync(join(directory, name), data)
}
const pixels = new Float64Array(width * height * 3)
for (const layer of layers) {
  const image = film.image(layer, pixels)
  save(layer + '.pfm', encodePfm(image))
  save((layer === 'radiance' ? 'preview' : layer) + '.png', preview(image))
}
writeFileSync(
  join(directory, 'stats.json'),
  JSON.stringify({ scene, source, view, ...stats, files }, null, 2) + '\n',
)
console.log(directory, stats)
