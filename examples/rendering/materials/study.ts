// TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx examples/rendering/materials/study.ts <verified-JPEG-directory> [side] [seed]
// Pass the resulting directory's reference.scene.mts, A.scene.mts, B.scene.mts, C0.scene.mts
// and C1.scene.mts to the rendering tool with identical frame counts and backend.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyMaterialCalibration,
  bakeMaterial,
  fitMaterial,
  materialSamples,
  staticMaterialMaps,
} from '@everlight/rendering/material'
import { castWall } from '../../../libraries/materials/recipes'
import { readWallReference } from './reference'
import type { WallMaps } from './study-scene'

const directory = process.argv[2],
  side = Number(process.argv[3] ?? 256),
  seed = Number(process.argv[4] ?? 7)
if (
  !directory ||
  !Number.isInteger(side) ||
  side < 32 ||
  side > 1024 ||
  !Number.isSafeInteger(seed) ||
  seed < 0 ||
  seed > 999900
)
  throw Error('Usage: study.ts <verified-JPEG-directory> [side 32 through 1024] [seed 0 through 999900]')

const extentM = [1.15, 1.15] as const
const grid = { width: side, height: side, extentM }
const generate = (s: number, amount: number) =>
  materialSamples(bakeMaterial(castWall(s, amount, 0), grid), extentM)
const a = generate(7, 0),
  c = generate(7, 1)
const reference = readWallReference(directory, side)
const shared = fitMaterial(reference, a),
  refit = fitMaterial(reference, c)
const A = seed === 7 ? a : generate(seed, 0),
  peeled = seed === 7 ? c : generate(seed, 1)
const variants = {
  reference,
  A,
  B: applyMaterialCalibration(A, shared),
  C0: applyMaterialCalibration(peeled, shared),
  C1: applyMaterialCalibration(peeled, refit),
}
const destination = mkdtempSync(join(tmpdir(), 'everlight-study-'))
const scene = fileURLToPath(new URL('./study-scene.ts', import.meta.url))
for (const [name, samples] of Object.entries(variants)) {
  // Disable ambient occlusion on every coupon because it was not supplied with the scan.
  const { textures, slots } = staticMaterialMaps('chart', samples)
  const maps: WallMaps = {
    slots,
    textures: textures.map((t) => ({ ...t, pixels: Buffer.from(t.pixels).toString('base64') })),
  }
  writeFileSync(
    join(destination, name + '.maps.mts'),
    'export default ' + JSON.stringify(maps) + ' as const\n',
  )
  for (const angle of [0, 45, 75])
    for (const light of ['sun', 'studio', 'opposed']) {
      const suffix = angle === 0 && light === 'sun' ? '' : '-' + light + '-' + angle
      writeFileSync(
        join(destination, name + suffix + '.scene.mts'),
        [
          'import { wallStudy } from ' + JSON.stringify(scene),
          'import maps from "./' + name + '.maps.mts"',
          'export default wallStudy(maps, ' + angle + ', ' + JSON.stringify(light) + ')',
        ].join('\n') + '\n',
      )
    }
}
console.log(destination)
