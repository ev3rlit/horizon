import {
  add,
  component,
  derive,
  divide,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  set,
  system,
  when,
} from 'everlight-engine/composition'
import { compileWorlds } from 'everlight-engine/worlds'
import { compileWorlds as legacy } from 'baseline/worlds'
import { check, now, us, pair, equal } from './common.mjs'

function declaration({ n, adds, exclude }) {
  const rows = Array.from({ length: n }, (_, i) =>
    adds
      ? entity('Meter' + i, component('reading', i), derive('double', multiply(2, ref('reading'))))
      : entity(
          'Meter' + i,
          component('x', i),
          component('fuel', 10000),
          derive('score', add(ref('x'), ref('fuel'))),
        ),
  )
  if (!adds)
    return game(
      rows,
      system('Move', matching('x'), when(event('sample'), increment('x', 2))),
      system('Drain', matching('fuel'), when(event('sample'), increment('fuel', -1))),
    )
  let value = ref('reading')
  for (let k = 0; k < adds; k++) value = add(value, payload())
  const effect =
    exclude === 'dependency'
      ? set('reading', add(ref('Meter0', 'reading'), payload()))
      : exclude === 'division'
        ? set('reading', add(value, divide(payload(), 2)))
        : exclude === 'effects'
          ? [increment('reading', payload()), increment('reading', payload())]
          : adds === 1
            ? increment('reading', payload())
            : set('reading', value)
  return game(rows, system('Receive', matching('reading'), when(event('sample'), ...[effect].flat())))
}
export async function setup(cfg) {
  const { n, adds, exclude, warm, count, kind } = cfg
  const project = {
    version: 1,
    definitions: [{ id: 'line', game: declaration(cfg), clock: { source: 'manual', hz: 60 } }],
  }
  const plan = {}
  const compile = {}
  for (const side of 'AB') {
    const start = now()
    plan[side] =
      kind === 'stock' && side === 'A'
        ? legacy(project)
        : compileWorlds(
            project,
            side === 'B' && kind !== 'stock' ? { optimizations: { batchBroadcast: true } } : {},
          )
    compile[side] = us(now() - start)
  }
  const score = adds ? null : Array.from({ length: n }, (_, i) => ref('Meter' + i, 'score'))
  const goal = warm + count
  function arm(side) {
    const zero = now()
    const live = plan[side].create()
    try {
      const handle = live.instantiate('line', 'Line')
      live.start(handle)
      const record = exclude === 'record' ? live.record(handle) : null
      const target = exclude === 'target' ? live.entity(handle, 'Meter0') : undefined
      const outcomes = adds ? null : new Uint8Array(n)
      const elapsed = [],
        blocks = []
      const setup = us(now() - zero)
      let block, first
      for (let j = 0; j < goal; j++) {
        const begin = now()
        if (j === warm || j % 100 === warm % 100) block = begin
        if (target) live.post(handle, 'sample', 1, target)
        else live.post(handle, 'sample', 1)
        live.step(handle)
        if (score) for (let i = 0; i < n; i++) outcomes[i] = Number(live.read(handle, score[i]) >= 14000)
        const end = now()
        if (j === 0) first = us(end - begin)
        if (j >= warm) {
          elapsed.push(us(end - begin))
          if ((j - warm + 1) % 100 === 0) blocks.push(us((end - block) / 100))
        }
      }
      const selection = kind === 'stock' && side === 'A' ? null : live.profile(handle).broadcasts
      if (selection) {
        const active = kind === 'batch' && side === 'B'
        check(
          selection.batch === (active ? goal : 0) && selection.scalar === (active ? 0 : goal),
          () => cfg.id + side + ' ' + JSON.stringify(selection),
        )
        if (active) check(selection.rows === goal * n, 'batch rows')
        if (kind === 'fallback' && side === 'B') check(!!selection.excluded?.reason, 'excluded')
      }
      const { steps, values } = live.inspect(handle)
      equal(steps, goal, 'ticks')
      for (let i = 0; i < n; i++) {
        const p = 'Meter' + i + '.'
        if (!adds) {
          equal(i + 2 * goal, values[p + 'x'], p + 'x')
          equal(10000 - goal, values[p + 'fuel'], p + 'fuel')
          equal(i + goal + 10000, values[p + 'score'], p + 'score')
          equal(Number(i + goal >= 4000), outcomes[i], p + 'join')
        } else if (exclude !== 'dependency') {
          const x =
            i +
            goal *
              (target && i !== 0 ? 0 : exclude === 'division' ? 1.5 : exclude === 'effects' ? 2 : adds)
          equal(x, values[p + 'reading'], p + 'reading')
          equal(2 * x, values[p + 'double'], p + 'double')
        }
      }
      const recorded = record?.finish().replay.inputs.length
      if (record) equal(goal, recorded, 'recorded')
      const { simulation } = live.snapshot(handle)
      const { game: _, ...state } = simulation
      const final = { steps, values, state }
      const closing = now()
      live.close()
      return {
        final,
        data: {
          compile: compile[side],
          setup,
          first,
          elapsed,
          blocks,
          selection,
          recorded,
          close: us(now() - closing),
          steps,
        },
      }
    } catch (e) {
      live.close()
      throw e
    }
  }
  return (order) => pair(cfg, order, arm)
}
