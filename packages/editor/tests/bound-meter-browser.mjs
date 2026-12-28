// Imported by Playwright into the running editor's Vite origin. Each trial owns
// one fresh editor model, one real panel session and one test subscriber.
import { defineWorld } from '../../engine/src/world.ts'
import { Editor } from '../src/model/editor.ts'
import { defineWorkspace } from '../src/model/workspace.ts'
import { boundSource } from '../src/model/registry.ts'
import { chooseEntity } from '../src/panels/game-tools.ts'
import { registerProjectTools } from '../src/panels/project.ts'
import { readKit } from '../src/panels/library.ts'
import { panelMounts } from '../src/host/panel-mount.ts'
import { Scene } from '../src/host/scene.ts'
import { Sessions } from '../src/host/sessions.ts'

const requireState = (ok, reason) => {
  if (!ok) throw Error(reason)
}
const take = (result) => {
  requireState(result.ok, JSON.stringify(result.error))
  return result.value
}
const id = 'probe'
const elapsed = (start) => Math.round((performance.now() - start) * 1000)
// Isolate the cost of installation and observation from terrain generation.
// Runtime compilation, simulation, editing, layout and publication are real.
const compile = async () => ({
  terrain: { positions: new Float32Array(), indices: new Uint32Array() },
  noise: new Uint8Array(),
  sections: [],
  rocks: [],
  plants: [],
})

async function prepare(task, e, sessions, { activity, comparison }) {
  if (task === 'a') {
    take(e.addTool('console', undefined, 'shared'))
    chooseEntity(e, id, activity.entity)
    const run = (cmd) => take(e.playback.command(e.game, cmd))
    run({ kind: 'start' })
    run({ kind: 'pause' })
    const { count, at, other } = activity.window
    for (let i = 1; i <= count; i++) {
      const entity = at.includes(i) ? activity.entity : other
      run({ kind: 'send', entity, event: activity.event, value: i })
    }
    return () => chooseEntity(e, id, other)
  }
  if (task === 'b') {
    e.select('scene', 'west-guard')
    return () => e.select('scene', 'east-guard')
  }
  for (const key of ['a', 'b', 'unopened']) take(e.addTool('play', undefined, key))
  sessions.sync()
  const players = ['a', 'b'].map((key) => sessions.player(key))
  if (players.some((p) => p.loading)) {
    await new Promise((resolve) => {
      const stop = e.subscribe(() => {
        if (players.some((p) => p.loading)) return
        stop()
        resolve()
      })
    })
  }
  for (const [index, p] of players.entries()) {
    const run = p.scene.runtime
    for (let j = 0; j <= index; j++) take(run.trySend('sunbreak', j + 1, 'Corona'))
    run.seekFrame((index + 1) * 24)
    run.clock.playing = false
    run.draw()
  }
  return async () =>
    take(
      await e.edit([
        {
          kind: 'parameter',
          document: 'world',
          revision: 0,
          path: 'environment.clouds',
          unit: 'normalized',
          value: comparison.clouds,
        },
      ]),
    )
}

function result(task, e, host, sessions) {
  const input = JSON.parse(host.signature)
  const state = { revision: e.game.revision, clouds: e.game.world.environment.clouds }
  if (task === 'a') {
    const { retained, omitted, matching, rows } = input.events.value
    return {
      ...state,
      entity: input.entity.value,
      retained,
      omitted,
      matching,
      recent: rows.map((row) => Number(row.value)),
      tick: e.playback.time,
      playing: e.playback.playing,
      inputs: e.playback.eventCount,
    }
  }
  if (task === 'b')
    return {
      ...state,
      feature: input.feature.value,
      height: input.height.value.current,
      haze: input.haze.value.current,
      observedClouds: input.clouds.value.current,
      dirty: input.draft.dirty,
    }
  return {
    ...state,
    document: input.document.value,
    live: sessions.metrics().live.map(({ id, revision, time, playing, inputs, installations }) => ({
      id,
      revision,
      time,
      playing,
      inputs,
      installations,
    })),
    players: input.instances.value.map(({ label, baseline, tick, inputs, different }) => ({
      label,
      baseline,
      tick,
      inputs,
      different,
    })),
  }
}

async function trial({ task, world, layout, cases }, panel, tools) {
  const start = performance.now()
  const source = structuredClone(defineWorld(world))
  if (task === 'a') {
    const entities = source.simulation.game.entities
    const twin = structuredClone(entities.find((item) => item.id === cases.activity.entity))
    twin.id = cases.activity.window.other
    entities.push(twin)
  }
  const e = new Editor(
    defineWorkspace(layout),
    source,
    (v, valid) => scene.install(v, false, valid),
    undefined,
    undefined,
    tools,
  )
  const scene = new Scene(
    {
      update: e.notify,
      error: (err) => {
        throw err
      },
      select: () => {},
    },
    compile,
  )
  const sessions = new Sessions(e, scene, (events) => new Scene(events, compile))
  const mounts = panelMounts(e)
  take(e.addTool(panel.id, [100, 100], id, panel.version))
  const change = await prepare(task, e, sessions, cases)
  const prepareUs = elapsed(start)
  const mounting = performance.now()
  const host = mounts.get(id, boundSource(e.definition(id)), scene, sessions)
  let notifications = 0
  const stop = host.subscribe(() => notifications++)
  const mountUs = elapsed(mounting)
  const initial = host.inspect()
  const before = result(task, e, host, sessions)
  const tile = () => e.workspace.layout.children.find((t) => t.content.ref === id)
  const placement = () =>
    JSON.stringify([e.canvasOf(id), tile().size, e.propertiesOf(id), e.notes.bindings])
  const mounted = placement()
  const events = []
  let previous = initial
  for (let i = 1; i <= 9; i++) {
    const signature = host.signature
    const position = [100 + Math.min(8, i) * 8, 100]
    const move = i <= 8
    const moves = [{ kind: 'place', id, position }]
    notifications = 0
    // Layout and selection publish synchronously via editor.notify. Document
    // edits await installation and publication. Exclude all sampling/checks.
    const began = performance.now()
    if (move) take(e.layout(moves))
    else if (task === 'c') await change()
    else change()
    const us = elapsed(began)
    const current = host.inspect()
    requireState(current.active && host.read() && mounts.sessions.size === 1, 'lost panel session')
    requireState(
      placement() === mounted && tile().position.every((v, j) => v === position[j]),
      'layout drift',
    )
    requireState((signature === host.signature) === move, 'stale or unexpected observation')
    const reads = {}
    for (const name of Object.keys(panel.plan.reads)) {
      const delta = (current.reads[name] ?? 0) - (previous.reads[name] ?? 0)
      if (delta) reads[name] = delta
    }
    events.push({
      us,
      reads,
      publications: current.publications - previous.publications,
      requests: current.requests - previous.requests,
      applied: current.applied - previous.applied,
      discarded: current.discarded - previous.discarded,
      subscribers: current.subscribers,
      notifications,
    })
    previous = current
  }
  const after = result(task, e, host, sessions)
  const cleanup = performance.now()
  stop()
  e.instances.release(id)
  requireState(
    !host.inspect().active && !host.inspect().subscribers && !mounts.sessions.size,
    'leaked subscription',
  )
  e.playback.dispose()
  await sessions.dispose()
  await scene.dispose()
  e.instances.dispose()
  return { prepareUs, mountUs, initial, before, events, after, cleanupUs: elapsed(cleanup) }
}

export async function measure(args) {
  const panel = readKit(args.kit).boundPanels[0]
  const tools = registerProjectTools([], [], [panel])
  const trials = []
  for (let i = 0; i < args.count; i++) trials.push(await trial(args, panel, tools))
  return trials
}
