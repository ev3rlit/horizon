import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { boxes, heights, modes, route, settings, spheres, type Height, type Mode } from './route'
import { depths, select } from './masks'

export const folder = 'artifacts/graphics-v1-04'
const dir = join(folder, 'input')
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

function masks(h: Height) {
  const frames = select(h)
  return {
    frames,
    points: Object.fromEntries(
      modes.map((m) => [m, frames.map(({ seq }) => depths(h, m, seq))]),
    ) as Record<Mode, ReturnType<typeof depths>[]>,
  }
}

export function freeze() {
  mkdirSync(dir, { recursive: true })
  const files = heights.map((height) => {
    const { frames, points } = masks(height)
    const path = join(dir, height + '.json.gz')
    const raw = JSON.stringify({ frames, points })
    if (!existsSync(path)) writeFileSync(path, gzipSync(raw), { flag: 'wx' })
    if (gunzipSync(readFileSync(path)).toString() !== raw) throw Error('Frozen mask change at ' + height)
    return {
      height,
      hash: digest(raw),
      still: frames.flatMap((f) => f.still).length,
      edges: frames.flatMap((f) => f.edges).length,
      reveals: frames.flatMap((f) => f.reveals).length,
      settings: modes.map((mode) => ({
        mode,
        ...settings(height, mode),
        points: points[mode].flat().length,
      })),
    }
  })
  const source = ['ground', 'route', 'scene', 'masks'].map((name) => [
    name,
    digest(readFileSync('examples/rendering/graphics/' + name + '.ts')),
  ])
  const data = { route, boxes, spheres, files, source }
  const raw = JSON.stringify(data, null, 2) + '\n'
  const path = join(dir, 'manifest.json')
  if (!existsSync(path)) writeFileSync(path, raw, { flag: 'wx' })
  if (readFileSync(path, 'utf8') !== raw) throw Error('Frozen input mismatch')
  console.log(JSON.stringify({ manifest: digest(raw), files }))
}

export function load(height: Height) {
  const manifest = readFileSync(join(dir, 'manifest.json'), 'utf8')
  const data = JSON.parse(manifest) as {
    route: typeof route
    files: { height: number; hash: string }[]
    source: string[][]
  }
  if (JSON.stringify(data.route) !== JSON.stringify(route)) throw Error('Protocol mismatch')
  for (const [name, hash] of data.source)
    if (hash !== digest(readFileSync('examples/rendering/graphics/' + name + '.ts')))
      throw Error('Changed ' + name)
  const raw = gunzipSync(readFileSync(join(dir, height + '.json.gz')))
  if (digest(raw) !== data.files.find((v) => v.height === height)?.hash) throw Error('Mask mismatch')
  return { input: digest(manifest), ...(JSON.parse(raw.toString()) as ReturnType<typeof masks>) }
}
