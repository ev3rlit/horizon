import { Laboratory } from '../../../../examples/multi-world-runtime/lab/laboratory.ts'
import { session as terrain } from '../../multicore-execution/01/execution/terrain.mjs'
import { equal, digest, take, check } from '../../multicore-execution/04/common.mjs'
import { canonical } from '../../multicore-execution/04/canonical.mjs'
import { createExecutionHost } from 'everlight-engine/execution'
import * as series from '../01/series.mjs'

const fingerprint = (value) => digest(canonical(value))
const image = (lab) =>
  lab.worlds.map(({ handle, state, tick, log }) => ({
    id: handle.id,
    generation: handle.generation,
    state,
    tick,
    log,
  }))
async function villageCheck(n, row) {
  const lab = new Laboratory(Infinity)
  try {
    lab.advance(86)
    lab.split(n)
    const log = []
    for (const [i, r] of row.world.entries()) {
      const cursors = lab.worlds.map((x) => x.log.length)
      lab.advance()
      const events = lab.worlds.flatMap((x, j) =>
        x.log.slice(cursors[j]).map((decision) => ({ id: x.handle.id, decision })),
      )
      equal(events, r.records, 'village records/' + i)
      equal(n, r.rows.length)
      for (const [j, entry] of r.rows.entries())
        check(
          entry.world.id === 'Village' + (j + 1) && entry.steps === 87 + i && entry.status === 'running',
          'village state ' + [i, j],
        )
      log.push(events)
    }
    const frames = image(lab)
    equal(frames, row.frames, 'final village projection')
    const actual = await fingerprint({ frames: row.frames, log: row.world.map((r) => r.records) })
    const expected = await fingerprint({ frames, log })
    equal(expected, actual, 'world receipt')
    return {
      actual,
      expected,
      observe: await fingerprint(row.observed),
      commits: row.world.map((r) => r.commit),
      rows: n * log.length,
      first: await fingerprint(row.world[0]),
      last: await fingerprint(row.world.at(-1)),
      checkpoint: await digest(Array.from(row.saved.data)),
      boundary: row.middle ? await digest(Array.from(row.middle.data)) : undefined,
    }
  } finally {
    lab.close()
  }
}
function terrainCheck(input, total) {
  const lanes = input.sessions.map(({ config }) => terrain(config.id, config.n))
  try {
    const history = Array.from({ length: total }, (_, i) => ({
      publication: i + 1,
      rows: lanes.map((lane, j) => {
        const report = lane.start(i + 1)
        return { scope: input.sessions[j].scope, outputs: [lane.value(report, i + 1).slice(2)], report }
      }),
    }))
    return { history, saved: lanes.map((l) => l.snapshot()) }
  } finally {
    lanes.forEach((l) => l.close())
  }
}
async function seriesCheck(fixture, total, mid) {
  const api = take(createExecutionHost([series.adapter]))
  const session = take(await api.openExecutionBatch(fixture.input, { mode: 'serial' }))
  const history = []
  let half
  try {
    for (let i = 0; i < total; i++) {
      const r = take(await session.advance(fixture.commands[i]))
      equal(
        series.expected(fixture.weights, i + 1),
        r.rows.map((x) => x.outputs),
        'affine/' + i,
      )
      history.push(r)
      if (i + 1 === mid) half = take(await session.checkpoint())
    }
    const saved = take(await session.checkpoint())
    return { history, saved, ...(half && { half }) }
  } finally {
    await session.close()
  }
}
function tickets(history) {
  let count = 0
  const template = history[0].rows[0].report.notices.flatMap((n) => n.turn.map((t) => t.ticket.path))
  for (const [i, r] of history.entries()) {
    equal(i + 1, r.publication, 'batch publication')
    for (const row of r.rows) {
      const items = row.report.notices.flatMap((n) => n.turn)
      equal(
        template,
        items.map((x) => x.ticket.path),
      )
      for (const { ticket } of items) {
        check(
          ticket.run === i + 1 &&
            ticket.at === (i + 1) * 1e6 &&
            ticket.attempt === 1 &&
            ticket.scope.id === row.scope.id,
          'ticket',
        )
        count++
      }
    }
  }
  return { count, paths: template, owners: history[0].rows.map((row) => row.scope) }
}

// Reference computations, canonicalization and hashing are outside every timed region.
export async function verify(cfg, app, results, smoke) {
  const evidence = [],
    cache = new Map()
  for (const [i, content] of results.entries()) {
    const item = {}
    if (content.world.length) item.world = await villageCheck(cfg.settings.villages, content)
    if (content.batch.length) {
      const fixture = app.sources[i],
        grid = cfg.settings.grid
      if (!cache.has(fixture)) {
        const expected = grid
          ? terrainCheck(fixture.input, content.batch.length)
          : await seriesCheck(fixture, content.batch.length, cfg.settings.checkpoint)
        cache.set(fixture, { expected, hash: await fingerprint(expected) })
      }
      const { expected, hash } = cache.get(fixture)
      const result = {
        history: content.batch,
        saved: grid ? content.snapshot.sessions.map((s) => s.snapshot) : content.snapshot,
        ...(content.half && { half: content.half }),
      }
      equal(expected, result, 'batch/' + i)
      const actual = await fingerprint(result)
      equal(hash, actual, 'batch receipt')
      item.batch = {
        expected: hash,
        actual,
        first: await fingerprint(content.batch[0]),
        last: await fingerprint(content.batch.at(-1)),
        tickets: tickets(content.batch),
        values: content.batch.map((r) => r.rows.map((t) => t.outputs)),
        checkpoint: await fingerprint(result.saved),
        boundary: content.half ? await fingerprint(content.half) : undefined,
      }
    }
    evidence.push(item)
  }
  return evidence
}
