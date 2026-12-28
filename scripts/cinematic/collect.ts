/** Write one run from independent JSONL event producers without synthesizing timestamps or evidence. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { collector, type Meta, type Event } from './measure.js'

const [file, destination] = process.argv.slice(2)
if (!file || !destination) throw new Error('collect.ts meta.json run.jsonl < events.jsonl')
const meta: Meta = JSON.parse(readFileSync(file, 'utf8'))
const run = collector(meta)
let count = 0
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const event: Event = JSON.parse(line)
  for (const [key, value] of Object.entries(meta)) {
    if (key === 'deviceGeneration' && (event.phase === 'gpu' || event.phase === 'complete')) continue
    if (Object.hasOwn(event, key) && event[key] !== value)
      throw new Error('mismatched ' + key + ' at ' + count)
  }
  run.tick(event)
  count++
}
if (!count) throw new Error('No observations to collect')
const raw = run.jsonl()
writeFileSync(destination, raw, { flag: 'wx' })
process.stdout.write(
  JSON.stringify({ file: destination, count, sha256: createHash('sha256').update(raw).digest('hex') }) +
    '\n',
)
