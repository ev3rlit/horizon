import { Laboratory } from '../../../../examples/multi-world-runtime/lab/laboratory.ts'
import { check } from './common.mjs'

export function open({ start, size }) {
  const lab = new Laboratory(Infinity)
  lab.advance(86)
  lab.split(size)
  lab.worlds.forEach((b, i) => {
    b.choiceKey = start + i + 1
  })
  function read() {
    return lab.worlds.map(({ handle, log }) => {
      const { simulation, ...rest } = lab.live.snapshot(handle)
      const { game, ...state } = simulation
      check(rest.scenes.length === 0, 'unexpected scene')
      return { snapshot: { ...rest, simulation: state }, log }
    })
  }
  return {
    read,
    next({ from, view, slow }) {
      check(lab.tick === from, 'tick mismatch')
      // Synthetic skew changes cost only, not the state being advanced.
      if (slow && start === 0) for (let j = 0; j < slow; j++) lab.read(0)
      lab.advance()
      let shown
      if (view)
        shown = lab.worlds
          .slice(0, view === 'grid' ? size : Math.max(0, 2 - start))
          .map(({ state, tick, paused }) => ({ state, tick, paused }))
      return { tick: lab.tick, shown }
    },
    close() {
      lab.close()
    },
  }
}
