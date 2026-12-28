import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCar, buildV4 } from './car'
import { saveV4, readV4 } from './project-v4'
import { stripe } from './reflection'
import { bakeDoorAtlas, verifyDoorMips } from './atlas'
import { motion as trajectory } from './camera'
import { rallyLod } from './lod'
import { compareMasks, compareMotion, compareTargets } from './compare'
import { checkClearance } from './clearance'
import { checkSeams } from './seams'
import { saveProject, readProject, replayEdits } from './editing'
import { base, edited } from './parts'
import { exportCar, verifyCarGlb, writeCarGlb } from './export'
import { dimensions, schedule } from './shots'

const example = fileURLToPath(new URL('.', import.meta.url))
const design = fileURLToPath(
  new URL('../../../docs/features/procedural-modeling/verification/v3/design/', import.meta.url),
)
const git = (...args: string[]) => execFileSync('git', args, { cwd: example, encoding: 'utf8' }).trim()
export const buildId = () => git('rev-parse', 'HEAD')
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const file = (path: string) => digest(readFileSync(path))
const json = (x: unknown) => JSON.stringify(x) + '\n'
const put = (path: string, x: unknown) => writeFileSync(path, json(x), { flag: 'wx' })
function identity() {
  const names = ['datum.json', 'finish.test.mts', 'limits.json', 'joint.source.json']
  return {
    build: buildId(),
    node: process.versions.node,
    seed: 42,
    definition: 'workshop@4',
    inputs: Object.fromEntries(names.map((n) => [n, file(join(design, n))])),
    schedule: digest(json(schedule().map((f) => ({ ...f, size: dimensions(f) })))),
  }
}
export function summarize(pairs: ReturnType<typeof compareMotion>) {
  assert.equal(pairs.length, 600)
  assert.ok(
    pairs.every(
      (p, i) =>
        p.index === i && p.rays.length === 45 && p.matches === p.rays.filter((r) => r.matches).length,
    ),
  )
  const reduced = pairs.filter((p) => p.level === 1).length
  const matches = pairs.reduce((sum, p) => sum + p.matches, 0)
  const maximum = Math.max(...pairs.map((p) => p.errorPx))
  return {
    frames: pairs.length,
    reduced,
    matches,
    maximum,
    pass:
      matches === 27000 &&
      maximum <= 1 &&
      reduced > 0 &&
      pairs[0].level === 0 &&
      pairs.at(-1)!.level === 0 &&
      pairs.every((p) => p.openings),
  }
}
async function evaluate(root: string, replay: boolean, joint = false) {
  const raw = (name: string, data: string) => {
    const path = join(root, name)
    if (replay) assert.equal(file(path), digest(data), 'Changed data ' + name)
    else writeFileSync(path, data, { flag: 'wx' })
    return digest(data)
  }
  const inputs = identity()
  const outputs = []
  let clear = true
  for (const [label, expected] of [
    ['base', base],
    ['edited', edited],
  ] as const) {
    const project = join(root, label)
    const destination = join(root, label + '-static')
    if (!replay) {
      if (joint) {
        const rev = await saveV4(project, base)
        if (label === 'edited') {
          const revision = await saveV4(project, expected, rev)
          put(join(root, 'edits.json'), { revision, state: expected, from: rev })
        }
      } else if (label === 'base') await saveProject(project, base)
      else put(join(root, 'edits.json'), await replayEdits(project))
    }
    const opened = joint ? await readV4(project) : undefined
    const { revision, state } = opened ?? readProject(project)
    if (label === 'edited') {
      const edits = JSON.parse(readFileSync(join(root, 'edits.json'), 'utf8'))
      assert.deepEqual(edits.state, state)
      assert.equal(edits.revision, revision)
      if (!joint)
        assert.deepEqual(
          edits.steps.map((step: { operation: string }) => step.operation),
          ['mirror', 'flare', 'finish', 'rim', 'redo'],
        )
    }
    assert.deepEqual(state, expected, 'Different reopened assembly')
    const car = opened?.car ?? buildCar(state)
    const clearance = checkClearance(car)
    const seams = checkSeams(car)
    const seamsHash = raw(label + '-seams.json', json(seams))
    clear = clear && clearance.passed && seams.pass
    const witness = raw(label + '-clearance.json', json(clearance))
    const path = join(destination, 'car.glb')
    const delivered = replay ? exportCar(car, state) : await writeCarGlb(destination, car, state)
    const bytes = readFileSync(path)
    assert.ok(bytes.equals(delivered.bytes), 'Changed GLB')
    await verifyCarGlb(car, state, { ...delivered, bytes })
    assert.deepEqual(
      JSON.parse(readFileSync(path + '.json', 'utf8')),
      JSON.parse(json({ ...delivered.report, state })),
    )
    const a = car.artifact()
    outputs.push({
      label,
      state,
      revision,
      ...(opened
        ? {
            source: opened.table.sourceDigest,
            assembly: opened.table.assemblyDigest,
            photo: opened.photo,
            losses: delivered.report.losses.length,
          }
        : {}),
      prototypes: a.meshes.length,
      instances: a.instances.length,
      triangles: a.instances.reduce((n, i) => n + i.mesh.indices.length / 3, 0),
      clearance: {
        ...clearance.counts,
        failures: clearance.failures.length,
        near: clearance.near,
        witness,
      },
      seams: { pass: seams.pass, sha256: seamsHash },
      glb: { bytes: bytes.length, sha256: digest(bytes) },
    })
  }
  const car = joint ? buildV4() : buildCar()
  const corner = joint ? stripe(car.artifact()) : null
  const overlays: Record<string, string> = {}
  const masks = compareMasks(car, (view, svg) => {
    overlays[view] = raw(view + '.svg', svg)
  })
  const targets = compareTargets(car)
  const pairs = compareMotion(car)
  const motion = summarize(pairs)
  const trace = raw('motion.json', json(pairs))
  const { state, camera } = trajectory(399)
  const atlas = bakeDoorAtlas(car, rallyLod(car).update(state, camera).artifact)
  const transfer = { coverage: atlas.coverage, mips: verifyDoorMips(atlas) }
  const evidence = {
    ...inputs,
    transfer,
    ...(corner ? { series: 'rally07-v4', corner } : {}),
    edits: file(join(root, 'edits.json')),
    outputs,
    overlays,
    masks,
    targets,
    motion,
    trace,
  }
  const cpu =
    clear &&
    (!corner || corner.max <= 1.1112955 * 0.9) &&
    motion.pass &&
    targets.length === 12 &&
    targets.every((t) => t.pass)
  return { ...evidence, cpu, complete: cpu && Object.values(masks).every((m) => m.pass) }
}
export async function prepareV4(root: string, replay = false) {
  const result = await evaluate(root, replay, true)
  const path = join(root, 'rally07-v4-prepared.json')
  if (replay) assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), JSON.parse(json(result)))
  else put(path, result)
  return result
}

export async function prepare(root: string) {
  mkdirSync(root)
  const log = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--test',
      '--test-concurrency=1',
      'car.test.ts',
      'editing.test.ts',
      'control.test.ts',
      'ledger.test.ts',
      'measurement.test.ts',
    ],
    { cwd: example, encoding: 'utf8' },
  )
  assert.ok(/pass [1-9]|# pass [1-9]/.test(log), 'Missing test output')
  writeFileSync(join(root, 'recording.txt'), log, { flag: 'wx' })
  const result = await evaluate(root, false)
  put(join(root, 'prepare.json'), { ...result, recording: digest(log) })
  return result
}
export function preflight(root: string) {
  const p = JSON.parse(readFileSync(join(root, 'prepare.json'), 'utf8')) as Awaited<
    ReturnType<typeof prepare>
  > & { recording: string }
  for (const [key, value] of Object.entries(identity()))
    assert.deepEqual(p[key as keyof typeof p], value, 'Wrong ' + key)
  assert.equal(p.recording, file(join(root, 'recording.txt')))
  assert.equal(p.trace, file(join(root, 'motion.json')))
  assert.ok(p.cpu, 'CPU preflight failed')
  return p
}
export async function replayPreparation(root: string) {
  const p = preflight(root)
  const recalculated = await evaluate(root, true)
  assert.deepEqual(
    p,
    JSON.parse(json({ ...recalculated, recording: p.recording })),
    'Invalid CPU evidence',
  )
  return recalculated
}
