/** Re-expose a pristine linear publication for review. Does not construct a renderer. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { verifyFilm } from '@everlight/rendering/offline/node'
import { displayFilm } from '@everlight/rendering/offline'
import { printLook } from '../../../../examples/rendering/spatial-scan/print-look.ts'
import { png } from '@everlight/cinematic-production/node'
import { digest, load64 } from './metrics.mjs'

const [src, dir, name, ...stops] = process.argv.slice(2)
const { width, height, key, files } = verifyFilm(src)
const { digest: hash } = files.find((f) => f.name === 'radiance')
const emission = load64(join(src, files.find((f) => f.name === 'emission').digest + '.bin'))
const radiance = load64(join(src, hash + '.bin'))
mkdirSync(dir, { recursive: true })
for (const value of stops) {
  const exposure = 2 ** Number(value) / 128
  const rgb = displayFilm({ width, height, radiance }, exposure)
  const data = png(rgb, width, height)
  const look = png(printLook({ width, height, radiance, emission }, exposure), width, height)
  writeFileSync(join(dir, name + '.' + value + '.look.png'), look)
  const target = join(dir, name + '.' + value + '.png')
  writeFileSync(target, data)
  console.log(
    JSON.stringify({
      name,
      key,
      width,
      height,
      exposure,
      linear: hash,
      rgb: digest(rgb),
      png: digest(data),
      look: digest(look),
      rays: 0,
    }),
  )
}
