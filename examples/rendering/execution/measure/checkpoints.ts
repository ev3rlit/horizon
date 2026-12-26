import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { battle, take, tape, type Match } from '../battle'

type Commit = ReturnType<Match['read']>
function request(match: Match, maxTurns: number) {
  const { scope } = match.read()
  return {
    clock: 'sim',
    seq: 1,
    through: tape.final,
    inputs: [{ scope, source: ['attack'], clock: 'sim', at: tape.attackAt, revision: 1 }],
    maxTurns,
  }
}

// All stamps in this fixture are local to the east battle. Rebase the expected
// scope only, so an old generation leaking out of a restored session still fails.
const restored = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value, (key, v) => (key === 'generation' ? 2 : v)))

const full = battle('east')
const commits: Commit[] = []
full.subscribe((commit) => commits.push(commit))
const all = take(full.advance(request(full, 60)))
assert.equal(all.notices.length, 60)
assert.equal(commits.length, 60)
const final = take(full.snapshot())
const expected = restored({ commits, notices: all.notices, final })
full.dispose()

const stepped = battle('east')
let resumed = 0
for (let i = 0; i < commits.length; i++) {
  assert.deepEqual(take(stepped.advance(request(stepped, 1))).notices, [all.notices[i]])
  assert.deepEqual(stepped.read(), commits[i])
  const saved = JSON.parse(JSON.stringify(take(stepped.snapshot())))
  const copy = battle('east', false, saved)
  assert.equal(copy.read().scope.generation, 2)
  assert.deepEqual(copy.read().state, commits[i].state)
  const tail: Commit[] = []
  copy.subscribe((commit) => tail.push(commit))
  const remaining = request(copy, 60)
  const next = take(copy.advance(remaining))
  assert.deepEqual(next.notices, expected.notices.slice(i + 1))
  assert.deepEqual(tail, expected.commits.slice(i + 1))
  assert.equal(take(copy.advance(remaining)).notices.length, 0)
  assert.equal(tail.length, commits.length - i - 1)
  assert.deepEqual(take(copy.snapshot()), expected.final)
  resumed += tail.length
  copy.dispose()
}
assert.deepEqual(take(stepped.snapshot()), final)
stepped.dispose()
assert.equal(resumed, 1770)
console.log(
  JSON.stringify({
    tape,
    restoredCheckpoints: commits.length,
    resumed,
    trace: createHash('sha256')
      .update(JSON.stringify({ commits, notices: all.notices, final }))
      .digest('hex'),
  }),
)
