import { createPackage, listPackage } from '@electron/asar'
import { cp, readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const root = await mkdtemp(join(tmpdir(), 'astra-'))
const out = 'artifacts/astra-engine-' + pkg.version + '.asar'
try {
  await mkdir('artifacts', { recursive: true })
  const { name, version, main } = pkg
  await writeFile(join(root, 'package.json'), JSON.stringify({ name, version, main, private: true }))
  for (const file of [main, 'desktop/preload.cjs', 'dist/index.html', 'dist/player.html', 'dist/assets'])
    await cp(file, join(root, file), { recursive: true })
  const licenses = []
  for (const dep of [...Object.keys(pkg.dependencies), 'scheduler']) {
    const path = join('node_modules', dep)
    const meta = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
    licenses.push(dep + ' ' + meta.version + '\n' + (await readFile(join(path, 'LICENSE'), 'utf8')))
  }
  await writeFile(join(root, 'THIRD-PARTY-NOTICES.txt'), licenses.join('\n\n'))
  await createPackage(root, out)
  assert.ok(listPackage(out).some((file) => file.endsWith('index.html')))
  console.log(out)
} finally {
  await rm(root, { recursive: true, force: true })
}
