import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function writeNotices(root, dependencies, desktop = false) {
  const notices = [await readFile('worlds/relief/NOTICE.txt', 'utf8')]
  if (desktop) {
    notices.push(await readFile('assets/tundra/NOTICE.txt', 'utf8'))
    notices.push(await readFile('assets/sky/NOTICE.txt', 'utf8'))
    notices.push(await readFile('assets/desert/NOTICE.txt', 'utf8'))
    for (const [folder, catalog] of [
      ['desert', 'sources'],
      ['highlands', 'highlands'],
    ]) {
      const dir = join('assets', folder)
      if (
        !(await readdir(dir)).includes('local-scans') ||
        !(await readdir(join(dir, 'local-scans'))).includes('pack.json')
      )
        continue
      const scans = JSON.parse(await readFile('scripts/megascans/' + catalog + '.json', 'utf8'))
      notices.push(
        [
          'Quixel Megascans · Fab · 사용자 라이브러리에서 로컬 변환',
          '이 항목은 각 원본 취득 시의 라이선스를 따릅니다. 원본과 변환 데이터의 개별 재배포는 제외합니다.',
          'https://www.fab.com/eula',
          ...Object.values(scans).map((s) => s.name + ' (' + s.id + ')\n' + s.listing),
        ].join('\n'),
      )
    }
    const photos = []
    for (const catalog of ['terrain', 'ranges'])
      photos.push(...JSON.parse(await readFile('docs/references/' + catalog + '.json', 'utf8')).photos)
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
  for (const name of dependencies) {
    const path = join('node_modules', name)
    const meta = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
    const file = (await readdir(path)).find((file) => /^licen[cs]e(\.md|\.txt)?$/i.test(file))
    if (!file) throw new Error('라이선스 누락 · ' + name)
    const source = 'https://www.npmjs.com/package/' + name + '/v/' + meta.version
    notices.push(
      [
        name + ' ' + meta.version + ' · ' + meta.license,
        source,
        await readFile(join(path, file), 'utf8'),
      ].join('\n'),
    )
  }
  await writeFile(join(root, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'))
}
