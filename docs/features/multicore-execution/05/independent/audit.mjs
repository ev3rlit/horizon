// Untimed fault and checkpoint checks. Use the 03 P0 reference outside the product execution paths.
import { runtime } from 'everlight-engine'
import { compileGame } from 'everlight-engine/composition'
import { asWorldPool } from 'everlight-engine/worlds'
import { createExecutionHost } from 'everlight-engine/execution'
import { issue } from 'everlight-engine/result'
import { terrainExecution } from 'rendering/features/field/execution.ts'
import { villageDriver } from 'lab/driver.ts'
import { request } from '../../01/execution/terrain.mjs'
import { check, equal, take, digest } from '../../04/common.mjs'
import { transport } from '../../04/transport.mjs'
import { fieldsProbe } from '../../04/fields.mjs'
import { declaration } from '../../04/meter.mjs'
import { expectedTerrain } from '../../04/execution.mjs'
import { confirm, plan, referenceVillages, openVillages } from '../../04/world.mjs'

function broadcast(spec) {
  const results = []
  for (const { rows: n, selected } of spec.cases) {
    const game = compileGame(declaration({ n, adds: spec.adds }), {
      optimizations: { batchBroadcast: true },
    })
    const paths = Array.from({ length: n }, (_, i) => [
      'Meter' + i + '.reading',
      'Meter' + i + '.double',
    ])
    for (const observed of [false, true]) {
      let changes = 0,
        delta = 0,
        checkpoint,
        counts = { batch: 0, scalar: 0 }
      const observer = observed
        ? {
            onChange() {
              changes++
            },
          }
        : {}
      let simulation = game.create(observer)
      const chosen = observed ? 'scalar' : selected
      function inspect() {
        const { values } = simulation.inspect()
        for (let i = 0; i < n; i++) {
          const [reading, double] = paths[i]
          equal(i + delta, values[reading], reading)
          equal(2 * (i + delta), values[double], double)
        }
      }
      function stats() {
        const { batch, scalar, excluded } = simulation.broadcastStats()
        counts.batch += batch
        counts.scalar += scalar
        if (observed && selected === 'batch') equal('observer', excluded.reason, 'observer')
      }
      try {
        for (let t = 1; t <= spec.ticks; t++) {
          const input = spec.inputs[(t - 1) % spec.inputs.length]
          delta += input
          const before = changes
          take(simulation.trySend('sample', input))
          equal(observed && input !== 0 ? 2 * n : 0, changes - before, 'change count')
          inspect()
          if (t === spec.restoreAfter) {
            checkpoint = delta
            stats()
            const snapshot = simulation.snapshot()
            simulation.dispose()
            simulation = game.restore(snapshot, observer)
            inspect()
          }
        }
        stats()
        equal(spec.ticks, counts[chosen], 'broadcast ' + n + ' ' + chosen)
        equal(spec.ticks, counts.batch + counts.scalar, 'total')
        results.push({ n, observed, changes, counts, checkpoint, delta })
      } finally {
        simulation.dispose()
      }
    }
  }
  return results
}

async function worlds(spec, host) {
  const { count: n, workers, rounds, restoreAfter } = spec
  equal(86, spec.splitTick)
  const reference = referenceVillages(n, rounds, rounds)
  const autoPort = transport(workers)
  let auto
  try {
    auto = await openVillages(
      { n, workers, kind: 'worldAuto', host, reason: 'unmeasured' },
      'B',
      autoPort,
    )
    equal(spec.auto, auto.placement.selected, 'auto placement')
    const report = await auto.advance(1, 'all')
    confirm(report, reference, 1, n)
    equal(reference.observed[0], report.shown, 'auto')
    equal(0, autoPort.info().launched, 'no serial worker')
  } finally {
    await auto?.close()
    await autoPort.close()
  }
  const port = transport(workers)
  const cfg = { n, workers, kind: 'resident', host }
  let first, last, second
  const verify = (reply, seq) => {
    confirm(reply, reference, seq, n)
    equal(reference.observed[seq - 1], reply.shown, 'round ' + seq)
  }
  let saved, owners, distribution
  try {
    first = await openVillages(cfg, 'B', port)
    owners = first.placement.owners
    distribution = Array.from(
      { length: workers },
      (_, slot) => owners.filter((o) => o.slot === slot).length,
    ).sort((a, b) => b - a)
    equal(spec.distribution, distribution, 'worker assignment')
    for (let seq = 1; seq <= restoreAfter; seq++) verify(await first.advance(seq, 'all'), seq)
    saved = await first.session.checkpoint()
  } finally {
    await first?.close()
    await port.close()
  }
  second = transport(workers)
  const pool = asWorldPool(second.root, workers)
  let targets
  try {
    last = await runtime.runAsync(plan, { driver: villageDriver, pool, mode: 'parallel', resume: saved })
    const placement = last.execution()
    equal(spec.parallel, placement.selected, 'reopened')
    targets = placement.owners.map((o) => o.world)
    equal(n, targets.length, 'target count')
    const original = new Map(owners.map((o) => [o.world.id, o.world]))
    for (const target of targets) {
      check(original.has(target.id) && target !== original.get(target.id), 'fresh public world')
    }
    const drive = async (advance) =>
      take(
        await last.drive({
          targets: advance ? targets : [],
          inputs: {},
          projection: { name: 'detail', targets },
        }),
      )
    equal(reference.observed[restoreAfter - 1], (await drive(false)).shown, 'resume')
    for (let seq = restoreAfter + 1; seq <= rounds; seq++) verify(await drive(true), seq)
  } finally {
    await last?.close()
    await pool.close()
    await second.close()
  }
  return {
    distribution,
    auto: auto.placement.selected,
    worldTicks: n * rounds,
    checkpoint: spec.splitTick + restoreAfter,
    finalTick: spec.splitTick + rounds,
    newHandles: targets.length,
    bytes: saved.data.byteLength,
    final: await digest(reference.final),
    closed: [port.info(), second.info()],
  }
}

// Hold both real replies until the later producer can be delivered before the earlier one.
function reverse() {
  const replies = new Map(),
    delivered = []
  globalThis.probe = (slot, deliver) => {
    check(!replies.has(slot), 'duplicate delivery')
    replies.set(slot, deliver)
    if (replies.size === 2) {
      delete globalThis.probe
      for (const i of [1, 0]) {
        replies.get(i)()
        delivered.push(i)
      }
    }
  }
  return delivered
}

async function terrain(mode, spec) {
  const {
    grid: n,
    through,
    slots,
    owners = 1,
    checkpointAfter,
    generation = 1,
    retryAt,
    reverseAt,
  } = spec
  const expected = expectedTerrain(n, owners, through)
  const probe = fieldsProbe(),
    port = transport(slots)
  probe.verify(true)
  port.verify(true)
  const calls = []
  let failed = 0,
    effects = 0,
    publication = 0
  const adapter = {
    ...probe.adapter,
    prepare(job, result) {
      if (mode === 'prepare' && (job.seq === retryAt || job.seq === reverseAt))
        calls.push([job.seq, job.work, job.ticket.attempt])
      if (job.seq === retryAt && job.work === 'rock' && job.ticket.attempt === 1) {
        failed++
        return { status: 'failed', error: issue('terrain.retry'), retry: true }
      }
      return probe.adapter.prepare(job, result)
    },
  }
  const api = take(createExecutionHost([adapter]))
  let batch, sessions
  const generations = [],
    assignments = []
  async function open(g, resume) {
    generations.push(g)
    const assignment = []
    if (mode === 'sessions')
      globalThis.traceAssignment = (slot, data) => {
        if (data?.phase === 'install')
          for (const { config } of data.source.sessions) assignment[config.id] = slot
      }
    sessions = Array.from({ length: owners }, (_, id) => ({
      config: { n, id },
      scope: { id: 'terrain' + id, generation: g },
    }))
    if (!resume) {
      const serial = take(
        await api.openExecutionBatch(terrainExecution(sessions), { mode: 'auto', pool: port.root }),
      )
      try {
        equal(spec.auto, serial.execution().selected, 'unmeasured placement')
        equal('unmeasured', serial.execution().reason, 'auto')
        equal(0, port.info().launched, 'no serial worker')
      } finally {
        await serial.close()
      }
    }
    const options = {
      pool: port.root,
      mode: 'parallel',
      placement: mode,
      workers: slots,
      ...(resume ? { resume } : {}),
    }
    batch = take(await api.openExecutionBatch(terrainExecution(sessions), options))
    delete globalThis.traceAssignment
    if (mode === 'sessions') {
      equal(spec.assignment, assignment, 'actual installs')
      assignments.push(assignment)
    }
    equal(spec.parallel, batch.execution().selected, 'placement')
    publication = 0
  }
  let reversed
  try {
    await open(generation)
    for (let seq = 1; seq <= through; seq++) {
      const requests = sessions.map((s) => request(s.scope, seq))
      if (seq === reverseAt) reversed = reverse()
      if (seq === retryAt) {
        const failure = take(await batch.advance(requests))
        equal(++publication, failure.publication, 'failure publication')
        const row = failure.rows[0]
        equal([], row.outputs, 'no failed effect')
        const notice = row.report.notices[0]
        equal('failed', notice.receipt.status, 'failed')
        equal('terrain.retry', notice.receipt.error.code, 'error')
        equal(true, notice.receipt.retry, 'retry')
        equal([], notice.outputs, 'discarded')
        check(!(await batch.checkpoint()).ok, 'no checkpoint with pending retry')
      }
      const actual = take(await batch.advance(requests))
      if (seq === reverseAt) equal([1, 0], reversed, 'reverse')
      const ref = structuredClone(expected.history[seq - 1])
      // Only session-address generations, batch-local publication and a retried ticket differ from P0.
      ref.publication = ++publication
      for (const [index, row] of ref.rows.entries()) {
        function address(value) {
          if (!value || typeof value !== 'object') return
          if (value.id === row.scope.id && Object.hasOwn(value, 'generation'))
            value.generation = sessions[index].scope.generation
          for (const child of Object.values(value)) address(child)
        }
        address(row)
        for (const notice of row.report.notices) {
          if (seq === retryAt) for (const job of notice.turn) job.ticket.attempt = 2
          equal('committed', actual.rows[index].report.notices[0].receipt.status, 'commit')
        }
      }
      equal(ref, actual, 'reference/' + mode + '/' + seq)
      effects += actual.rows.reduce((sum, row) => sum + row.outputs.length, 0)
      if (seq === checkpointAfter) {
        const resume = take(await batch.checkpoint())
        for (const s of resume.sessions) equal(seq, s.lastSeq, 'checkpoint sequence')
        await batch.close()
        await open(generation + 1, resume)
      }
    }
    const final = take(await batch.checkpoint())
    for (const owner of final.sessions) equal(through, owner.lastSeq, 'final sequence')
    equal(owners * through, effects, 'one effect/owner/turn')
    if (mode === 'prepare') {
      equal(1, failed, 'discard')
      equal(
        [
          [reverseAt, 'hills', 1],
          [reverseAt, 'rock', 1],
          [reverseAt, 'combine', 1],
          [retryAt, 'hills', 1],
          [retryAt, 'rock', 1],
          [retryAt, 'hills', 2],
          [retryAt, 'rock', 2],
          [retryAt, 'combine', 2],
        ],
        calls,
        'ticket order',
      )
    }
  } finally {
    delete globalThis.probe
    delete globalThis.traceAssignment
    await batch?.close()
    await port.close()
  }
  const closed = port.info()
  const verified = probe.take() + closed.verified
  check(verified >= 2 * (effects + failed), 'field bit verification')
  return {
    auto: spec.auto,
    effects,
    failed,
    reversed,
    calls,
    through,
    assignments,
    generations,
    verified,
    closed,
  }
}

export async function run({ cfg }) {
  const results = {}
  for (const [name, s] of Object.entries(cfg.studies)) {
    results[name] = {
      sessions: await terrain('sessions', s.sessions),
      prepare: await terrain('prepare', s.prepare),
      worlds: await worlds(s.worlds, cfg.host),
      broadcast: broadcast(s.broadcast),
    }
  }
  return { results }
}
