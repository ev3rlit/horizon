import { catalog } from '../model/registry'
import { scopeOf, type TabCommand } from '../model/canvases'
import type { Editor } from '../model/editor'
import type { Side } from '../model/workspace'

type Transfer = Extract<TabCommand, { kind: 'transfer' }>
export function describeTransfer(
  editor: Editor,
  id: string,
  to?: string,
  dock?: { to: string; side: Side },
  copy = false,
) {
  const kind = editor.kind(id)
  const slot = editor.workspace.objects.find((t) => t.id === id)!
  const command: Transfer = {
    kind: 'transfer',
    tool: id,
    ...(to && { to }),
    ...(dock && { dock }),
    ...(copy && { copy }),
  }
  const selected = editor.target(id)
  const name = kind === 'inspector' && selected ? selected : catalog[kind].title
  if (!to) command.title = name.slice(0, 64)
  let binding = ''
  if (slot.kind === 'inspector' && slot.target.kind === 'selection') {
    const viewer = to
      ? scopeOf(editor, to).objects.find(
          (t) => t.kind === 'viewport' && editor.kind(t.id) === 'viewport',
        )
      : undefined
    if (viewer?.kind === 'viewport') {
      command.follow = viewer.selectionScope
      binding = '선택 추적 · ' + viewer.selectionScope
    } else if (selected || !['inspector', 'hierarchy'].includes(kind)) {
      command.pin = selected ?? 'unselected'
      if (kind === 'inspector' || kind === 'hierarchy') binding = selected + ' 고정'
    }
  }
  return { command, binding }
}
