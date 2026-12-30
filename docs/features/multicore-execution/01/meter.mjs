// Closed fixtures only. A single engine instance is instrumented in the disposable
// benchmark bundle. Nothing here accepts arbitrary game declarations.
import {
  add,
  compileGame,
  component,
  derive,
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
import { check, now, us, stats } from './common.mjs'

function source(n, ops) {
  const rows = Array.from({ length: n }, (_, i) =>
    ops
      ? entity('Meter' + i, component('reading', i), derive('double', multiply(2, ref('reading'))))
      : entity(
          'Meter' + i,
          component('x', i),
          component('fuel', 10000),
          derive('score', add(ref('x'), ref('fuel'))),
        ),
  )
  if (!ops)
    return game(
      rows,
      system('Move', matching('x'), when(event('sample'), increment('x', 2))),
      system('Drain', matching('fuel'), when(event('sample'), increment('fuel', -1))),
    )
  let x = ref('reading')
  for (let k = 0; k < ops; k++) x = add(x, payload())
  return game(
    rows,
    system(
      'Receive',
      matching('reading'),
      when(event('sample'), ops === 1 ? increment('reading', payload()) : set('reading', x)),
    ),
  )
}
// Capture the instance used by the current world synchronously, without
// changing the engine source, the public entry point or unrelated simulations.
function capture(live, h, ops) {
  const temp = compileGame(game(entity('Test', component('x', 0)))).create()
  const proto = Object.getPrototypeOf(temp),
    read = proto.read
  let sim
  try {
    proto.read = function (field) {
      sim = this
      return read.call(this, field)
    }
    live.read(h, ref('Meter0', ops ? 'reading' : 'x'))
  } finally {
    proto.read = read
    temp.dispose()
  }
  check(sim?.ctx && sim.layout, 'capture')
  return sim
}
export function fixture(n, ops) {
  const meters = source(n, ops)
  const plan = compileWorlds({
    version: 1,
    definitions: [{ id: 'line', game: meters, clock: { source: 'manual', hz: 60 } }],
  })
  const baseN = ops ? n : 2 * n
  return function open(specialize) {
    const live = plan.create(),
      h = live.instantiate('line', 'Line')
    live.start(h)
    const sim = capture(live, h, ops)
    const actions = sim.layout.actionsFor('sample')
    const names = ops ? ['reading', 'double'] : ['x', 'fuel', 'score']
    check(actions.length === baseN && sim.ctx.values.length === baseN + n, 'row width')
    names.forEach((name, j) => {
      for (let i = 0; i < n; i++) check(sim.names[i + j * n] === 'Meter' + i + '.' + name, 'layout')
    })
    const keys = actions.map((action, index) => {
      check(action.links[0] === index, 'linked slot')
      return action.id
    })
    const buffer = new Float64Array(n + baseN)
    const input = sim.ctx.values.subarray(0, baseN)
    const base = buffer.subarray(0, baseN)
    const result = ops ? null : new Uint8Array(n)
    const version = sim.structure
    let committed = 0
    if (specialize) {
      sim.dispatch = function (name, value, entity) {
        check(
          name === 'sample' && value === 1 && entity === undefined && sim.structure === version,
          'fixed broadcast only',
        )
        check(sim.layout.actionsFor(name, entity) === actions, 'dispatch revision')
        for (let i = 0; i < buffer.length; i++) check(Number.isFinite(buffer[i]), 'non-finite')
        sim.base.set(base)
        sim.ctx.values.set(buffer)
        if (!committed) for (let i = 0; i < keys.length; i++) sim.causes[i] = keys[i]
        sim.layout.validate(sim.ctx)
        sim.committed = true
        committed++
      }
    }
    const observe = () => {
      if (result) for (let i = 0; i < n; i++) result[i] = Number(sim.ctx.values[baseN + i] >= 14000)
    }
    const verify = (t) => {
      check(live.inspect(h).steps === t && (!specialize || committed === t), 'step count')
      for (let i = 0; i < n; i++) {
        const x = i + t * (ops || 2)
        check(sim.ctx.values[i] === x && sim.base[i] === x, 'value ' + i)
        if (!ops)
          check(
            sim.ctx.values[n + i] === 10000 - t &&
              sim.base[n + i] === 10000 - t &&
              result[i] === Number(i + t >= 4000),
            'fuel',
          )
        check(sim.ctx.values[baseN + i] === (ops ? 2 * x : x + 10000 - t), 'derived')
      }
    }
    return {
      live,
      h,
      sim,
      input,
      buffer,
      observe,
      verify,
      snapshot() {
        return live.snapshot(h)
      },
      close() {
        live.close()
      },
    }
  }
}
export function solve(input, out, ops, offset = 0, span = input.length) {
  if (ops) {
    for (let i = 0; i < input.length; i++) {
      let x = input[i]
      for (let k = 0; k < ops; k++) x += 1
      out[i] = x
      out[span + i] = x * 2
    }
  } else {
    for (let i = 0; i < input.length; i++) out[i] = input[i] + (offset + i < span ? 2 : -1)
  }
}
export function joinScore(buffer, n) {
  for (let i = 0; i < n; i++) buffer[2 * n + i] = buffer[i] + buffer[n + i]
}
export function serialStep(w, n, ops) {
  w.live.post(w.h, 'sample', 1)
  solve(w.input, w.buffer, ops, 0, n)
  if (!ops) joinScore(w.buffer, n)
  w.live.step(w.h)
  w.observe()
}
export function trace(open, n) {
  const w = open(false),
    s = w.sim
  const counts = {}
  const methods = ['dispatch', 'stage', 'run', 'settle', 'publish', 'flush', 'advanceToTick']
  const samples = { post: [], dispatch: [], flush: [], clock: [], step: [] }
  try {
    for (let i = 0; i < 50; i++) {
      w.live.post(w.h, 'sample', 1)
      w.live.step(w.h)
    }
    const wrap = (key, field) => {
      const old = s[key]
      s[key] = function (...args) {
        const begin = now()
        const value = old.apply(this, args)
        samples[field].push(us(now() - begin))
        return value
      }
    }
    wrap('dispatch', 'dispatch')
    wrap('flush', 'flush')
    wrap('advanceToTick', 'clock')
    for (let t = 0; t < 500; t++) {
      const start = now()
      w.live.post(w.h, 'sample', 1)
      const posted = now()
      w.live.step(w.h)
      samples.step.push(us(now() - posted))
      samples.post.push(us(posted - start))
    }
    for (const key of methods) {
      const old = s[key]
      counts[key] = 0
      s[key] = function (...args) {
        counts[key]++
        return old.apply(this, args)
      }
    }
    w.live.post(w.h, 'sample', 1)
    w.live.step(w.h)
    w.verify(551)
    return {
      test: 'E0-trace',
      n,
      counts,
      stats: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, stats(v)])),
    }
  } finally {
    w.close()
  }
}
