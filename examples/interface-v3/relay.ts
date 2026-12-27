/** A separately installable design and tool. No editor, React or Everlight Foundation imports. */
import { ui } from 'everlight-engine/ui'
import { compare, inputs, math } from 'everlight-engine/operation'
import { z } from 'zod'

const { fraction, i, start, end } = inputs({
  fraction: z.number(),
  i: z.number(),
  start: z.number(),
  end: z.number(),
})
export const relayTheme = { accent: '#a35425', ink: '#321c11', track: '#ebe2d9' }
export const ticks = ui.define({
  kind: 'widget',
  id: 'ticks',
  version: 1,
  inputs: { ratio: { type: 'ratio' } },
  context: relayTheme,
  body: ui.repeat(
    'marks',
    {
      items: ui.constant([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
      keyBy: ui.item(),
      layout: ui.distribute('inline', 2),
    },
    ui.rect('mark', {
      coverage: ui.compute(
        math.clampTo(math.subtract(math.multiply(fraction, 10), i), { min: 0, max: 1 }),
        { fraction: ui.input('ratio'), i: ui.item() },
      ),
      style: { color: ui.context('accent') },
    }),
  ),
})
export const indicator = ui.define({
  kind: 'widget',
  id: 'indicator',
  version: 1,
  context: relayTheme,
  inputs: { ratio: { type: 'ratio' }, label: { type: 'message' } },
  body: ui.group(
    'indicator',
    [ui.use('segments', ui.ref('relay', 'ticks', 1), { ratio: ui.input('ratio') })],
    { role: 'meter', name: ui.input('label'), min: 0, max: 1, value: ui.input('ratio') },
  ),
})
const stamp = { type: 'integer', range: [0, 99] as const }
const controls = (role: 'slider' | 'spinbutton') =>
  (['start', 'end'] as const).map((key, n) =>
    ui.control(key + role, {
      role,
      name: (n ? '끝' : '시작') + (role === 'slider' ? '' : ' 번호'),
      step: 1,
      min: n ? ui.compute(math.add(start, 1), { start: ui.state('start') }) : 0,
      max: n ? 99 : ui.compute(math.subtract(end, 1), { end: ui.state('end') }),
      value: ui.state(key),
      outputs: { preview: { on: key }, commit: { on: key }, cancel: { on: 'reset' } },
    }),
  )
export const intervalEditor = ui.tool({
  id: 'intervalEditor',
  version: 1,
  inputs: { record: { type: 'string' }, revision: { type: 'integer' }, start: stamp, end: stamp },
  outputs: { select: { type: 'record' } },
  state: { start: ui.input('start'), end: ui.input('end') },
  rules: [
    ...['start', 'end'].map((k) => ui.rule({ id: k, on: k, set: { [k]: ui.event('value') } })),
    ui.rule({ id: 'cancel', on: 'reset', set: { start: ui.input('start'), end: ui.input('end') } }),
    ui.rule({
      id: 'submit',
      on: 'apply',
      when: ui.compute(compare.below(start, end), { start: ui.state('start'), end: ui.state('end') }),
      emit: {
        port: 'select',
        args: {
          record: ui.input('record'),
          revision: ui.input('revision'),
          start: ui.state('start'),
          end: ui.state('end'),
        },
      },
    }),
  ],
  body: ui.group(
    'selection',
    [
      ...controls('slider'),
      ui.control('apply', { role: 'button', name: '구간 적용', outputs: { activate: { on: 'apply' } } }),
      ui.control('cancel', { role: 'button', name: '취소', outputs: { activate: { on: 'reset' } } }),
      ...controls('spinbutton'),
    ],
    { layout: ui.distribute('block', 5) },
  ),
})
export const replay = ui.workspace({
  id: 'replay',
  version: 1,
  inputs: intervalEditor.inputs!,
  outputs: intervalEditor.outputs!,
  body: ui.use(
    'inspector',
    ui.ref('relay', 'intervalEditor', 1),
    {
      record: ui.input('record'),
      revision: ui.input('revision'),
      start: ui.input('start'),
      end: ui.input('end'),
    },
    { select: ui.emit('select') },
  ),
})
export const relay = { relay: [ticks, indicator, intervalEditor, replay] }
