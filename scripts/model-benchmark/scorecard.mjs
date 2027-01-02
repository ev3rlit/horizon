// Deliberately separate from the HTML. Run only after a reviewer submits their ballot.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
const [round, ballot] = process.argv.slice(2)
if (!round || !ballot) throw Error('Provide the round directory and the reviewer-provided JSON file.')
const directory = resolve(round, 'private')
const parse = (path) => JSON.parse(readFileSync(path, 'utf8'))
const received = parse(ballot)
const assignment = parse(join(directory, 'assignment.json'))
const questions = ['전체 유사성', '구조', '세부 질감', '표면 반응']
assert.equal(received.review, assignment.id, 'Wrong review')
const names = Object.keys(assignment.ids)
assert.deepEqual(Object.keys(received.answers).sort(), names.toSorted(), 'Unknown ballot labels')
for (const name of names) {
  const answer = received.answers[name]
  assert.equal(typeof answer.note, 'string')
  assert.deepEqual(Object.keys(answer.ratings).sort(), questions.toSorted(), 'Rate or defer every item')
  for (const score of Object.values(answer.ratings)) {
    assert.ok(score === null || (Number.isInteger(score) && score >= 1 && score <= 5), 'Invalid score')
  }
}
const { records } = parse(join(directory, 'results.json'))
const combined = names.map((name) => {
  const record = records.find((r) => r.dir === assignment.ids[name])
  assert.ok(record?.blind === name && record.status === 'replayed')
  return { label: name, review: received.answers[name], ...record }
})
const file = join(directory, 'reviewed-' + Date.now() + '.json')
writeFileSync(file, JSON.stringify({ ballot: received, combined }, null, 2), { flag: 'wx', mode: 0o600 })
console.log('Joined a complete ballot in', file)
