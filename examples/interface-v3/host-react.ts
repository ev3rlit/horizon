import { createElement } from 'react'
import { useInterfaceSnapshot } from '@everlight/game-ui/react-dom'
import type { mountPublicPanel } from './host.js'

type Panel = ReturnType<typeof mountPublicPanel>

/** Subscribe without opening another observation or storing the actor's data in React state. */
export function usePanel(panel: Panel) {
  return useInterfaceSnapshot(panel.session, panel.session.read)
}

/** Add the same live panel to an existing React application. */
export function PublicPanel({ panel }: { panel: Panel }) {
  const view = usePanel(panel)
  if (!view) return null
  return createElement(
    'section',
    { 'aria-label': view.source.id },
    view.children.map(({ key, props }) => {
      if (props.role === 'button')
        return createElement(
          'button',
          { key, type: 'button', disabled: !!props.disabled, onClick: () => panel.activateKey(key) },
          String(props.name),
        )
      if (props.role === 'meter')
        return createElement('meter', {
          key,
          'aria-label': String(props.name),
          value: Number(props.value),
          min: 0,
          max: 1,
        })
      return createElement('span', { key }, String(props.text))
    }),
  )
}
