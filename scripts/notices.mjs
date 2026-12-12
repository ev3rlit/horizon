import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function writeNotices(root, dependencies) {
  const notices = [
    await readFile('worlds/relief/NOTICE.txt', 'utf8'),
    await readFile('assets/tundra/NOTICE.txt', 'utf8'),
  ]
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
