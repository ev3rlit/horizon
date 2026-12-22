import assert from 'node:assert/strict'
import { chapters } from './company'
import { expedition, strategies } from './pilots'
const count = Number(process.argv[2] ?? 12)
assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 999959)
const data = Array.from({ length: count }, (_, i) => 41 + i).flatMap((seed) =>
  chapters.flatMap((_, chapter) => strategies.map((style) => expedition(seed, chapter, style))),
)
console.log(JSON.stringify(data, null, 2))
