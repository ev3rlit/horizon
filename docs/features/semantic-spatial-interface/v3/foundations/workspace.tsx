import * as React from 'react'
import { flow, layer, linkFlow, presentation, screen, start, type Flow } from 'everlight-engine/ui'
import { full, Interval } from './recording'

// Conventions of this example. Only the flow is serializable.
export type WidgetProps = { selection: Interval; send: (input: string) => void }
export type ToolProps = { selection: Interval; confirm: (next: Interval) => void; back: () => void }
export type Kit = {
  plan: Flow
  Widget: React.ComponentType<WidgetProps>
  tools: Record<string, React.ComponentType<ToolProps>>
}

const shell = flow(
  layer('main', { order: 0 }),
  layer('tools', { order: 1, input: 'exclusive' }),
  screen('Dashboard', { layer: 'main' }),
  start('Dashboard'),
)

export function session(kit: Kit, initial = full) {
  const { plan, tools } = kit
  for (const { id } of plan.screens) {
    if (!Object.hasOwn(tools, id)) throw new Error('Missing view: ' + id)
  }
  const selected = presentation(Interval.parse(initial))
  const run = linkFlow(flow(shell, plan), {
    types: { Interval },
    commands: {
      choose(value: Interval) {
        selected.publish(value) // Local selection only. Never write to the game.
        return true
      },
    },
  })
  return { run, kit, selected }
}

export function Workspace({ active }: { active: ReturnType<typeof session> }) {
  const { run, kit, selected } = active
  const view = React.useSyncExternalStore(run.subscribe, run.read, run.read)
  const selection = React.useSyncExternalStore(selected.subscribe, selected.read, selected.read)
  const top = view.visible.at(-1)!
  const Tool = kit.tools[top.screen]
  const [error, setError] = React.useState('')
  const area = React.useRef<HTMLDivElement>(null)
  const opener = React.useRef<HTMLElement | null>(null)

  React.useLayoutEffect(() => {
    if (Tool) area.current?.querySelector<HTMLElement>('input, button')?.focus()
    else opener.current?.focus()
  }, [top.key, Tool])

  function send(name: string) {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement
    const result = run.send(name, selection)
    setError(result.ok ? '' : result.error.code)
  }
  function confirm(next: Interval) {
    const result = run.confirm(top.key, next)
    setError(result.ok ? '' : result.error.code)
  }
  function back() {
    setError('')
    run.back()
  }

  return (
    <div
      onKeyDown={(event) => {
        if (Tool && event.key === 'Escape') back()
      }}
    >
      <fieldset aria-label="선택한 구간" disabled={!!Tool}>
        <kit.Widget selection={selection} send={send} />
      </fieldset>
      <div ref={area}>
        {Tool && (
          <Tool key={top.key} selection={Interval.parse(top.params)} confirm={confirm} back={back} />
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
