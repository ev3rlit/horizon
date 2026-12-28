import type { Plan } from '@everlight/editor/panels'
import { ui } from 'everlight-engine/ui'
import { button, feedback, gated, panelKit, reading, sample, stack, type Visual } from './kit.js'

const plan: Plan = {
  reads: {
    document: { op: 'document.revision' },
    instances: { op: 'play.instances', document: 'document' },
  },
  restartLatest: { instances: 'instances' },
}

export function copiesKit(v: Visual, id: string, title: string) {
  const row = ui.when(
    'different',
    ui.item('different'),
    stack(
      'copy',
      ui.text('label', ui.item('label'), { style: { fontWeight: 700 } }),
      stack(
        'stats',
        v.value({ key: 'baseline', label: '시작 판본', text: ui.item('baseline') }),
        v.value({ key: 'time', label: '시각', text: ui.item('tick'), unit: 'µs' }),
        v.value({ key: 'inputs', label: '입력', text: ui.item('inputs') }),
      ),
      ui.when('loading', ui.item('loading'), ui.text('waiting', '불러오는 중', { role: 'status' })),
      gated(
        'restart',
        '최신판으로 재시작',
        ui.request('restartLatest', { key: ui.item('key') }),
        ui.item('canRestart'),
      ),
    ),
  )

  return panelKit(
    id,
    title,
    [420, 480],
    plan,
    stack(
      'copies',
      stack(
        'header',
        reading(v, 'document', '문서 판본'),
        button('refresh', '새로고침', ui.emit('refresh', {})),
      ),
      sample(
        v,
        'instances',
        '플레이 사본',
        v.list({
          key: 'copies',
          label: '판본이 다른 사본',
          items: ui.input('instances', 'value'),
          keyBy: ui.item('key'),
          row,
        }),
      ),
      feedback(),
    ),
  )
}
