// Build core first, then node --import tsx tests/world-hosting/command-history.mjs
import assert from 'node:assert/strict'
import { buy, lookup, shop } from './command-fixture.mjs'
import { hz, seed, take } from './fixture.mjs'

const position = (step) => Math.round((step * 1_000_000) / hz)
const batches = 12
const rounds = 4
const columns = [
  'stage',
  'A',
  'F',
  'oldest',
  'retained',
  'pending',
  'cash',
  'outputs',
  'step',
  'positionUs',
]
function row(run, player, stage) {
  const {
    acceptedThrough: A,
    finalizedThrough: F,
    retained,
  } = take(run.host.inspect(player.scope.participantId))
  const { steps, elapsed: positionUs } = run.live.inspect(run.world)
  assert.equal(positionUs, position(steps))
  return [
    stage,
    A,
    F,
    retained[0]?.sequence ?? null,
    retained.length,
    run.pending(),
    run.state()[1],
    run.outputs.length,
    steps,
    positionUs,
  ]
}

function windowTrial(open, W, C) {
  const run = open()
  const { ada, host } = run
  const send = (q) => ada.exchange(q)
  const find = (n) => take(send(lookup(ada, buy(ada, n))))
  const points = []
  const width = Math.min(W, C)
  // Independent schedule, indexed by sequence. Only the first two buys can succeed.
  const slots = []
  let A = 0,
    F = 0,
    steps = 0,
    lookups = 0
  function accept() {
    const sequence = A + 1
    const reply = take(send(buy(ada, sequence)))
    assert.deepEqual([reply.kind, reply.sequence, reply.step], ['accepted', sequence, steps + 1])
    slots.push({ sequence, step: steps + 1, order: sequence - F })
    A = sequence
  }
  function advance() {
    run.step()
    F = A
    steps++
  }
  function check(stage, save = true) {
    const where = 'W=' + W + ' C=' + C + ' ' + stage + ' at A=' + A + ' F=' + F
    const { retained, ...progress } = take(host.inspect(ada.scope.participantId))
    assert.deepEqual(progress, { acceptedThrough: A, finalizedThrough: F, halted: false }, where)
    const offset = Math.max(0, F - W)
    assert.equal(retained.length, Math.min(F, W) + A - F, where)
    assert.deepEqual(retained, slots.slice(offset), where)
    assert.equal(run.pending(), A - F, where)
    const paid = Math.min(2, F)
    assert.deepEqual(run.state(), [8 - paid * 2, 20 - paid * 8, paid * 2], where)
    assert.deepEqual(
      run.outputs,
      slots.slice(0, paid).map((s) => [position(s.step - 1) / 1_000_000, 'supplied', 2]),
      where,
    )
    if (offset) {
      assert.equal(find(offset).kind, 'expired', where)
      assert.equal(send(buy(ada, offset)).error.code, 'network.expired', where)
    }
    assert.equal(find(A + 1).kind, 'notAccepted', where)
    // Check every live slot, including all requests from the just-closed step.
    for (const { sequence, step } of retained) {
      const reply = find(sequence)
      lookups++
      assert.equal(reply.sequence, sequence, where)
      assert.equal(reply.step, step, where)
      assert.equal(reply.kind, sequence > F ? 'accepted' : 'final', where)
      if (sequence <= F) {
        assert.equal(reply.status, sequence <= 2 ? 'applied' : 'rejected', where)
        if (sequence > 2) assert.equal(reply.code, 'supply.insufficient', where)
        assert.equal(reply.inputUs, position(step - 1), where)
        assert.deepEqual(reply.point, { steps: step, positionUs: position(step) }, where)
      }
    }
    if (save) points.push(row(run, ada, stage))
  }
  try {
    for (let i = 1; i < W; i++) {
      accept()
      advance()
    }
    check('W-1')
    accept()
    advance()
    check('W')
    accept()
    check('W+1 pending')
    assert.equal(find(1).kind, 'final')
    advance()
    check('W+1 final')
    assert.equal(find(1).kind, 'expired')
    for (let b = 0; b < batches; b++) {
      for (let j = 0; j < width; j++) accept()
      const pending = buy(ada, A)
      const full = row(run, ada, 'full')
      const rejected = [
        [buy(ada, A + 2), 'network.order'],
        [buy(ada, A, 3), 'network.conflict'],
        [lookup(ada, buy(ada, F, 3)), 'network.conflict'],
        [buy(ada, A + 1, 4), 'network.argument'],
        [buy(ada, A + 1), 'hosting.capacity'],
      ]
      for (const [q, code] of rejected) {
        const result = send(q)
        assert.equal(
          result.ok,
          false,
          'W=' + W + ' C=' + C + ' at A=' + A + ' F=' + F + ' expected ' + code,
        )
        assert.equal(result.error.code, code)
      }
      assert.deepEqual(take(send(pending)), find(A))
      assert.deepEqual(row(run, ada, 'full'), full)
      check('full', b === 0)
      advance()
      check('drained', b === batches - 1)
    }
    return { W, C, width, lookups, points }
  } finally {
    run.close()
  }
}

function shared(open) {
  const run = open()
  const { ada, host } = run
  const publish = []
  const errors = []
  const note = (stage) => publish.push(row(run, ada, stage))
  const reject = (player, q, code) => {
    const before = row(run, player, code)
    const result = player.exchange(q)
    assert.equal(result.error.code, code)
    assert.deepEqual(row(run, player, code), before)
    errors.push(result.error.code)
    note(code)
  }
  try {
    const bo = take(host.join('right', 'Bo'))
    const one = buy(ada)
    const two = buy(ada, 2)
    reject(bo, buy(bo), 'network.authority')
    assert.equal(take(host.inspect(bo.scope.participantId)).acceptedThrough, 0)
    reject(ada, { ...one, target: 'Counter' }, 'schema.invalid')
    reject(ada, two, 'network.order')
    assert.equal(run.pending(), 0)
    const first = take(ada.exchange(one))
    run.post('emptyStock', 1)
    note('post')
    // The client's first capacity error is lost. The same request is still unassigned.
    ada.exchange(two)
    assert.equal(take(ada.exchange(lookup(ada, two))).kind, 'notAccepted')
    reject(ada, two, 'hosting.capacity')
    reject(ada, buy(ada, 1, 3), 'network.conflict')
    assert.deepEqual(take(ada.exchange(one)), first)
    assert.equal(run.pending(), 2)
    run.step()
    note('step 1')
    assert.equal(take(ada.exchange(one)).status, 'applied')
    assert.equal(take(ada.exchange(two)).step, 2)
    note('retry')
    run.step()
    note('step 2')
    const denied = take(ada.exchange(two))
    assert.deepEqual([denied.status, denied.code], ['rejected', 'network.actionRejected'])
    const back = take(host.reconnect(ada.scope.participantId))
    assert.deepEqual(take(back.exchange(lookup(back, two))), { ...denied, epoch: 2 })
    assert.deepEqual(run.outputs, [[0, 'supplied', 2]])
    assert.equal(run.state()[1], 12)
    return { errors, points: publish, second: denied.code }
  } finally {
    run.close()
  }
}

function replace(open) {
  const run = open()
  const { ada, host } = run
  try {
    const old = buy(ada)
    take(ada.exchange(old))
    const next = take(host.join('left', 'Ada'))
    const reader = take(host.history(ada.scope.participantId))
    assert.notEqual(ada.scope.participantId, next.scope.participantId)
    assert.equal(next.exchange(lookup(next, old)).error.code, 'hosting.authority')
    assert.equal(take(reader.exchange(lookup(reader, old))).kind, 'accepted')
    const q = buy(next, 1, 1)
    take(next.exchange(q))
    assert.equal(next.exchange(buy(next, 2)).error.code, 'hosting.capacity')
    const slots = [ada, next].map((p) => take(host.inspect(p.scope.participantId)).retained[0].order)
    assert.deepEqual(slots, [1, 2])
    run.step()
    const results = [take(reader.exchange(lookup(reader, old))).status, take(next.exchange(q)).status]
    assert.deepEqual(results, ['cancelled', 'applied'])
    assert.equal(next.exchange(lookup(next, old)).error.code, 'hosting.authority')
    assert.deepEqual(run.outputs, [[0, 'supplied', 1]])
    assert.deepEqual(run.state(), [7, 16, 1])
    return { slots, results, points: [row(run, ada, 'retired'), row(run, next, 'current')] }
  } finally {
    run.close()
  }
}

function repeat(sample) {
  const first = sample()
  for (let i = 1; i < rounds; i++) assert.deepEqual(sample(), first)
  return first
}
const matrix = []
for (const W of [1, 2, 3, 8, 64, 257]) {
  for (const C of [W - 1, W, W + 1]) {
    if (C < 1) continue
    const open = shop({ history: W, capacity: C })
    matrix.push(repeat(() => windowTrial(open, W, C)))
  }
}
const small = shop({ history: 2, capacity: 2 })
console.log(
  JSON.stringify({
    seed,
    hz,
    rounds,
    batches,
    columns,
    matrix,
    shared: repeat(() => shared(small)),
    replace: repeat(() => replace(small)),
  }),
)
