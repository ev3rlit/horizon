// Run once per exported build, in its own Node process. No browser or GPU.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { schedule } from '../../../../../../examples/procedural-modeling/pickup/comparison-v5.ts'

const dir = resolve(process.argv[2])
const sample = 'examples/procedural-modeling/pickup/'
const engine = 'packages/engine/src/modeling/'
const load = (name: string) => import(pathToFileURL(resolve(dir, name + '.ts')).href)
const revision = readFileSync(resolve(dir, 'revision'), 'utf8').trim()
const portable = existsSync(resolve(dir, sample + 'talus.model.json'))
const { defaults, read } = await load(sample + 'parameters')
const legacy = portable ? undefined : await load(sample + 'edits')
const api = portable ? await load(sample + 'declarative') : await load(sample + 'truck')
const source = portable ? await load(engine + 'project-source') : undefined
const compiler = portable ? await load(engine + 'project-plan') : undefined
const times: Record<string, number[]> = {}
function measure<T>(key: string, job: () => T): T {
  const start = performance.now()
  const result = job()
  ;(times[key] ??= []).push(performance.now() - start)
  return result
}
const text: string = portable
  ? measure('file', () => readFileSync(resolve(dir, sample + 'talus.model.json'), 'utf8'))
  : legacy.serialize(defaults)
function open() {
  if (!portable) {
    const values = measure('read', () => legacy.parse(text))
    const truck = measure('openDeck', () => api.truck(values))
    measure('evaluate', () => truck.evaluate(values))
    return truck
  }
  const input = measure('read', () => read(source.readModelProjectSync({ packageText: text })))
  const plan = measure('compile', () => read(compiler.compileModelProject(input)))
  const truck = measure('openAndEvaluate', () => api.projectTruck(plan))
  assert.equal(read(source.packModelProject(truck.document.read().source)), text)
  return truck
}
const truck = open()
const requests = []
for (let i = 0; i < 6; i++) {
  const [from, to] = i % 2 ? [2080, 1580] : [1580, 2080]
  for (const { type, value } of schedule(from, to).slice(1)) {
    const preview = type === 'mouseMoved'
    const row = measure(preview ? 'preview' : 'detail', () =>
      truck.evaluate({ ...defaults, bedLength: value }, preview),
    )
    assert.equal(row.dimensions.bedLength, value)
    assert.equal(row.artifact.meshes.length, 107)
    assert.equal(row.artifact.instances.length, 198)
    requests.push({ value, preview, rebuilt: row.rebuilt })
  }
}
truck.dispose()
const usage = process.resourceUsage()
console.log(
  JSON.stringify({
    revision,
    node: process.version,
    portable,
    sha256: createHash('sha256').update(text).digest('hex'),
    bytes: Buffer.byteLength(text),
    times,
    requests,
    maxRssKiB: usage.maxRSS,
  }),
)
