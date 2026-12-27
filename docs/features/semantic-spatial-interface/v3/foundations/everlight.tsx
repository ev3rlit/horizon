import * as React from 'react'
import { flow, input, on, open, screen } from 'everlight-engine/ui'
import { Gauge, statusWith } from '../web/VehicleStatus'
import { capacity, samples } from './recording'
import type { Kit, ToolProps, WidgetProps } from './workspace'

export const inspection = flow(
  input('inspect', 'Interval'),
  screen('Source', { layer: 'tools', params: 'Interval' }),
  on('explain', 'inspect', open('Source')),
)

const VehicleStatus = statusWith((props) => (
  <>
    <Gauge {...props} />
    <strong>{Math.round((100 * props.amount.current) / props.amount.max)}%</strong>
  </>
))

function Status({ selection, send }: WidgetProps): React.ReactElement {
  const { current, second } = samples[selection.to]
  return (
    <VehicleStatus
      title={'내구도 · ' + second + '초'}
      amount={{ unit: 'durability', current, max: capacity }}
      onInspect={() => send('inspect')}
    />
  )
}

function Source({ selection, back }: ToolProps) {
  return (
    <section aria-label="값의 출처">
      <h3>값의 출처</h3>
      {[selection.from, selection.to].map((i) => (
        <div className="sample" key={i}>
          <span>{samples[i].second}초</span>
          <code>samples[{i}].current</code>
          <strong>
            {samples[i].current} / {capacity}
          </strong>
        </div>
      ))}
      <button type="button" onClick={back}>
        닫기
      </button>
    </section>
  )
}

export const everlight = { plan: inspection, Widget: Status, tools: { Source } } satisfies Kit
