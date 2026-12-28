import assert from 'node:assert/strict'
import test from 'node:test'
import { authorize, pin } from '../../packages/engine/src/observation/index.js'
import {
  choose,
  transition,
  listener,
  performanceAt,
  controls,
  enter,
  exit,
  decision,
  quorum,
  type Choice,
} from '../../packages/engine/src/cinematic/director.js'
import { ok, fail } from '../../packages/engine/src/cinematic/result.js'
import { cases, take, denied } from './host-fixture.js'

test('P4-A · streak and dwell are independent, tie is stable and authorization precedes fallback', () => {
  const g = authorize({
    id: 'public',
    scope: 'testWorld',
    generation: 3,
    fields: ['a', 'b'],
    span: [0, 100],
  })
  const rules = {
    safe: 'safe',
    shots: [
      { id: 'right', field: 'b' },
      { id: 'left', field: 'a' },
    ],
  }
  const observation = (at: number, a: unknown = 70, b = 68) =>
    take(
      pin(
        {
          scope: 'testWorld',
          source: 'public',
          at,
          committedThrough: at,
          generation: 3,
          revision: 7,
          values: { a, b },
        },
        g,
      ),
    )
  let previous: Choice | undefined
  for (let t = 0; t <= 46; t++) {
    const packet = observation(t, { event: 1, coverage: 0, framing: 1 }, t < 20 ? 68 : t < 41 ? 76 : 82)
    previous = take(choose(packet, rules, previous))
    assert.equal(previous.id, t < 46 ? 'left' : 'right')
    packet.release()
  }
  const tie = observation(47, 70, 70)
  assert.equal(take(choose(tie, rules, previous)).id, 'right')
  assert.equal(take(choose(tie, rules)).id, 'left')
  assert.equal(take(choose(tie, { ...rules, fixed: 'right' })).id, 'right')
  const lost = observation(48, 70, 101)
  assert.equal(take(choose(lost, rules, previous)).id, 'safe')
  const publicAgain = observation(49)
  g.revoke()
  denied(choose(publicAgain, rules), 'cine.authority')
})

test('P4-B · two independent linear inputs, one cue occurrence and one listener', () => {
  const { a, b, linear, weight, cue } = cases['P4-B']
  const dissolved = take(transition('dissolve', a, b, weight))
  assert.equal(dissolved.views, 2)
  dissolved.linear.forEach((v, i) => assert.ok(Math.abs(v - linear[i]) < 1e-6))
  assert.equal(take(transition('cut', a, b, 1)).reset, true)
  assert.deepEqual(take(transition('blend', a, b, weight)).linear, a)
  assert.equal(take(transition('fade', a, undefined, 1)).linear[0], 0)
  denied(transition('dissolve', a, undefined, weight), 'cine.notReady')
  const speech = {
    id: cue,
    text: 'Go',
    span: [48000, 96000],
    mouth: [
      [48000, 0],
      [50000, 1],
      [52000, 0],
    ],
    speaker: 'actor',
    lookAt: 'guest',
    prop: 'switch',
  } as const
  const act = performanceAt(speech, 49000)
  assert.deepEqual(act, {
    id: cue,
    offset: 1000,
    mouth: 0.5,
    speaker: 'actor',
    lookAt: 'guest',
    prop: 'switch',
    subtitle: 'Go',
  })
  assert.equal(performanceAt(speech, 96000), undefined)
  const pcm = new Int16Array(96000)
  const hear = listener()
  const deliver = () => {
    pcm[48000] += 4
    return ok(undefined)
  }
  denied(
    hear(speech, '1', () => fail('notReady')),
    'cine.notReady',
  )
  assert.equal(take(hear(speech, '1', deliver)), true)
  assert.equal(take(hear(speech, '1', deliver)), false)
  denied(hear({ ...speech, text: 'Wait' }, '1', deliver), 'cine.conflict')
  assert.equal(pcm[48000], 4)
})

test('P4-C · modal ownership, actor replacement, axis rebasing and held inputs never cross a lease', () => {
  const c = controls({ player: 'Ada', role: 'actor', owner: 'player', generation: 3 })
  const claim = { channels: ['look', 'move'] as const, generation: 3, owner: 'scene' }
  denied(enter(c, { ...claim, authorized: ['look'] }), 'cine.authority')
  denied(enter(c, { ...claim, ready: false }), 'cine.notReady')
  assert.equal(c.owner('look'), 'player')
  const scene = take(enter(c, claim))
  assert.equal(take(c.axis('look', 77, 15)).delta, 0)
  assert.equal(take(c.axis('look', 78, 16)).delta, 1)
  assert.equal(take(c.input('move', 81, 'down')), 'scene')
  const menu = take(enter(c, { ...claim, owner: 'menu', channels: ['look'] }))
  const receipt = take(exit(c, scene, 'cancel'))
  assert.deepEqual(receipt.returned, ['move'])
  assert.equal(take(exit(c, scene, 'cancel')), receipt)
  assert.equal(c.owner('look'), 'menu')
  assert.equal(c.owner('move'), 'player')
  assert.equal(take(c.input('move', 82, 'up')), undefined)
  assert.equal(take(c.input('move', 83, 'down')), 'player')
  denied(c.input('move', 83, 'down'), 'cine.stale')
  take(exit(c, menu, 'normal'))
  assert.equal(c.owner('look'), 'player')
  assert.equal(take(c.axis('look', 84, 120)).delta, 0)
  const fresh = take(enter(c, claim))
  take(c.replace({ player: 'Ada', role: 'other', generation: 4, owner: 'next' }))
  take(exit(c, fresh, 'skip'))
  assert.equal(c.owner('look'), 'next')
  denied(enter(c, claim), 'cine.generation')
})

test('P4-B · an uncertain delivery is never scheduled twice, including reentry and lost replies', () => {
  const cue = {
    id: 'door',
    span: [1, 5],
    text: 'Open',
    speaker: 'actor',
    lookAt: 'guest',
    prop: 'door',
    mouth: [],
  } as const
  for (const failure of ['uncertain', 'throw']) {
    let scheduled = 0
    const hear = listener()
    const deliver = () => {
      scheduled++
      if (failure === 'throw') throw Error('reply lost')
      return fail('uncertain')
    }
    denied(hear(cue, 'visit-1', deliver), 'cine.uncertain')
    denied(hear(cue, 'visit-1', deliver), 'cine.uncertain')
    denied(hear({ ...cue, text: 'Closed' }, 'visit-1', deliver), 'cine.conflict')
    assert.equal(scheduled, 1)
    denied(
      hear(cue, 'visit-2', () => fail('notSubmitted')),
      'cine.notSubmitted',
    )
    const pending = take(
      hear(cue, 'visit-2', () => {
        denied(hear(cue, 'visit-2', deliver), 'cine.pending')
        return ok(undefined)
      }),
    )
    assert.equal(pending, true)
    assert.equal(take(hear(cue, 'visit-2', deliver)), false)
    assert.equal(scheduled, 1)
  }
})

test('P4-C/D · branch actions and voter eligibility are fixed at entry, invalid quorum is never approved', () => {
  const choices = [{ id: 'A', required: ['walk'], optional: ['step'] }]
  const active = decision(choices, 0, 10)
  choices[0].required[0] = 'bonus'
  choices[0].optional.push('bonus')
  choices[0].id = 'other'
  choices.push({ id: 'B', required: ['bonus'], optional: [] })
  denied(active.resolve(1, 'B'), 'cine.stale')
  assert.deepEqual(take(active.resolve(2, 'A'))?.candidates, ['walk', 'step'])
  for (const count of [0, -1, 1.5, Number.NaN, 3]) {
    const vote = quorum(['Ada', 'Bo'], count)
    assert.equal(vote.inspect().approved, false)
    denied(vote.vote('Ada'), 'cine.range')
    assert.equal(vote.inspect().approved, false)
  }
})

test('P4-C · exact deadline accepts a decision, late input is stale, skip and cancel do not replay incidental cues', () => {
  const choices = [
    { id: 'A', required: ['move'], optional: ['step'] },
    { id: 'B', required: ['bonus'] },
  ]
  const start = () => decision(choices, 100, 300)
  const active = start()
  assert.equal(take(active.resolve(200)), undefined)
  assert.deepEqual(take(active.resolve(400, 'A'))?.candidates, ['move', 'step'])
  denied(active.resolve(401, 'B'), 'cine.stale')
  assert.deepEqual(take(start().resolve(100, 'A', 'skip'))?.candidates, ['move'])
  assert.deepEqual(take(start().resolve(100, undefined, 'cancel'))?.candidates, [])
  assert.deepEqual(take(start().resolve(400))?.candidates, [])
  denied(start().resolve(401, 'A'), 'cine.stale')
  const votes = quorum(['ada', 'bo', 'cy'], 2)
  denied(votes.vote('dia'), 'cine.authority')
  assert.equal(take(votes.vote('ada')), false)
  assert.equal(take(votes.vote('bo')), true)
  assert.equal(take(votes.vote('cy')), false)
})
