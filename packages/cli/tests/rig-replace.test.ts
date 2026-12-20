import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileRig,
  constrain,
  drive,
  joint,
  offset,
  reach,
  rig,
  skeleton,
  slide,
  space,
  twoBone,
} from '../../../src/engine/animation/index.js'
import { unwrap } from '../src/index.js'
import { root } from './process.js'
import { project } from './sessions.js'

const arm = skeleton(
  space('Arm', 'm'),
  joint('Shoulder', null),
  joint('Elbow', 'Shoulder', offset('m', 0.5, 0, 0)),
  joint('Wrist', 'Elbow', offset('m', 0.5, 0, 0)),
  joint('Handle', null, offset('m', 0.9, 0, 0), slide('x', drive('clearance', 'm'))),
)
const motion = parse(readFileSync(root + 'packages/cli/examples/stride.clip.yaml', 'utf8'))
const chain = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const original = constrain(rig(arm, motion), reach(chain, 'Handle', 'clamp'))

test('replacing motion or skeleton keeps the original reach operation and recompiles its joint references', async (t) => {
  const { dir, call } = await project(t)
  const file = 'arm.rig.json'
  const value = JSON.stringify(original)
  await writeFile(join(dir, file), value)
  const compose = ['compose', 'rig', '-f', file]
  for (const [flag, part] of [
    ['--motion', motion],
    ['--skeleton', arm],
  ] as const) {
    const updated = call([...compose, flag, '-'], 0, JSON.stringify(part)).value
    assert.deepEqual(updated, original)
    assert.deepEqual(unwrap(compileRig(updated).read(0)).joints.Wrist.position, [0.9, 0, 0])
  }
  const incomplete = { ...arm, joints: arm.joints.slice(0, 3) }
  const invalid = call([...compose, '--skeleton', '-'], 1, JSON.stringify(incomplete))
  assert.equal(invalid.error.code, 'animation.joint')
  assert.deepEqual(invalid.error.path, ['constraints', 0, 'target'])
  assert.deepEqual(invalid.locations[0].source, invalid.error.path)
  assert.equal(invalid.locations[0].file, file)
  assert.equal(readFileSync(join(dir, file), 'utf8'), value)
})
