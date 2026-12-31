// T11. Exercise the real offline builder. Only the test HTML goes to a
// temporary directory, so an unsuccessful comparison cannot publish a game.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { assemble } from '../examples/giraffe-spin/build.mjs'
import { game, spin } from '../examples/giraffe-spin/motion.js'
import { pasture } from '../examples/giraffe-spin/feeding.js'
import { groundCover, grassland, patch } from '../examples/giraffe-spin/savanna.js'

const dir = fileURLToPath(new URL('../examples/giraffe-spin/', import.meta.url))
const reference = await readFile(join(dir, 'index.html'), 'utf8')
const originalWind = await readFile(join(dir, 'wind.generated.js'), 'utf8')
const fixture = await mkdtemp(join(tmpdir(), 'everlight-offline-'))
const hash = (text) => createHash('sha256').update(text).digest('hex')

function comparePage({ animal, html, generated, metafile, generationMs }, servings, mode) {
  const { edges, targets } = animal.abilities
  const transitions = Object.values(edges).flat()
  const failures = transitions.filter((i) => i === -1).length
  const observed = [targets.length, Object.keys(edges).length, transitions.length - failures, failures]
  assert.deepEqual(observed, servings === 8 ? [51, 9, 171, 288] : [31, 9, 107, 172])
  assert.equal(animal.rig.length, servings + 1)
  assert.equal(generated, originalWind)
  const outputs = Object.values(metafile.outputs)
  assert.equal(outputs.length, 1)
  const [output] = outputs
  assert.deepEqual(output.imports, [])
  const implementations = Object.entries(output.inputs)
    .filter(
      ([name, info]) =>
        info.bytesInOutput > 0 &&
        name !== '<define:MODEL>' &&
        !name.startsWith('examples/giraffe-spin/'),
    )
    .map(([name]) => name)
    .sort()
  assert.deepEqual(implementations, [
    'packages/trajectory/src/predict.ts',
    'packages/trajectory/src/vector.ts',
  ])
  const compressed = Buffer.from(animal.data, 'base64')
  console.log(
    JSON.stringify({
      mode,
      servings,
      states: observed[0],
      events: observed[1],
      accepted: observed[2],
      rejected: failures,
      htmlBytes: Buffer.byteLength(html),
      tableBytes: Buffer.byteLength(JSON.stringify(animal.abilities)),
      windBytes: Buffer.byteLength(generated),
      modelBytes: gunzipSync(compressed).length,
      modelGzipBytes: compressed.length,
      generationMs,
      hash: hash(html),
      implementations,
    }),
  )
}

// The four-meal edit changes both the finite table and physical growth
// samples. Exercise the same contact and interrupted jump in the real host.
function confirmMeals(animal, servings) {
  const still = { horizontal: 0, vertical: 0, sprint: false, yaw: 0, pitch: 0.058, zoom: 1, aspect: 1.6 }
  for (const [jump, eaten, hz] of [
    [1.259, 0, 0],
    [1.261, 1, 0],
    [0, 1, 10],
    [0, 1, 30],
    [0, 1, 60],
    [0, 1, 0],
  ]) {
    const food = pasture()
    for (const x of [-patch, 0])
      for (const z of [-patch, 0]) {
        const { shoots, crownFloats } = grassland(x, z)
        food.add(groundCover(x, z), false, () => {})
        food.add(shoots.subarray(0, crownFloats), true, () => {})
      }
    const bite = food.bite
    let calls = 0
    food.bite = (...args) => {
      calls++
      return bite(...args)
    }
    const play = game(animal, spin, food)
    play.eat()
    if (jump) {
      play.update(jump, still)
      play.jump()
    }
    const steps = hz ? 4.2 * hz : 1
    let last
    for (let i = 0; i < steps; i++) last = play.update(4.2 / steps, still)
    assert.equal(calls, eaten)
    assert.equal(last.age, eaten / servings)
    if (jump || hz) continue
    for (let n = 2; n <= servings; n++) {
      play.eat()
      assert.equal(play.update(4.2, still).age, n / servings)
    }
    play.evolve()
    assert.equal(play.update(spin.seconds, still).age, 0)
  }
}

try {
  const tests = (await readdir(dir))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => join(dir, name))
  execFileSync(process.execPath, ['--import', 'tsx', '--test', ...tests], { stdio: 'inherit' })
  const original = await assemble(8, 'full')
  comparePage(original, 8, 'full')
  assert.equal(
    hash(original.html),
    hash(reference),
    'Full build must reproduce the shipped offline game',
  )
  let restored
  for (const servings of [8, 4, 8]) {
    const page = await assemble(servings)
    comparePage(page, servings, 'selected')
    assert.equal(page.animal.data, original.animal.data, 'No mesh or compression change')
    if (servings === 8) {
      assert.equal(hash(page.html), hash(original.html))
      restored = page.html
    } else {
      assert.notEqual(hash(page.html), hash(original.html))
    }
    confirmMeals(page.animal, servings)
  }
  const output = join(fixture, 'index.html')
  await writeFile(output, restored)
  execFileSync(process.execPath, [join(dir, 'verify.mjs')], {
    stdio: 'inherit',
    env: { ...process.env, URL_TO_TEST: pathToFileURL(output).href },
  })
} finally {
  await rm(fixture, { recursive: true, force: true })
}
