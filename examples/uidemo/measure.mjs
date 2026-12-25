import { readdir, readFile } from 'node:fs/promises'
import { format, resolveConfig } from 'prettier'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('./', import.meta.url))
const files = [
  ...(await readdir(root)),
  ...(await readdir(root + 'ui', { recursive: true })).map((path) => 'ui/' + path),
].filter((f) => /\.(?:tsx?|[cm]js|css)$/.test(f))
const checks = /test\.|smoke\.mjs|measure\.mjs|scenarios\.ts/
const core = '../../packages/engine/src/ui/'
const editor = (paths) => paths.map((path) => '../../packages/editor/' + path)
const groups = {
  editor: editor([
    'src/App.tsx',
    'src/canvas.css',
    'src/editor.css',
    'src/groups.css',
    'src/host/projects.ts',
    'src/model/editor.ts',
    'src/model/layout-history.ts',
    'src/model/project-canvas.ts',
    'src/panels/project.ts',
    'src/project.ts',
    'src/project.css',
    'src/session.tsx',
    'src/ui/Layout.tsx',
    'src/ui/ProjectCanvas.tsx',
    'src/ui/Tools.tsx',
    'src/ui/slots.ts',
  ]),
  editorTests: editor([
    'tests/project-host.tsx',
    'tests/project-tools.mjs',
    'tests/project-tools.test.ts',
    'tests/project/harness.mjs',
    'tests/project/tools.test.mjs',
  ]),
  publicUI: [core + 'navigation.ts', core + 'index.ts'],
  publicTests: ['../../tests/ui-navigation.test.tsx'],
  demo: files.filter((f) => !checks.test(f)),
  verification: files.filter((f) => checks.test(f)),
}
for (const [name, paths] of Object.entries(groups)) {
  let bytes = 0,
    lines = 0
  for (const path of paths) {
    const file = root + path
    let source = await readFile(file, 'utf8')
    if (path === core + 'index.ts')
      source = source.split('\n').find((x) => x.includes('navigation.js')) + '\n'
    bytes += Buffer.byteLength(source)
    lines +=
      (await format(source, { ...(await resolveConfig(file)), filepath: file })).split('\n').length - 1
  }
  console.log({ name, files: paths.length, bytes, lines })
}
