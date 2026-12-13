// CLI for authoring a second move without changing the preceding shot.
// Use an exclusive output file. Keep all checks ahead of the write.
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { readWorld } from '../desktop/files.cjs'
import { parseWorld, extendCamera, serializeWorld, surveyCamera } from 'astra-engine/core'
import { compileExample } from '../examples/compile.mjs'
const usage =
  'node scripts/camera-extend.mjs 입력.json 새월드.json --bookmark=이름 [--seconds=26 --lift=0 --side=0]'
const text = { type: 'string' }
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { bookmark: text, seconds: text, lift: text, side: text, help: { type: 'boolean' } },
})
if (values.help) console.log(usage)
else {
  const [input, output] = positionals
  if (
    !values.bookmark ||
    positionals.length !== 2 ||
    extname(output).toLowerCase() !== '.json' ||
    resolve(input) === resolve(output)
  )
    throw Error(usage)
  const original = parseWorld((await readWorld(input)).text)
  const to = original.bookmarks?.find((mark) => mark.id === values.bookmark)
  if (!to) throw Error('북마크를 찾을 수 없습니다. ' + values.bookmark)
  const value = (name, fallback) => {
    if (values[name] === undefined) return fallback
    if (!values[name].trim() || !Number.isFinite(Number(values[name]))) throw Error(usage)
    return Number(values[name])
  }
  const params = { seconds: value('seconds', 26), lift: value('lift', 0), side: value('side', 0) }
  const next = extendCamera(original, to, params)
  const { terrain } = await compileExample(original)
  const survey = surveyCamera(next, terrain)
  if (survey.submerged || survey.outside || survey.noDirection)
    throw Error('추가 경로를 포함한 검사를 통과하지 못했습니다. ' + JSON.stringify(survey))
  await writeFile(output, serializeWorld(next), { flag: 'wx' })
  console.log(JSON.stringify({ params, bookmark: to.id, keys: next.camera.length, survey }, null, 2))
  console.log(
    '지면과 수면, 시선 방향을 24 Hz로 확인했습니다. 바위와 구조물의 접촉은 실제 구도에서 확인하세요.',
  )
}
