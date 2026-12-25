/** Build step: derive the function index and replace the previous one only
 * after the new one is complete and valid. */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compileIndex, IndexError } from './compile.js'

const { values } = parseArgs({
  options: {
    root: { type: 'string', default: resolve(import.meta.dirname, '../../..') },
    output: { type: 'string', default: 'dist/core/functions.json' },
    undocumented: { type: 'string' },
  },
})
const root = resolve(values.root)
const output = resolve(root, values.output)
try {
  const index = compileIndex(root)
  if (values.undocumented) {
    const missing = index.functions.filter(
      (item) =>
        !item.summary &&
        [item.id, ...item.aliases].some((id) => id.startsWith(values.undocumented + '#')),
    )
    for (const { name, source } of missing) console.log(`${source.file}:${source.line} ${name}`)
    console.log(`${missing.length} functions in ${values.undocumented} have no description`)
  } else {
    const next = `${output}.${process.pid}.tmp`
    mkdirSync(dirname(output), { recursive: true })
    try {
      writeFileSync(next, JSON.stringify(index) + '\n')
      renameSync(next, output)
    } finally {
      rmSync(next, { force: true })
    }
    for (const { code, subject, message } of index.diagnostics)
      console.warn(`${code} · ${subject} · ${message}`)
    const documented = index.functions.filter((item) => item.summary).length
    const bytes = readFileSync(output).length
    console.log(
      `${index.functions.length} functions (${documented} described) from ${index.modules.length} modules, ${Math.round(bytes / 1024)} KB`,
    )
  }
} catch (error) {
  if (!(error instanceof IndexError)) throw error
  for (const { code, subject, message } of error.diagnostics)
    console.error(`${code} · ${subject} · ${message}`)
  process.exitCode = 1
}
