import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const data = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
const ranges = JSON.parse(await readFile('docs/references/ranges.json', 'utf8'))
data.date = ranges.date
data.groups.push(...ranges.groups)
data.photos.push(...ranges.photos)
const output = 'artifacts/terrain-atlas'
const dir = join(output, 'photos')
const flags = new Set(process.argv.slice(2))
const cache = process.env.COMMONS_CACHE
const library = flags.has('--fetch') ? dir : 'assets/references'
const hash = (bytes, format = 'hex') => createHash('sha256').update(bytes).digest(format)
const records = new Set()
const credits = [
  'Astra Engine · 지형 레퍼런스',
  '',
  'Wikimedia Commons가 제공한 960px 미리보기를 받은 그대로 수록합니다. 각 사진에는 아래의 개별 라이선스와 출처 표시가 적용됩니다. 사진의 이용 허락은 엔진 소스에 적용되지 않습니다. 저자나 Wikimedia의 공식 후원을 받지 않았습니다.',
  '',
]
await mkdir(dir, { recursive: true })
for (const photo of data.photos) {
  const { serial, id, title, thumb, file, author, attribution, license, licenseURL, sha256 } = photo
  assert.match(serial, /^[a-z]+-\d\d$/)
  assert.ok(Number.isSafeInteger(id) && !records.has(sha256))
  records.add(sha256)
  assert.match(file, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
  assert.match(licenseURL, /^https:\/\/creativecommons\.org\/licenses\/by(-sa)?\/[234]\.[05]\/$/)
  assert.match(thumb, /^https:\/\/thumb\.wikimedia\.org\/wikipedia\/commons\/thumb\//)
  const name = serial + '.jpg'
  let bytes
  try {
    bytes = await readFile(cache ? join(cache, id + '.jpg') : join(library, name))
  } catch (error) {
    if (error.code !== 'ENOENT' || !flags.has('--fetch'))
      throw new Error(name + ' 없음 · 사진을 내려받으려면 npm run atlas -- --fetch 를 실행하세요.', {
        cause: error,
      })
    // Use the Commons-generated thumbnail unchanged. Fetch once and
    // serially, stop on quota or changed bytes instead of replacing a credit.
    const response = await fetch(thumb, {
      headers: { 'User-Agent': 'AstraTerrainStudy/0.1 (https://github.com/ev3rlit/horizon)' },
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) throw new Error(name + ' · Wikimedia Commons HTTP ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  assert.equal(
    hash(bytes),
    sha256,
    '원본이나 섬네일이 바뀌었습니다. 저작자와 라이선스를 확인하세요. ' + file,
  )
  assert.equal(bytes.length, photo.bytes)
  await writeFile(join(dir, name), bytes)
  credits.push('photos/' + name, title, '저자 · ' + author)
  if (attribution) credits.push(attribution)
  credits.push(file, license + ' · ' + licenseURL, '수록본 · ' + thumb, 'SHA-256 · ' + sha256, '')
  photo.src = 'photos/' + name
}
await writeFile(join(output, 'CREDITS.txt'), credits.join('\n'))
const asset = (f) => readFile('scripts/atlas/' + f, 'utf8')
const js = (await asset('client.js')).replace(/\r\n?/g, '\n')
const style = await asset('client.css')
const html = (await asset('index.html'))
  .replace('SCRIPT_HASH', hash(js, 'base64'))
  .replace('<!-- CSS -->', () => style)
  .replace(/<script>\s*<!-- SCRIPT -->\s*<\/script>/, () => '<script>' + js + '</script>')
function build() {
  const payload = JSON.stringify(data).replaceAll('<', '\\u003c')
  return html.replace('<!-- RECORDS -->', () => payload)
}
await writeFile(join(output, 'index.html'), build())
for (const row of data.photos)
  row.src = 'data:image/jpeg;base64,' + (await readFile(join(output, row.src))).toString('base64')
await writeFile('artifacts/astra-terrain-atlas.ko.html', build())
console.log('오프라인 지형 자료집', data.groups.length, '주제', records.size, '장')
