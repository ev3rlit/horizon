import type { Read } from '../panels'
import { boundSource } from '../model/registry'
import { scopeOf } from '../model/canvases'
import { Entry, type GameProps } from './GameFields'

// Settings belong to this canvas object. The portable panel receives only observations.
export function BoundTargets({
  editor,
  id,
  canRead,
}: GameProps & { canRead: (op: Read['op']) => boolean }) {
  const panel = boundSource(editor.definition(id))
  if (!panel) return null
  const reads = Object.values(panel.plan.reads)
  const has = (op: Read['op']) => reads.some((r) => r.op === op) && canRead(op)
  const entity = has('selection.entity')
  const feature = has('selection.feature')
  const camera = has('view.target')
  if (!entity && !feature && !camera) return null
  const sheet = editor.canvasOf(id)
  const objects = scopeOf(editor, sheet).objects
  const slot = objects.find((t) => t.id === id)
  const values = editor.propertiesOf(id)
  const update = (key: 'target' | 'view') => (value: string) => {
    const next = { ...values }
    if (value) next[key] = value
    else delete next[key]
    editor.configurePanel(id, next)
  }
  const wired = (port: string) =>
    editor.notes.bindings?.some((w) => w.to.tool === id && w.to.port === port)
  const views =
    feature || camera
      ? objects.filter((t) => t.kind === 'viewport' && editor.renderer(t.id) === 'viewport')
      : []
  const follow = views.find((t) => t.kind === 'viewport')
  const fixed = editor.busy
  return (
    <div className="author-target">
      {entity && !wired('target') && (
        <Entry
          name="대상 엔티티"
          fixed={fixed}
          value={String(values.target ?? '')}
          set={update('target')}
          options={[
            ['', '선택 추적'],
            ...(editor.game.world.simulation?.game.entities ?? []).map((e) => e.id),
          ]}
        />
      )}
      {feature && !wired('feature') && slot?.kind === 'inspector' && (
        <Entry
          name="대상 구조물"
          fixed={fixed}
          value={slot.target.kind === 'feature' ? slot.target.id : ''}
          set={(value) => {
            const target =
              !value && follow
                ? { kind: 'selection' as const, scope: follow.selectionScope }
                : { kind: 'feature' as const, id: value }
            editor.layout([{ kind: 'target', id, target }], sheet)
          }}
          options={[
            ...(follow ? [['', '선택 추적'] as const] : []),
            ...editor.game.world.architecture.features.flatMap((f) => (f.id ? [f.id] : [])),
          ]}
        />
      )}
      {camera && (
        <Entry
          name="편집 뷰"
          fixed={fixed}
          value={String(values.view ?? '')}
          set={update('view')}
          options={[['', '미지정'], ...views.map((t) => t.id)]}
        />
      )}
    </div>
  )
}
