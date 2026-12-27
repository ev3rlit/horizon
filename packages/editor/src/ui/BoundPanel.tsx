import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { ViewNode } from 'everlight-engine/ui'
import type { BoundPanel } from '../panels'
import type { Editor } from '../model/editor'
import type { Scene } from '../host/scene'
import type { Sessions } from '../host/sessions'
import type { PanelSession } from '../host/panel-session'
import { panelMounts } from '../host/panel-mount'
import { BoundTargets } from './BoundTargets'
import './bound.css'

function display(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'object' && 'key' in value) return String(value.key)
  if (typeof value === 'number') return String(Number(value.toPrecision(12)))
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function Button({ host, node }: { host: PanelSession; node: ViewNode }) {
  const press = useRef<ReturnType<PanelSession['begin']>>(undefined)
  const cancel = () => {
    const held = press.current
    if (held) held.session.cancel(held.key)
    press.current = undefined
  }
  useLayoutEffect(() => cancel, [host])
  const name = display(node.props.name)
  return (
    <button
      type="button"
      aria-label={name}
      disabled={!!node.props.disabled}
      data-part={node.source.part}
      title={display(node.props.description) || undefined}
      onPointerDown={(e) => {
        cancel()
        if (e.isPrimary && e.button === 0) press.current = host.begin(node)
      }}
      onPointerCancel={cancel}
      onBlur={cancel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (!e.repeat) press.current = host.begin(node)
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          const held = press.current
          press.current = undefined
          if (held) host.release(held)
        }
      }}
      onClick={(e) => {
        const held = press.current
        press.current = undefined
        if (held) host.release(held)
        else if (e.detail === 0) host.dispatch(node)
      }}
    >
      {display(node.props.text) || name}
    </button>
  )
}

// Only known presentation fields are mapped. Authored data cannot inject DOM props or URLs.
function present(node: ViewNode, host: PanelSession): React.ReactNode {
  const p = node.props
  if (p.hidden) return null
  const part = node.source.part
  const name = display(p.name)
  if (node.kind === 'control' && p.role === 'button')
    return <Button key={node.key} {...{ host, node }} />
  if (node.kind === 'control' && (p.role === 'textbox' || p.role === 'spinbutton')) {
    const error = display(p.description)
    return (
      <input
        key={node.key}
        data-part={part}
        aria-label={name}
        aria-invalid={!!error}
        aria-description={error || undefined}
        type="text"
        inputMode="decimal"
        value={display(p.value)}
        disabled={!!p.disabled}
        onChange={(e) => host.dispatch(node, 'edit', { raw: e.currentTarget.value })}
      />
    )
  }
  const appearance = (p.style ?? {}) as Record<string, unknown>
  const layout = (p.layout ?? {}) as Record<string, unknown>
  const style: CSSProperties = {}
  if (typeof appearance.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(appearance.color))
    style.color = appearance.color
  if (typeof appearance.fontWeight === 'number') style.fontWeight = appearance.fontWeight
  if (typeof layout.gap === 'number') style.gap = Math.min(48, Math.max(0, layout.gap))
  if (node.kind === 'text') {
    const status = p.role === 'status'
    const text = display(p.text)
    return (
      <span
        key={node.key}
        data-part={part}
        data-numeric={appearance.numeric === true || undefined}
        aria-label={name || undefined}
        role={status ? 'status' : undefined}
        style={style}
      >
        {text}
      </span>
    )
  }
  const inline = layout.axis === 'inline'
  return (
    <div
      key={node.key}
      data-part={part}
      className={inline ? 'bound-line' : 'bound-block'}
      role={name ? 'group' : undefined}
      aria-label={name || undefined}
      style={style}
    >
      {node.children.map((child) => present(child, host))}
    </div>
  )
}

function Content({ host }: { host: PanelSession }) {
  const view = useSyncExternalStore(host.subscribe, host.read)
  return view ? present(view, host) : null
}

export function BoundPanelView({
  editor,
  id,
  scene,
  sessions,
  panel,
}: {
  editor: Editor
  id: string
  scene: Scene
  sessions: Sessions
  panel: BoundPanel
}) {
  const [host, set] = useState<PanelSession>()
  const mounts = panelMounts(editor)
  useLayoutEffect(() => {
    try {
      set(mounts.get(id, panel, scene, sessions))
    } catch (error) {
      set(undefined)
      editor.report(error)
    }
  }, [mounts, editor, id, panel, scene, sessions])
  return (
    <div className="studio-panel bound-panel">
      <BoundTargets editor={editor} id={id} canRead={(op) => mounts.canRead(panel, op)} />
      {host && <Content host={host} />}
    </div>
  )
}
