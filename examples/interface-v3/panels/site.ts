import type { Plan } from '@everlight/editor/panels'
import { ui } from 'everlight-engine/ui'
import { button, feedback, gated, line, panelKit, reading, stack, type Visual } from './kit.js'

const plan: Plan = {
  reads: {
    feature: { op: 'selection.feature' },
    height: { op: 'feature.number', feature: 'feature', field: 'height' },
    haze: { op: 'world.parameter', path: 'environment.haze' },
    clouds: { op: 'world.parameter', path: 'environment.clouds' },
    view: { op: 'view.target' },
  },
  edit: { fields: ['height', 'haze'] },
  focus: { feature: 'feature', view: 'view' },
}

function edit(visual: Visual, field: string, label: string) {
  const read = (key: string) => ui.input('draft', 'fields', field, key)
  const spec = { key: 'editor', field, label, raw: read('raw'), error: read('error') }
  return ui.when(
    'edit-' + field,
    read('canEdit'),
    visual.draft({ ...spec, disabled: false }),
    visual.draft({ ...spec, disabled: true }),
  )
}

export function siteKit(v: Visual, id: string, title: string) {
  return panelKit(
    id,
    title,
    [380, 540],
    plan,
    stack(
      'site',
      stack('target', reading(v, 'feature', '구조물'), reading(v, 'view', '대상 뷰')),
      gated('focus', '초점 맞추기', ui.request('focus', {}), ui.input('status', 'canFocus')),
      reading(v, 'height', '현재 높이', ['current'], 'm'),
      stack(
        'atmosphere',
        reading(v, 'haze', '현재 연무', ['current']),
        reading(v, 'clouds', '구름', ['current']),
      ),
      edit(v, 'height', '높이 (m)'),
      edit(v, 'haze', '연무'),
      ui.when(
        'conflict',
        ui.input('draft', 'conflict'),
        ui.text('warning', '원본과 충돌했습니다. 취소 후 다시 입력하세요.', { role: 'status' }),
      ),
      line(
        'actions',
        gated('apply', '적용', ui.request('apply', {}), ui.input('status', 'canApply')),
        button('cancel', '취소', ui.emit('cancel', {}), ui.input('status', 'busy')),
      ),
      feedback(),
    ),
  )
}
