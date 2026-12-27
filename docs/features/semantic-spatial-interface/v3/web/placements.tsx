import * as React from 'react'
import { createPortal } from 'react-dom'
import { pipe } from 'everlight-engine/result'
import { presentation, projectMarker } from 'everlight-engine/ui'
import { NumericStatus, VehicleStatus, type Reading } from './VehicleStatus'

// Serializable references. DOM elements, live values and handlers stay in the host.
const views = { 'durability@1': VehicleStatus, 'durability-digits@1': NumericStatus }
type Placement = Readonly<{
  view: keyof typeof views
  layout: 'auto' | 'vertical'
  theme: 'day' | 'night'
}>
const base: Placement = { view: 'durability@1', layout: 'auto', theme: 'day' }
const layout =
  (layout: Placement['layout']) =>
  (p: Placement): Placement => ({ ...p, layout })
const theme =
  (theme: Placement['theme']) =>
  (p: Placement): Placement => ({ ...p, theme })
export const editor = pipe(base, layout('vertical'))
export const hud = pipe(base, theme('night'))
export const marker = pipe(hud, layout('vertical'))

export function vehicleStore(initial: Reading) {
  return presentation<Reading>(initial)
}

type Host = {
  store: ReturnType<typeof vehicleStore>
  inspect?: () => void
}

export function MountedStatus({ placement, host }: { placement: Placement; host: Host }) {
  const { subscribe, read } = host.store
  const reading = React.useSyncExternalStore(subscribe, read, read)
  const View = views[placement.view]
  return (
    <div className="vehicle-mount" data-layout={placement.layout} data-theme={placement.theme}>
      <View {...reading} onInspect={host.inspect} />
    </div>
  )
}

type Views = {
  inspector: HTMLElement
  overlay: HTMLElement
  worldLayer: HTMLElement
  clip: Parameters<typeof projectMarker>[0]
  viewport: Parameters<typeof projectMarker>[1]
  visible: boolean
  hosts: { editor: Host; hud: Host; marker: Host }
}

// worldLayer covers the viewport at CSS origin (0, 0). The host supplies visibility.
export function Views({ inspector, overlay, worldLayer, clip, viewport, visible, hosts }: Views) {
  const point = visible ? projectMarker(clip, viewport) : undefined
  return (
    <>
      {createPortal(<MountedStatus placement={editor} host={hosts.editor} />, inspector)}
      {createPortal(<MountedStatus placement={hud} host={hosts.hud} />, overlay)}
      {point &&
        createPortal(
          <div className="vehicle-marker" style={{ left: point.x, top: point.y }}>
            <MountedStatus placement={marker} host={hosts.marker} />
          </div>,
          worldLayer,
        )}
    </>
  )
}
