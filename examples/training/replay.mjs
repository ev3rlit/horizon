import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Simulation, ended } from '../../packages/engine/src/simulation/index.ts'

// Reconstruct a portable, debuggable decision log from a trusted evaluation
// report. No model, training process or live subscriptions participate.
export function replayEvaluation(evaluation, limit) {
  if (!Array.isArray(evaluation.games) || !Number.isSafeInteger(limit) || limit <= 0)
    throw Error('replay.settings')
  const trace = [],
    seen = new Set()
  for (const [i, game] of evaluation.games.entries()) {
    // Legacy solo recordings have no slot. Several arenas can legitimately
    // share a single StepBatch request in the same session.
    const { slot = 'A' } = game
    if (typeof slot !== 'string' || !slot || typeof game.session !== 'string' || !game.session)
      throw Error('replay.identity')
    const totals = [0, 0]
    const sim = new Simulation('evaluation_' + i)
    try {
      let frame = sim.reset({ seed: game.seed, episode: 1, limit })
      for (const record of game.trace) {
        if (!Number.isSafeInteger(record.request) || record.request <= 0) throw Error('replay.request')
        const key = JSON.stringify([game.session, record.request, slot])
        if (seen.has(key)) throw Error('replay.duplicate ' + key)
        seen.add(key)
        const [blue, red] = record.actions
        frame = sim.step(frame.token, { blue, red })
        if (
          frame.token.decision !== record.decision ||
          frame.ticks !== record.ticks ||
          frame.atUs !== record.atUs ||
          !Number.isFinite(record.blueReward) ||
          Math.abs(frame.rewards.blue - record.blueReward) > 1e-9
        )
          throw Error('replay.divergence ' + key)
        totals[0] += frame.rewards.blue
        totals[1] += frame.rewards.red
        trace.push({ session: game.session, request: record.request, slot, frame })
      }
      const reason =
        frame.reason === 'blue' ? 'victory' : frame.reason === 'red' ? 'defeat' : frame.reason
      if (!ended(frame) || reason !== game.reason) throw Error('replay.terminal ' + i)
      if (
        game.rewards !== undefined &&
        (!Array.isArray(game.rewards) ||
          game.rewards.length !== 2 ||
          totals.some(
            (value, seat) =>
              !Number.isFinite(game.rewards[seat]) || Math.abs(value - game.rewards[seat]) > 1e-9,
          ))
      )
        throw Error('replay.rewards ' + i)
    } finally {
      sim.dispose()
    }
  }
  return {
    version: 1,
    limit,
    trace,
    policies: { before: evaluation.before, after: evaluation.after, history: evaluation.history },
    games: evaluation.games.map(({ trace, ...game }) => ({ ...game, decisions: trace.length })),
  }
}
if (import.meta.main) {
  const { values: v } = parseArgs({
    options: { evaluation: { type: 'string' }, out: { type: 'string' }, limit: { type: 'string' } },
  })
  const result = replayEvaluation(JSON.parse(await readFile(v.evaluation, 'utf8')), Number(v.limit))
  if (v.out) await writeFile(v.out, JSON.stringify(result) + '\n')
  console.log(
    JSON.stringify({
      games: result.games.length,
      decisions: result.trace.length,
      first: result.trace[0]?.request,
    }),
  )
}
