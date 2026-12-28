import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parity } from './parity'

const data = process.argv
  .slice(2)
  .map((path) => JSON.parse(readFileSync(join(path, 'report.json'), 'utf8')))
console.log(JSON.stringify(parity(data), null, 2))
