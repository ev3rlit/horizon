import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { InterfaceView } from '@everlight/game-ui/react-dom'
import type { Proposal } from 'everlight-engine/ui/authoring'
import { defineTool, type ToolProps } from './project'
import type { WidgetSample, WidgetDocument } from './widget-document'

export type WidgetField = {
  label: string
  path: readonly string[]
  scope?: Proposal['scope']
}
export type WidgetToolOptions = {
  id: string
  title: string
  version?: number
  document: WidgetDocument
  sample: (id: string) => WidgetSample
  fields?: readonly WidgetField[]
  width?: number
  height?: number
}
type Preview = ReturnType<WidgetDocument['open']>

function valueAt(source: unknown, path: readonly string[]): unknown {
  let value = source
  for (const key of path) {
    if (Array.isArray(value)) value = value.find((el) => el?.key === key)
    else if (value && typeof value === 'object' && Object.hasOwn(value, key))
      value = (value as Record<string, unknown>)[key]
    else return
  }
  return value
}

/** Register the same widget as a project panel or an embedded ProjectCanvas tool. */
export function defineWidgetTool(options: WidgetToolOptions) {
  const { document, fields = [], width = 320, height = 120 } = options
  function sessionId() {
    return 'widget-' + crypto.randomUUID()
  }
  function PreviewPanel({ preview }: { preview: Preview }) {
    const state = useSyncExternalStore(preview.subscribe, preview.read)
    const [error, warn] = useState('')
    const [draft, change] = useState<{ command: Proposal; text: string } | undefined>()
    const { source, plan } = document.read()
    function apply() {
      if (!draft) return
      const result = document.apply(draft.command)
      warn(result.ok ? '' : result.error.code)
      if (result.ok) change(undefined)
    }
    function travel(action: 'undo' | 'redo') {
      const result = document[action](sessionId())
      warn(result.ok ? '' : result.error.code)
      if (result.ok) change(undefined)
    }
    return (
      <section className="widget-tool" aria-label={options.title}>
        <div className="widget-preview">
          <InterfaceView
            frame={state.frame}
            options={{ label: '게임 미리보기', onEvent: preview.input }}
          />
        </div>
        <div className="widget-info">
          <span>
            {source.id} · v{source.version} · 편집 {state.revision}
          </span>
          <button type="button" onClick={() => travel('undo')}>
            실행 취소
          </button>
          <button type="button" onClick={() => travel('redo')}>
            다시 실행
          </button>
        </div>
        {fields.map(({ label, path, scope }) => {
          const value = valueAt(source, path)
          if (typeof value !== 'string' && typeof value !== 'number') return null
          const pending = draft?.command.path === path
          return (
            <form
              key={JSON.stringify(path)}
              onSubmit={(e) => {
                e.preventDefault()
                if (pending) apply()
              }}
            >
              <label>
                {label}
                <input
                  type={typeof value === 'number' ? 'number' : 'text'}
                  step={typeof value === 'number' ? 'any' : undefined}
                  value={pending ? draft.text : value}
                  disabled={!!draft && !pending}
                  onChange={(e) => {
                    const text = e.currentTarget.value
                    const after = typeof value === 'number' ? e.currentTarget.valueAsNumber : text
                    const command = pending
                      ? draft.command
                      : {
                          commandId: sessionId(),
                          document: source.id,
                          baseRevision: state.revision,
                          scope: scope ?? 'definition',
                          path,
                          before: value,
                        }
                    change({ text, command: { ...command, after } })
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing && event.key === 'Enter') event.preventDefault()
                    if (event.key === 'Escape') change(undefined)
                  }}
                />
              </label>
              <button type="submit" disabled={!pending}>
                적용
              </button>
              {pending && (
                <button type="button" onClick={() => change(undefined)}>
                  취소
                </button>
              )}
            </form>
          )
        })}
        {(error || state.error) && <p role="alert">{error || state.error}</p>}
        {state.last && (
          <output>
            {state.last.port} {JSON.stringify(state.last.args)}
          </output>
        )}
        <details>
          <summary>원본과 연결 위치</summary>
          <pre>{JSON.stringify({ source, origins: plan.origins }, null, 2)}</pre>
        </details>
      </section>
    )
  }
  function Tool({ id }: ToolProps) {
    const [preview, setPreview] = useState<Preview>()
    const [error, warn] = useState('')
    useLayoutEffect(() => {
      try {
        const value = document.open(options.sample(id), width, height)
        setPreview(value)
        return () => value.dispose()
      } catch {
        warn('연결할 입력과 원본을 확인하세요.')
      }
    }, [id])
    if (error) return <p role="alert">{error}</p>
    return preview ? <PreviewPanel preview={preview} /> : null
  }
  return defineTool({
    id: options.id,
    title: options.title,
    version: options.version ?? 1,
    size: [Math.max(360, width + 32), Math.max(300, height + 184)],
    component: Tool,
  })
}
