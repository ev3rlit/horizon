import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { invalid } from './diagnostics.js'
import { hashContent } from './hash.js'
import { indexSchema, type CurrentIndex } from './schema.js'

/** The destination is untouched until the exact bytes to publish pass the loader. */
export function publishIndex(output: string, index: CurrentIndex, write = writeFileSync) {
  const next = output + '.' + randomUUID() + '.tmp'
  mkdirSync(dirname(output), { recursive: true })
  const fd = openSync(next, 'wx')
  try {
    try {
      write(fd, JSON.stringify(index) + '\n')
    } finally {
      closeSync(fd)
    }
    const result = indexSchema.safeParse(JSON.parse(readFileSync(next, 'utf8')))
    if (!result.success || result.data.schemaVersion !== 3) invalid(output, 'Invalid index')
    const { hash, ...body } = result.data
    if (hash !== index.hash || hash !== hashContent(body)) invalid(output, 'Index hash mismatch')
    renameSync(next, output)
  } finally {
    rmSync(next, { force: true })
  }
}
