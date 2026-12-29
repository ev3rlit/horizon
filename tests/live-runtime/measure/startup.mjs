// Attribute the cost of the entry point before editing the existing CLI registry.
// Use actual bundle imports in dependency order, not the source-mode launcher.
import { resolve, dirname } from 'node:path'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { build, now, shot } from './common.mjs'

const main = await readFile(build, 'utf8')
const moduleAt = (name) => pathToFileURL(resolve(dirname(build), name))
const shared = [...main.matchAll(/(?:from\s+|import\s+)["'](\.\/chunk-[^"']+)["']/g)].map((x) => x[1])
const loaded = main.match(/import\(["'](\.\/live-[A-Z0-9]+\.mjs)["']\)/)
const started = now()
for (const file of shared) await import(moduleAt(file))
const common = now()
await import(moduleAt('./node.mjs'))
const environment = now()
const project = await import(moduleAt('./index.mjs'))
const imported = now()
const registry = project.createRegistry()
const registered = now()
const scoped = await import(moduleAt(loaded[1]))
const live = scoped.liveResource(() => {
  throw Error('timing should never call the network')
})
registry.register(live)
const complete = now()
console.log(
  JSON.stringify({
    shared: shot(common - started),
    environment: shot(environment - common),
    project: shot(imported - environment),
    registry: shot(registered - imported),
    live: shot(complete - registered),
    total: shot(complete - started),
    resources: registry.list().length,
  }),
)
