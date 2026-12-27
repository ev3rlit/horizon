import * as React from 'react'
import { command, confirmed, flow, input, on, open, screen, submit } from 'everlight-engine/ui'
import { difference, samples } from './recording'
import type { Kit, ToolProps, WidgetProps } from './workspace'

export const editing = flow(
  input('edit', 'Interval'),
  screen('Timeline', { layer: 'tools', params: 'Interval', result: 'Interval' }),
  on('editRange', 'edit', open('Timeline')),
  command('choose', 'Interval'),
  on('apply', confirmed('Timeline'), submit('choose')),
)

function Comparison({ selection, send }: WidgetProps) {
  const { from, to } = selection
  return (
    <div className="comparison">
      <strong>구간 변화</strong>
      <span>
        {samples[from].second}초 → {samples[to].second}초
      </span>
      <output>{difference(selection)}점</output>
      <button type="button" onClick={() => send('edit')}>
        구간 편집
      </button>
    </div>
  )
}

function Timeline({ selection, confirm, back }: ToolProps) {
  const [draft, setDraft] = React.useState(selection)
  return (
    <section aria-label="구간 편집">
      <h3>
        구간 편집 <output>{difference(draft)}점</output>
      </h3>
      {(['from', 'to'] as const).map((edge) => (
        <label key={edge}>
          {edge === 'from' ? '시작' : '끝'} · {samples[draft[edge]].second}초
          <input
            type="range"
            value={draft[edge]}
            min={edge === 'from' ? 0 : draft.from + 1}
            max={edge === 'from' ? draft.to - 1 : samples.length - 1}
            aria-valuetext={samples[draft[edge]].second + '초'}
            onChange={(event) => setDraft({ ...draft, [edge]: event.currentTarget.valueAsNumber })}
          />
        </label>
      ))}
      <div className="actions">
        <button type="button" onClick={back}>
          취소
        </button>
        <button type="button" className="apply" onClick={() => confirm(draft)}>
          구간 적용
        </button>
      </div>
    </section>
  )
}

export const replay = { plan: editing, Widget: Comparison, tools: { Timeline } } satisfies Kit
