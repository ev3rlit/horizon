import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  analysisRegion,
  analyzeTerrain,
  parseWorld,
  sampleTerrainGrid,
  surfaceAt,
} from 'everlight-engine/core'
import { readWorld } from '../desktop/files.cjs'
import { compileExample } from '../examples/compile.mjs'
import { maskImages, maskLayout } from './mask-png.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function bake() {
  const number = { type: 'string' }
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { x: number, z: number, span: number, side: number, heading: number, tiles: number },
  })
  if (
    positionals.length !== 2 ||
    Object.values(values).some((v) => !v.trim() || !Number.isFinite(Number(v)))
  )
    throw Error(
      '사용법  npm run bake:masks -- 월드.json 새폴더 [--span=32000] [--side=384] [--tiles=2] [--x=0] [--z=0] [--heading=0]',
    )
  const [input, out] = positionals
  const { text } = await readWorld(input)
  const world = parseWorld(text)
  const [x, , z] = world.camera[0].eye
  const region = analysisRegion(
    Number(values.x ?? x),
    Number(values.z ?? z),
    Number(values.span ?? 32000),
  )
  const side = Number(values.side ?? 384)
  const layout = maskLayout(side, Number(values.tiles ?? 1))
  const heading = Number(values.heading ?? world.terrain.elevation?.dunes?.heading ?? 0)
  const { terrain } = await compileExample(world)
  const grid = sampleTerrainGrid((x, z) => surfaceAt(terrain, x, z), region, side)
  const fields = analyzeTerrain(grid, heading)
  // The directory must be new. Write its manifest last as a completion marker.
  await mkdir(dirname(out), { recursive: true })
  await mkdir(out)
  const channels = {}
  for (const { id, bytes, encoding, tile } of maskImages(fields, layout.tiles)) {
    const file = tile ? id + '_' + tile.column + '_' + tile.row + '.png' : id + '.png'
    await writeFile(join(out, file), bytes, { flag: 'wx' })
    const image = { file, sha256: sha256(bytes) }
    if (tile) {
      const channel = (channels[id] ??= { ...encoding, tiles: [] })
      channel.tiles.push({ ...tile, ...image })
    } else channels[id] = { ...image, ...encoding }
  }
  if (world.terrain.elevation)
    await copyFile(
      new URL('../examples/studio/worlds/relief/NOTICE.txt', import.meta.url),
      join(out, 'NOTICE.txt'),
    )
  const manifest = {
    version: layout.tiles > 1 ? 2 : 1,
    ...(layout.tiles > 1
      ? { layout, source: 'committed terrain mesh', drainage: 'whole requested region before tiling' }
      : {}),
    world: world.name,
    worldSha256: sha256(text),
    elevation: world.terrain.elevation?.id,
    format: 'PNG grayscale 16-bit, linear data',
    side,
    span: region.span,
    spacing: grid.spacing,
    firstCenter: region.point(0.5 / side, 0.5 / side),
    axes: ['+X east', '+Z south'],
    heading: fields.heading,
    channels,
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  console.log(world.name, '·', side + ' × ' + side, '·', grid.spacing, 'm ·', join(out, 'manifest.json'))
}

bake().catch((e) => {
  console.error(e.code === 'EEXIST' ? '이미 존재하는 경로입니다. 새 폴더 이름을 사용하세요.' : e.message)
  process.exitCode = 1
})
