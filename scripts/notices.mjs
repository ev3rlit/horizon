import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function writeNotices(root, dependencies, desktop = false) {
  const notices = [await readFile('examples/studio/worlds/relief/NOTICE.txt', 'utf8')]
  if (desktop) {
    notices.push(await readFile('examples/studio/assets/tundra/NOTICE.txt', 'utf8'))
    notices.push(await readFile('examples/studio/assets/desert/NOTICE.txt', 'utf8'))
    notices.push(await readFile('examples/studio/assets/alpine/NOTICE.txt', 'utf8'))
    notices.push(await readFile('examples/studio/assets/virtual/NOTICE.txt', 'utf8'))
    notices.push(await readFile('examples/studio/assets/field-audio/NOTICE.txt', 'utf8'))
    const { photos } = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
    notices.push(
      'Studio 지형 참고 사진 · Wikimedia Commons에서 받은 미리보기 그대로 수록. 각 사진의 이용 허락은 해당 사진에 적용됩니다.',
    )
    for (const p of photos)
      notices.push(
        [
          p.serial + '.jpg',
          p.title,
          p.author,
          p.attribution,
          p.file,
          p.license,
          p.licenseURL,
          p.thumb,
          p.sha256,
        ]
          .filter(Boolean)
          .join('\n'),
      )
  }
  if (dependencies.includes('temporal-polyfill')) {
    dependencies = [...dependencies, 'temporal-utils', 'temporal-spec']
    notices.push(
      'IANA tzdata 2025c · Public domain · Go 1.26.3 lib/time/zoneinfo.zip · https://www.iana.org/time-zones',
    )
  }
  for (const name of dependencies) {
    const path = join('node_modules', name)
    const meta = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
    const files = await readdir(path)
    const file = files.find((file) => /^licen[cs]e(\.md|\.txt)?$/i.test(file))
    if (!file) throw new Error('라이선스 누락 · ' + name)
    const source = 'https://www.npmjs.com/package/' + name + '/v/' + meta.version
    notices.push(
      [
        name + ' ' + meta.version + ' · ' + meta.license,
        source,
        await readFile(join(path, file), 'utf8'),
      ].join('\n'),
    )
    const extra = files.find((file) => /^thirdpartynotices\.txt$/i.test(file))
    if (extra) notices.push(await readFile(join(path, extra), 'utf8'))
  }
  await writeFile(join(root, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'))
}
