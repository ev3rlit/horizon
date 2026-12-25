import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const config = {
  compilerOptions: {
    target: 'ES2023',
    module: 'NodeNext',
    strict: true,
    types: [],
    rootDir: 'src',
    outDir: 'dist',
  },
  include: ['src'],
}
const manifest = {
  name: 'garden',
  version: '1.0.0',
  type: 'module',
  exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
}

/** A disposable workspace. `undefined` removes a file. */
export function workspace(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'functions-')))
  const write = (changes: Record<string, string | undefined>) => {
    for (const [name, text] of Object.entries(changes)) {
      const path = join(root, name)
      if (text === undefined) rmSync(path)
      else {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
      }
    }
  }
  write({ 'package.json': JSON.stringify(manifest), 'tsconfig.json': JSON.stringify(config), ...files })
  return { root, write, [Symbol.dispose]: () => rmSync(root, { recursive: true, force: true }) }
}
export const withExports = (exports: unknown) => JSON.stringify({ ...manifest, exports })
export const entry = (name: string) => ({
  types: `./dist/${name}.d.ts`,
  import: `./dist/${name}.js`,
})
