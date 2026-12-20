import { mkdir, copyFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const source = resolve(import.meta.dirname, '../../../docs/features/entity-modeling-language/examples')
const files = {
  character: 'character/encounter.ts',
  inventory: 'inventory/inventory.ts',
  equipment: 'equipment/equipment.ts',
  guild: 'guild/guild.ts',
  spaceship: 'spaceship/spaceship.ts',
  factory: 'factory/factory.ts',
}

// Only these fixed, reviewed example modules are executed. Both their engine
// imports and the commands in the consumer must resolve to its installed tar.
export async function models(consumer) {
  const base = consumer ? join(consumer, 'model-examples') : source
  if (consumer) {
    for (const file of Object.values(files)) {
      const dest = join(base, file)
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(join(source, file), dest)
    }
    await writeFile(join(base, 'engine.mjs'), "export * from 'everlight-engine/composition'\n", {
      flag: 'wx',
    })
  }
  const engine = consumer
    ? await import(pathToFileURL(join(base, 'engine.mjs')).href)
    : await import('everlight-engine/composition')
  const modules = await Promise.all(
    Object.entries(files).map(async ([key, file]) => [
      key,
      await import(pathToFileURL(join(base, file)).href),
    ]),
  )
  return { engine, ...Object.fromEntries(modules) }
}
