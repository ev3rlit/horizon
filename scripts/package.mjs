import { writeNotices } from './notices.mjs'
import { createPackage, listPackage } from '@electron/asar'
import { build } from 'vite'
import { cp, readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const root = await mkdtemp(join(tmpdir(), 'everlight-'))
const out = 'artifacts/everlight-engine-' + pkg.version + '.asar'
const editor = !process.argv.includes('--studio-player-only')
try {
  await mkdir('artifacts', { recursive: true })
  const { name, version, main } = pkg
  await writeFile(join(root, 'package.json'), JSON.stringify({ name, version, main, private: true }))
  for (const file of [
    main,
    'desktop/entry.cjs',
    'desktop/files.cjs',
    'desktop/preload.cjs',
    'examples/studio/dist/index.html',
    'examples/studio/dist/player.html',
    'examples/studio/dist/assets',
  ])
    await cp(file, join(root, file), { recursive: true })
  for (const entry of ['index.html', 'player.html']) {
    const page = await readFile(join(root, 'examples/studio/dist', entry), 'utf8')
    assert.ok(
      page.includes("script-src 'self' 'wasm-unsafe-eval';") && page.includes("connect-src 'self';"),
    )
    assert.doesNotMatch(page, /ws:\/\/|@vite\/client/)
  }
  if (editor) {
    for (const file of [
      'desktop/editor-preload.cjs',
      'desktop/editor-window.cjs',
      'desktop/rl-records.cjs',
      'desktop/rl-bridge.cjs',
      'node_modules/ws',
      'desktop/project.cjs',
      'desktop/project-io.cjs',
      'desktop/project-profile.cjs',
      'node_modules/yaml/package.json',
      'node_modules/yaml/dist',
    ])
      await cp(file, join(root, file), { recursive: true })
    // Build into the package staging area. Neither of the two local dist
    // trees can clear the other, nor can a stale web build enter the app.
    const outDir = join(root, 'packages/editor/dist')
    await build({ configFile: resolve('packages/editor/vite.config.ts'), build: { outDir } })
    const page = await readFile(join(outDir, 'index.html'), 'utf8')
    assert.ok(page.includes("script-src 'self';") && page.includes("worker-src 'self' blob:;"))
    assert.ok(page.includes("connect-src 'self' data: blob:"))
    assert.doesNotMatch(page, /ws:\/\/|@vite\/client|(?:src|href)="\//)
  }
  await writeNotices(
    root,
    [...Object.keys(pkg.dependencies), 'scheduler', 'meshoptimizer', ...(editor ? ['ws'] : [])],
    true,
  )
  await createPackage(root, out)
  const files = listPackage(out).map((file) => file.replaceAll('\\', '/'))
  for (const page of [
    'examples/studio/dist/index.html',
    'examples/studio/dist/player.html',
    ...(editor ? ['packages/editor/dist/index.html'] : []),
  ])
    assert.ok(files.includes('/' + page), page)
  if (editor)
    assert.ok(
      files.some((file) => /^\/packages\/editor\/dist\/assets\/generator\.worker-.*\.js$/.test(file)),
    )
  console.log(out)
} finally {
  await rm(root, { recursive: true, force: true })
}
