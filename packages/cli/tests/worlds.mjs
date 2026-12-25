// Compare the CLI host against the repository's published core and example relief loader.
// Run sequentially so only one large terrain and its renderer are live at once.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileExample } from '../../../examples/compile.mjs'

const root = resolve(import.meta.dirname, '../../..')
const engine = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const { parseWorld, evaluate, timeline } = await import(
  pathToFileURL(join(root, engine.exports['./core'].import)).href
)
const output = join(root, 'artifacts/cli/worlds')
await mkdir(output, { recursive: true })
const files = (await readdir(join(root, 'examples/studio/worlds')))
  .filter((name) => /^\d+-.*\.json$/.test(name))
  .sort()
assert.ok(files.includes('01-boreal.json'))
const results = []
for (const file of files) {
  const path = 'examples/studio/worlds/' + file
  const world = parseWorld(await readFile(join(root, path), 'utf8'))
  const response = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/cli/src/main.ts',
        'run',
        'world',
        '-f',
        path,
        '--at',
        '8s',
        '--request-id',
        file,
        '--json',
      ],
      { cwd: root, encoding: 'utf8', timeout: 90000 },
    ),
  )
  assert.ok(response.ok)
  const { geometry, frame } = response.value
  const data = await compileExample(world)
  assert.deepEqual(
    { ...geometry, relief: geometry.relief.length },
    {
      triangles: data.terrain.indices.length / 3,
      sections: data.sections.length,
      plants: data.plants.length,
      rocks: data.rocks.length,
      relief: world.terrain.elevation ? (world.terrain.elevation.surround ? 2 : 1) : 0,
    },
  )
  const playback = world.simulation && timeline(world.simulation, world.seed)
  try {
    const { t, pose, sun, environment, render } = evaluate(world, 8, undefined, playback)
    assert.deepEqual(frame, { t, pose, sun, environment, render })
    assert.equal(frame.t, 8)
    if (playback && world.simulation.enabled !== false)
      assert.deepEqual(response.value.simulation.values, playback.inspect(8).values)
  } finally {
    playback?.dispose()
  }
  results.push({ file, ...geometry, t: frame.t })
  console.log(file, geometry.triangles, frame.t)
}
await writeFile(join(output, 'report.json'), JSON.stringify(results, null, 2) + '\n')
