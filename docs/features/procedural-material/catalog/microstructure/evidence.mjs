// Compact the large observation ledgers, retaining the original newline
// boundaries. Compare decompressed bytes so zlib versions cannot change identity.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { hash } from '../improvement/reference.mjs'
const path = (name) => new URL(name, import.meta.url)
export const bytesOf = (name) => {
  const bytes = readFileSync(path(name))
  return name.endsWith('.gz') ? gunzipSync(bytes) : bytes
}
export const receipt = (name) => JSON.parse(bytesOf(name))
export const log = (name, certificate) => {
  const bytes = bytesOf(name)
  if (certificate) assert.deepEqual({ sha256: hash(bytes), bytes: bytes.length }, certificate, name)
  return bytes
    .toString('utf8')
    .trimEnd()
    .split('\n')
    .map((v) => JSON.parse(v))
}
// Consumers outside this measurement still have to match the verified release.
export function sealedLog(name) {
  const proof = receipt('report.json').certificates[name]
  assert.ok(proof, 'Uncertified ledger ' + name)
  return log(name, proof)
}
export const linesOf = (rows) => rows.map((row) => JSON.stringify(row) + '\n').join('')
export function store(name, contents, create) {
  const bytes = Buffer.from(contents)
  if (create && !existsSync(path(name))) {
    const disk = name.endsWith('.gz') ? gzipSync(bytes, { level: 6 }) : bytes
    writeFileSync(path(name), disk, { flag: 'wx' })
  }
  const pin = hash(bytes)
  assert.equal(hash(bytesOf(name)), pin, name)
  return { sha256: pin, bytes: bytes.length }
}
