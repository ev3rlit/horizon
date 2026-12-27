import * as React from 'react'
import { pipe } from 'everlight-engine/result'
import { confirmed, flow, on, open, replacePart, submit, type Flow } from 'everlight-engine/ui'
import { everlight } from './everlight'
import { replay } from './replay'
import type { Kit, WidgetProps } from './workspace'

// The project decides what happens when the user confirms an interval.
export const explainSelection = (plan: Flow) =>
  replacePart(
    plan,
    'rules',
    'apply',
    on('apply', confirmed('Timeline'), submit('choose'), open('Source')),
  )

export const combined = {
  plan: pipe(flow(everlight.plan, replay.plan), explainSelection),
  Widget: (props: WidgetProps): React.ReactElement => (
    <>
      <everlight.Widget {...props} />
      <replay.Widget {...props} />
    </>
  ),
  tools: { ...everlight.tools, ...replay.tools },
} satisfies Kit
