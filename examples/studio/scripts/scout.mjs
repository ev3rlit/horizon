import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { extname } from 'node:path'
import { readWorld } from '../../../desktop/files.cjs'
import { scoutingOptions, scoutWorld } from './viewpoints.mjs'

async function run() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: scoutingOptions })
  const [input, output] = positionals
  if (positionals.length !== 2 || extname(output).toLowerCase() !== '.json')
    throw Error(
      '사용법  npm --prefix examples/studio run scout -- 원본.json 새파일.json [--detail] [--frame=0] [--height=28] [--ceiling=850] [--sites=256] [--count=6]',
    )
  const { json, views, ms, marks } = await scoutWorld((await readWorld(input)).text, values)
  try {
    await writeFile(output, json, { flag: 'wx' })
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('이미 존재하는 파일입니다. 다른 이름을 선택하세요.')
    throw e
  }
  console.table(
    views.map((v, i) => ({
      id: marks[i].id,
      X: v.eye[0],
      Y: +v.eye[1].toFixed(1),
      Z: v.eye[2],
      방위각: v.orientation * 3.75,
      원경방향수: v.far,
      능선표준편차: +v.spread.toFixed(2),
    })),
  )
  console.log('탐색', ms.toFixed(1), 'ms ·', output, '· --bookmark=' + marks[0].id + ' --gate')
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
