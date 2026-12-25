// Example: node examples/studio/scripts/fit-terrain.mjs shot.json refined.json [--keep-focus] [--line]
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { readWorld } from '../../../desktop/files.cjs'
import { fit } from './fit/sites.mjs'

const { values, positionals } = parseArgs({
  options: { 'keep-focus': { type: 'boolean' }, line: { type: 'boolean' } },
  allowPositionals: true,
})
const [input, path] = positionals
if (positionals.length !== 2 || extname(path).toLowerCase() !== '.json')
  throw Error(
    '사용법  node examples/studio/scripts/fit-terrain.mjs 원본.json 새파일.json [--keep-focus] [--line]',
  )
const { output, report } = await fit((await readWorld(input)).text, {
  keepFocus: !!values['keep-focus'],
  line: !!values.line,
})
await writeFile(path, output, { flag: 'wx' })
console.table(
  report.plans.map((p) => ({
    방식: p.label,
    삼각형: p.triangles,
    표본: p.score.samples,
    평균px: p.score.mean,
    p95px: p.score.p95,
    카메라검사: p.valid,
    선택: p.label === report.chosen,
  })),
)
console.log(path, report.result)
