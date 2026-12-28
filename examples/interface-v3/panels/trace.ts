import type { Plan } from '@everlight/editor/panels'
import { ui } from 'everlight-engine/ui'
import { localize, panelKit, reading, sample, stack, type Visual } from './kit.js'

function count(v: Visual, source: string, key: string, label: string) {
  return v.value({ key, label, text: ui.input(source, 'value', key) })
}

function timedRow(v: Visual) {
  return v.value({ key: 'time', label: '시각', text: ui.item('tick'), unit: 'µs' })
}

function component(v: Visual, name: string, label: string) {
  const cause = name + '-cause'
  return stack(
    name + '-history',
    reading(v, name, label),
    sample(
      v,
      cause,
      label + ' 변화',
      stack(
        'history',
        stack(
          'coverage',
          v.value({
            key: 'coverage',
            label: '기록 범위',
            text: localize(ui.input(cause, 'value', 'coverage'), {
              disabled: '꺼짐',
              summary: '요약',
              partial: '일부 기록',
              recorded: '기록됨',
              initial: '초기값',
            }),
          }),
          count(v, cause, 'omitted', '생략'),
        ),
        v.list({
          key: 'changes',
          label: label + ' 변화',
          items: ui.input(cause, 'value', 'changes'),
          keyBy: ui.item('key'),
          row: stack(
            'change',
            timedRow(v),
            v.value({ key: 'before', label: '이전', text: ui.item('before') }),
            v.value({ key: 'after', label: '이후', text: ui.item('after') }),
          ),
        }),
      ),
    ),
  )
}

export function traceKit(v: Visual, id: string, title: string, limit = 5, eventAlias = 'events') {
  const plan: Plan = {
    reads: {
      entity: { op: 'selection.entity', scope: 'canvas' },
      strength: { op: 'run.number', entity: 'entity', component: 'strength' },
      opening: { op: 'run.number', entity: 'entity', component: 'opening' },
      'strength-cause': { op: 'run.cause', field: 'strength' },
      'opening-cause': { op: 'run.cause', field: 'opening' },
      [eventAlias]: { op: 'run.events', entity: 'entity', limit },
      metrics: { op: 'run.metrics' },
    },
  }
  const events = sample(
    v,
    eventAlias,
    '입출력',
    stack(
      'window',
      stack(
        'counts',
        count(v, eventAlias, 'retained', '보관'),
        count(v, eventAlias, 'matching', '일치'),
        count(v, eventAlias, 'omitted', '생략'),
      ),
      v.list({
        key: 'recent',
        label: '최근 입출력 ' + limit + '건',
        items: ui.input(eventAlias, 'value', 'rows'),
        keyBy: ui.item('key'),
        row: stack(
          'event',
          stack(
            'header',
            timedRow(v),
            ui.text('kind', localize(ui.item('kind'), { input: '입력', output: '출력' })),
            ui.text('name', ui.item('name')),
          ),
          ui.text('payload', ui.item('value')),
        ),
      }),
    ),
  )
  const metrics = sample(
    v,
    'metrics',
    '실행 합계',
    stack(
      'totals',
      ui.text('title', '실행 합계'),
      stack(
        'work',
        count(v, 'metrics', 'stages', '단계'),
        count(v, 'metrics', 'evaluations', '평가'),
        count(v, 'metrics', 'changes', '변경'),
      ),
      stack(
        'result',
        count(v, 'metrics', 'outputs', '출력'),
        count(v, 'metrics', 'failures', '실패'),
        count(v, 'metrics', 'omitted', '생략'),
      ),
    ),
  )

  return panelKit(
    id,
    title,
    [440, 640],
    plan,
    stack(
      'trace',
      reading(v, 'entity', '엔티티'),
      component(v, 'strength', '강도'),
      component(v, 'opening', '개방도'),
      events,
      metrics,
    ),
  )
}
