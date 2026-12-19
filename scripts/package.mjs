import { writeNotices } from './notices.mjs'
import { createPackage, listPackage } from '@electron/asar'
import { cp, readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const root = await mkdtemp(join(tmpdir(), 'everlight-'))
const out = 'artifacts/everlight-engine-' + pkg.version + '.asar'
try {
  await mkdir('artifacts', { recursive: true })
  const { name, version, main } = pkg
  await writeFile(join(root, 'package.json'), JSON.stringify({ name, version, main, private: true }))
  for (const file of [
    main,
    'desktop/files.cjs',
    'desktop/preload.cjs',
    'dist/index.html',
    'dist/player.html',
    'dist/assets',
  ])
    await cp(file, join(root, file), { recursive: true })
  for (const entry of ['index.html', 'player.html']) {
    const page = await readFile(join(root, 'dist', entry), 'utf8')
    assert.ok(
      page.includes("script-src 'self' 'wasm-unsafe-eval';") && page.includes("connect-src 'self';"),
    )
    assert.doesNotMatch(page, /ws:\/\/|@vite\/client/)
  }
  await writeNotices(root, [...Object.keys(pkg.dependencies), 'scheduler', 'meshoptimizer'], true)
  await createPackage(root, out)
  assert.ok(listPackage(out).some((file) => file.endsWith('index.html')))
  console.log(out)
} finally {
  await rm(root, { recursive: true, force: true })
}
