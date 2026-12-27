import { fileURLToPath } from 'node:url'
const folder = fileURLToPath(new URL('.', import.meta.url))
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
process.argv.push('--editor', '--editor-project=' + folder)
await import('../../desktop/dev.mjs')
