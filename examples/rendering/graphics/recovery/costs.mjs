// Small offline companion to the screen viewer. Consume only the verified
// summary. The browser never fetches a file or recomputes a decision.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const dir = 'docs/features/graphics/v1/measurements/recovery/'
const { campaign } = JSON.parse(readFileSync(dir + 'audit.json'))
const file = dir + 'costs.js'
const parsed = JSON.stringify(campaign.rows)
assert.equal(campaign.rows.length, 16)
assert(!parsed.includes('<'))
const value = 'const roadResults = ' + parsed + '\n'
if (process.argv.includes('--write')) writeFileSync(file, value)
assert(readFileSync(file, 'utf8') === value, 'Run costs.mjs --write after verifying the audit')
console.log(campaign.rows.length, 'road comparisons')
