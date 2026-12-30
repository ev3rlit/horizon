import { join } from 'node:path'
const start = performance.now()
const { run, profile } = await import(join(process.cwd(), 'main.mjs'))
const loaded = performance.now()
const runtimeVersion = process.versions.bun ?? process.versions.node
const info = { runtimeVersion, version: process.version, loadMs: loaded - start }
const trial = JSON.parse(process.argv[2])
const result = trial ? await run(trial, process.argv[3] === 'short') : profile()
process.stdout.write(JSON.stringify({ ...info, ...result }))
