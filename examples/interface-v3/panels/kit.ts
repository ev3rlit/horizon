import { defineBoundPanel, panelPorts, writePanelKit, type Plan } from '@everlight/editor/panels'
import { compare, logic, type Operation } from 'everlight-engine/operation'
import { EngineFault, type Result } from 'everlight-engine/result'
import { ui, type Part } from 'everlight-engine/ui'
import { pack } from 'everlight-engine/ui/authoring'

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

export function panelKit(
  id: string,
  title: string,
  size: [number, number],
  plan: Plan,
  body: Part,
): string {
  const ports = unwrap(panelPorts(plan))
  const tool = ui.tool({ id, version: 1, ...ports, body })
  const bundle = unwrap(
    pack([ui.ref('fieldwork', id, 1)], {
      catalog: { fieldwork: [tool] },
      releases: { fieldwork: '1' },
      providers: Object.values(ports.effects).map((ref) => ({ ...ref, target: 'editor', build: '1' })),
    }),
  )
  const panel = unwrap(
    defineBoundPanel({ kind: 'everlight.panel', schema: 1, id, version: 1, title, size, plan, bundle }),
  )
  return unwrap(writePanelKit([panel]))
}

export type Visual = {
  value: (spec: { key: string; label: string; text: unknown; unit?: string }) => Part
  draft: (spec: {
    key: string
    label: string
    field: string
    raw: unknown
    error: unknown
    disabled: boolean
  }) => Part
  list: (spec: { key: string; label: string; items: unknown; keyBy: unknown; row: Part }) => Part
}

export const stack = (key: string, ...children: Part[]) =>
  ui.group(key, children, { layout: ui.distribute('block', 8) })

export const line = (key: string, ...children: Part[]) =>
  ui.group(key, children, { layout: ui.distribute('inline', 10) })

export function localize(value: unknown, labels: Record<string, string>) {
  const code: Operation<string> = { read: 'input.code' }
  const translated = Object.entries(labels).reduce<Operation<string>>(
    (fallback, [key, label]) => logic.choose(compare.equals(code, key), label, fallback),
    code,
  )
  return ui.compute(translated, { code: value })
}

export function sample(visual: Visual, name: string, label: string, ready: Part) {
  return ui.when(
    name,
    ui.input(name, 'ready'),
    ready,
    visual.value({
      key: 'state',
      label,
      text: localize(ui.input(name, 'state'), {
        empty: '없음',
        stopped: '중지됨',
        unavailable: '사용 불가',
        unsupported: '지원 안 함',
      }),
    }),
  )
}

export function reading(
  visual: Visual,
  name: string,
  label: string,
  path: string[] = [],
  unit?: string,
) {
  return sample(
    visual,
    name,
    label,
    visual.value({ key: 'reading', label, text: ui.input(name, 'value', ...path), unit }),
  )
}

type Action = ReturnType<typeof ui.emit> | ReturnType<typeof ui.request>

export function button(key: string, name: string, activate: Action, disabled: unknown = false) {
  return ui.control(key, { role: 'button', name, text: name, disabled, outputs: { activate } })
}

export function gated(key: string, name: string, activate: Action, allowed: unknown) {
  const disabled = ui.compute(logic.not({ read: 'input.allowed' }), { allowed })
  return button(key, name, activate, disabled)
}

export function feedback() {
  const result = localize(ui.input('status', 'last'), {
    idle: '',
    pending: '처리 중',
    applied: '적용됨',
    rejected: '요청 거부됨',
    failed: '처리 실패',
  })
  return stack(
    'feedback',
    ui.when(
      'busy',
      ui.input('status', 'busy'),
      ui.text('pending', '처리 중', { role: 'status' }),
      ui.text('last', result, { role: 'status' }),
    ),
    ui.text('code', ui.input('status', 'code'), { role: 'status' }),
  )
}
