import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

const trial = JSON.parse(process.argv[2])
const now = performance.now.bind(performance)
const loadStart = now()
const { run } = await import(join(process.cwd(), 'main.mjs'))
const loadMs = now() - loadStart
const result = await run(trial)
writeFileSync(process.argv[3], JSON.stringify({ trial, loadMs, ...result }), { flag: 'wx' })
