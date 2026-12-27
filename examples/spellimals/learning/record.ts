import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { next, replay, resume, simulate, start, verdict, type Journal, type Journey } from '../journey'
import { draft, select } from './draft'
import { createLease, type JourneyEvent } from './task'
import type { RecordRow } from './host'
import { manifest } from './spec'

type Final = {
  log: Journal
  seed: number
  party: Journey['party']
  verdict: ReturnType<typeof verdict>
  actions?: number[]
}
// Original replay checks rounds 1–4. Round 5 and the complete roster live outside the v2 journal.
export function verifyFinal(r: Final) {
  assert.equal(r.log.turns.length, 4)
  assert.equal(r.seed, r.log.seed)
  const last = replay(r.log)
  assert.deepEqual(last.party, r.party, 'Final roster')
  assert.deepEqual(verdict(simulate(last)), r.verdict, 'Round 5 verdict')
  let game = start(r.seed)
  const inputs: object[] = []
  const actions = r.log.turns.map((turn) => {
    const menu = draft(game)
    const first = turn.choice.picks[0]
    const a = 7 * menu.hand.findIndex((c) => c.id === first.card) + (first.target ?? -1) + 1
    assert.deepEqual(select(menu, a), turn.choice, 'First choice and automatic fillers')
    inputs.push({
      hand: menu.hand.map((c) => c.id),
      mask: menu.mask,
      reasons: menu.reasons,
      action: a,
      choice: turn.choice,
    })
    // Reuse validated entries for the roster without running any more fights.
    game = resumePrefix(r.log, game.round)
    return a
  })
  if (r.actions) assert.deepEqual(actions, r.actions, 'Action order')
  if ('inputs' in r) assert.deepEqual(r.inputs, inputs, 'Recorded decisions')
  if ('spec_sha256' in r) assert.equal(r.spec_sha256, manifest().spec_sha256, 'Specification')
  return actions
}

function resumePrefix(log: Journal, n: number) {
  return resume({ ...log, turns: log.turns.slice(0, n) })
}
export function reference(first: 0 | 8) {
  let game = start(47341),
    report = simulate(game)
  const actions: number[] = []
  const inputs = []
  while (game.round <= 4) {
    const menu = draft(game)
    const action = game.round === 1 ? first : menu.auto
    const choice = select(menu, action)
    inputs.push({
      hand: menu.hand.map((c) => c.id),
      mask: menu.mask,
      reasons: menu.reasons,
      action,
      choice,
    })
    actions.push(action)
    game = next(game, report, choice)
    report = simulate(game)
  }
  return {
    id: '47341-' + first,
    ...manifest(),
    seed: 47341,
    ...game,
    actions,
    inputs,
    verdict: verdict(report),
    controller: first ? 'auto' : 'manual',
    parent: first ? null : '47341-8',
    fork: first ? null : 1,
  }
}

// Never count a replay attempt or the last automatic reset as another episode.
export function verifyRows(rows: RecordRow[]) {
  const leases = new Map<
    string,
    {
      lease: ReturnType<typeof createLease>
      event?: JourneyEvent
      token: RecordRow['token']
      request: number
    }
  >()
  const journeys: Final[] = []
  let tails = 0,
    steps = 0
  try {
    for (const row of rows) {
      const { session, slot, event, previous, token, request } = row
      if (row.recoveryOf) throw Error('Separate recovery records from training rows')
      const key = session + '/' + slot
      let state = leases.get(key)
      if (!state) {
        const lease = createLease((e) => {
          leases.get(key)!.event = e
        })
        state = { lease, request: 0, token: { slot, generation: 0, episode: 0, decision: 0 } }
        leases.set(key, state)
      }
      assert.ok(Number.isInteger(request) && request > state.request, key + ' request')
      assert.deepEqual(previous, state.token, key + ' previous')
      const reset = event.round === 1
      const generation = previous.generation + Number(reset)
      assert.deepEqual(
        token,
        { slot, generation, episode: generation, decision: reset ? 0 : previous.decision + 1 },
        key + ' token',
      )
      if (reset) state.lease.reset(event.seed)
      else {
        state.lease.step([event.action!])
        steps++
      }
      assert.deepEqual(event, JSON.parse(JSON.stringify(state.event)), key + ' request ' + request)
      state.token = token
      state.request = request
      if (event.tailReset) tails++
      if (event.round === 5) journeys.push(event)
    }
    for (const state of leases.values())
      assert.ok(state.event?.tailReset || state.event?.round === 5, 'Unfinished slot')
    assert.ok(journeys.length && steps === 4 * journeys.length)
    return { steps, tails, journeys }
  } finally {
    for (const state of leases.values()) state.lease.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [operation, file, out] = process.argv.slice(2)
  if (!file || !['reference', 'verify', 'wire'].includes(operation))
    throw Error('record.ts reference|verify|wire FILE.ndjson [FINALS.ndjson]')
  if (operation === 'reference') {
    const pair = [reference(8), reference(0)]
    writeFileSync(file, pair.map((r) => JSON.stringify(r) + '\n').join(''), { flag: 'wx' })
  }
  const lines = readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  if (operation === 'wire') {
    const { steps, tails, journeys } = verifyRows(lines)
    if (out) writeFileSync(out, journeys.map((r) => JSON.stringify(r) + '\n').join(''), { flag: 'wx' })
    console.log({ steps, tails, completed: journeys.length })
  } else for (const r of lines) console.log({ seed: r.seed, actions: verifyFinal(r), final: r.verdict })
}
