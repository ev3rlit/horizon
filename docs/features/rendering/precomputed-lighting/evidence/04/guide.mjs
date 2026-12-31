// Compile the actual code blocks together with the workspace types, then exercise
// both planning targets without opening a device or recording a displayed frame.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import { createRecordingDevice } from '@everlight/rendering/device'
import { freezeFrame } from '@everlight/rendering/offline'
import * as room from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
const doc = readFileSync('docs/guides/rendering/hybrid-lighting.ko.md', 'utf8')
const blocks = [...doc.matchAll(/```ts\n([\s\S]*?)\n```/g)].map((m) => m[1])
assert.equal(blocks.length, 3)
const folder = resolve('artifacts/hybrid-lighting/04')
mkdirSync(folder, { recursive: true })
const dir = mkdtempSync(join(folder, 'guide-'))
const inputs = blocks.map((s, i) => {
  const file = join(dir, 'example' + i + '.mts')
  writeFileSync(file, s + '\n')
  return file
})
const config = join(dir, 'tsconfig.json')
writeFileSync(
  config,
  JSON.stringify({
    extends: resolve('docs/features/rendering/precomputed-lighting/fixtures/02/tsconfig.json'),
    include: inputs,
  }),
)
execFileSync('node_modules/.bin/tsc', ['-p', config], { stdio: 'inherit' })
const [policies, virtual, viewer] = await Promise.all(inputs.map((p) => import(pathToFileURL(p).href)))
const source = {
  camera: room.sphereCamera,
  world: room.sphereWorld(),
  document: room.lit('guide'),
  size: [1920, 1080],
}
const frame = freezeFrame(source, {
  time: 0,
  sky: { horizon: [300, 340, 400], zenith: [750, 800, 850] },
})
for (const compute of [false, true]) {
  const d = createRecordingDevice({ compute })
  try {
    for (const [name, policy] of Object.entries({ ...policies, ...virtual })) {
      const plan = render.compile(lighting.compose(source.document, policy), d.capabilities)
      assert.equal(
        plan.passes.some((p) => p.pass.id === 'horizon.collect'),
        ['atrium', 'manual'].includes(name),
      )
      assert.equal(
        plan.modules.some((m) => m.id === 'horizon.exposure'),
        name === 'atrium',
      )
    }
    const session = await viewer.compare(d, frame)
    try {
      const direct = await session.draw(frame, 'direct', 0)
      assert.equal(direct.cache, null)
      const hybrid = await session.draw(frame, 'hybrid', 0)
      assert.equal(hybrid.cache.published, 0)
      assert.equal(hybrid.scene.rebuilds, 1)
      const bank = await session.draw(frame, 'virtual', 0)
      assert.equal(bank.scene.rebuilds, 1)
      assert(bank.cache.virtual)
      let selected = false
      for (let i = 0; i < 8 && !selected; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        selected = !!(await session.draw(frame, 'virtual', 0)).cache.virtual.selection
      }
      assert(selected)
      assert.equal((await session.draw(frame, 'direct', 0)).scene.rebuilds, 1)
    } finally {
      session.dispose()
    }
    console.log('guide', compute, Object.keys({ ...policies, ...virtual }), 'A → B → V → A')
  } finally {
    d.dispose()
  }
}
