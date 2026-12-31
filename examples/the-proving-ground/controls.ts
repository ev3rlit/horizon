import * as device from 'everlight-engine/device'
import * as input from 'everlight-engine/input'
import * as pattern from 'everlight-engine/pattern'
import * as keyboard from '@everlight/game-ui/keyboard'

// The adapter only describes the commands it emits. A player may accept other commands too.
type Controls = {
  forward: number
  right: number
  turn: number
  look: number
  run: boolean
  low: boolean
  jump?: boolean
  fire: boolean
  reload?: boolean
  retry?: boolean
  weapon?: 'Standard' | 'Compact' | 'Precision'
}

const move = input.action('Move', { type: 'vector2', aggregate: 'sum' })
const look = input.action('Look', { type: 'vector2', aggregate: 'sum' })
const directions = [
  ['KeyW', move, 0, 1],
  ['KeyS', move, 0, -1],
  ['KeyA', move, -1, 0],
  ['KeyD', move, 1, 0],
  ['ArrowUp', look, 0, 1],
  ['ArrowDown', look, 0, -1],
  ['ArrowLeft', look, -1, 0],
  ['ArrowRight', look, 1, 0],
] as const
const buttons = {
  Jump: ['Space'],
  Sprint: ['ShiftLeft', 'ShiftRight'],
  Low: ['KeyC', 'ControlLeft', 'ControlRight'],
  Fire: ['KeyF'],
  Use: ['KeyE'],
  Reload: ['KeyR'],
  Retry: ['KeyT'],
  Standard: ['Digit1'],
  Compact: ['Digit2'],
  Precision: ['Digit3'],
} as const satisfies Record<string, readonly device.Key[]>

const character = input.context('Character', {
  priority: 10,
  mappings: [
    ...directions.map(([key, action, x, y]) =>
      input.bind(key, device.keyboard(key), action, { transform: { direction: [x, y] } }),
    ),
    ...Object.entries(buttons).flatMap(([name, keys]) =>
      keys.map((key) => input.bind(key, device.keyboard(key), name, pattern.pressed())),
    ),
  ],
})

export const controls = input.define({
  contexts: [character],
  actions: [
    move,
    look,
    ...Object.keys(buttons).map((name) => input.action(name, { type: 'boolean', aggregate: 'any' })),
  ],
})

export type InputObservation = {
  throughUs: number
  epoch: number
  events: readonly input.ActionEvent[]
  /** All contributing triggers, even when the player accepts just one request per step. */
  jumpRequests: readonly number[]
  tookOff: boolean
  buffer: number
}

export function openControls(epoch: number, clock: () => number, pick: () => void) {
  const plan = input.compile(controls)
  if (!plan.ok) throw Error(plan.error.code)
  const opened = input.open(plan.value)
  if (!opened.ok) throw Error(opened.error.code)
  const session = opened.value
  const source = keyboard.connect({
    target: window,
    sourceId: 'Training',
    sourceEpoch: epoch,
    channels: character.mappings.map((m) => m.from),
    clock,
    emit(sample) {
      const receipt = session.submit(sample)
      if (!receipt.ok) throw Error(receipt.error.code)
    },
    disconnect: (id, generation, atUs) => session.disconnect(id, generation, atUs),
  })
  function axis(name: string) {
    const value = session.state(name)?.value
    return Array.isArray(value) ? value : [0, 0]
  }
  return {
    read(throughUs: number) {
      const result = session.advance(throughUs)
      if (!result.ok) throw Error(result.error.code)
      const { events } = result.value
      const [right, forward] = axis('Move')
      const [turn, look] = axis('Look')
      const keys: Controls = {
        forward,
        right,
        turn: 0.022 * turn,
        look: 0.019 * look,
        run: !!session.state('Sprint')?.value,
        low: !!session.state('Low')?.value,
        fire: !!session.state('Fire')?.value,
      }
      const jumpRequests: number[] = []
      for (const event of events) {
        if (event.phase !== 'triggered') continue
        switch (event.actionId) {
          case 'Jump':
            jumpRequests.push(event.sequence)
            break
          case 'Use':
            pick()
            break
          case 'Reload':
            keys.reload = true
            break
          case 'Retry':
            keys.retry = true
            break
          case 'Fire':
            keys.fire = true
            break
          case 'Standard':
          case 'Compact':
          case 'Precision':
            keys.weapon = event.actionId
            break
        }
      }
      keys.jump = jumpRequests.length > 0
      return { keys, events, jumpRequests, epoch, throughUs }
    },
    close() {
      source.close()
      session.close()
    },
  }
}
