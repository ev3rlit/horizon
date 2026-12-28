// Independent of the editor reader and the training code. Compare outcomes, not ZIP bytes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
function outcomes(root) {
  const bytes = (name) => readFileSync(join(root, name))
  const json = (name) => JSON.parse(bytes(name))
  const inputs = json('inputs.json')
  const done = json('completed.json')
  const report = json('run/train.json')
  assert.equal(done.id, inputs.id)
  assert.deepEqual(done.report, report)
  assert.equal(inputs.space_sha256, sha(bytes('spec/space.json')))
  assert.equal(inputs.spec_sha256, sha(bytes('spec/spec.json')))
  assert.equal(report.modelSeed, 71)
  assert.equal(report.transitions, 64)
  assert.equal(report.observations, 68)
  assert.equal(report.episodes, 16)
  const result = {
    task: inputs.task,
    space: inputs.space_sha256,
    spec: inputs.spec_sha256,
    modelSeed: report.modelSeed,
    schedule: report.schedule,
    transitions: json('run/transitions.json'),
    recommendations: {},
    evaluations: {},
    records: {},
  }
  assert.equal(result.transitions.length, 64)
  for (const stage of ['before', 'after']) {
    const path = 'run/' + stage + '/'
    const hashes = json(path + 'hashes.json')
    assert.equal(sha(bytes(path + 'hashes.json')), report[stage])
    assert.equal(sha(bytes(path + 'probes.json')), hashes['probes.json'])
    const answers = json(path + 'probes.json')
    assert.deepEqual(answers.inputs, json('probes.json'))
    assert.equal(answers.actions.length, 64)
    result.recommendations[stage] = answers
    const evaluated = json('check-' + stage + '/evaluation.json')
    assert.equal(evaluated.bundleId, report[stage])
    result.evaluations[stage] = evaluated.journeys
  }
  for (const role of ['run', 'check-before', 'check-after']) {
    const filename = role + '/records.ndjson'
    const data = bytes(filename)
    if (role === 'run') assert.equal(done.files[filename], sha(data))
    const lines = data.toString().split('\n')
    assert.equal(lines.pop(), '')
    assert.equal(lines.length, role === 'run' ? 84 : 20)
    const decisions = new Map()
    const sessions = new Set()
    for (const line of lines) {
      const { token: t, slot, previous, request, event, session, recoveryOf } = JSON.parse(line)
      sessions.add(session)
      assert.equal(slot, t.slot)
      assert(!recoveryOf)
      const key = JSON.stringify([t.generation, t.episode, t.decision, slot])
      assert(!decisions.has(key), 'duplicate ' + role + ' ' + key)
      decisions.set(key, { token: t, previous, request, event })
    }
    assert.equal(sessions.size, 1)
    if (role === 'run') assert(sessions.has(report.session))
    result.records[role] = decisions
  }
  return result
}

export function compareRuns(leftFolder, rightFolder) {
  const left = outcomes(leftFolder)
  const right = outcomes(rightFolder)
  for (const key of ['task', 'space', 'spec', 'modelSeed', 'schedule'])
    assert.deepEqual(right[key], left[key], key)
  for (const role of Object.keys(left.records)) {
    for (const [key, edge] of left.records[role]) {
      const actual = right.records[role].get(key)
      assert(actual, 'missing ' + role + ' ' + key)
      for (const field of ['token', 'previous', 'request'])
        assert.deepEqual(actual[field], edge[field], role + ' ' + key + ' ' + field)
      assert.deepEqual(Object.keys(actual.event).sort(), Object.keys(edge.event).sort())
      for (const [field, value] of Object.entries(edge.event))
        assert.deepEqual(actual.event[field], value, role + ' ' + key + ' ' + field)
    }
  }
  for (const key of ['transitions', 'recommendations', 'evaluations'])
    assert.deepEqual(right[key], left[key], key)
  return {
    steps: left.transitions.length,
    decisions: left.records.run.size,
    recommendations: 128,
    checkGames: 8,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw Error('records-equivalence.mjs BASELINE CANDIDATE')
  console.log(compareRuns(process.argv[2], process.argv[3]))
}
