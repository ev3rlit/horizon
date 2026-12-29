import { openAuthoring, type Participant } from 'everlight-engine/live'
import { ui, type Definition } from 'everlight-engine/ui'
import { editDocument } from 'everlight-engine/ui/authoring'
import type { WidgetProjectOptions } from '../panels/widget-document'

const status = ui.define({
  kind: 'widget',
  id: 'status',
  version: 1,
  body: ui.group('body', [ui.text('label', '연구동'), ui.text('state', '열림')], {
    layout: ui.distribute('block', 8),
  }),
})
const local = { lock: { catalog: {}, releases: {} }, allowed: () => true }
const valid = (gap: unknown): gap is number =>
  typeof gap === 'number' && Number.isFinite(gap) && gap >= 0

/** The owner publishes a complete, precompiled widget source. No live view sees candidate edits. */
export function bindGapWidget(source: Definition, options: WidgetProjectOptions, field = 'gap') {
  const { catalog, capabilities, providers } = options.lock
  function open(input: Definition) {
    const doc = editDocument(input, {
      catalog,
      profile: { capabilities: capabilities ?? [], providers: providers ?? [] },
      allowed: options.allowed,
    })
    if (!doc.ok) throw new Error(doc.error.code)
    return doc.value
  }
  let current = open(source).read()
  const layout = current.source.body?.layout
  if (
    current.source.kind !== 'widget' ||
    !layout ||
    typeof layout !== 'object' ||
    !('kind' in layout) ||
    layout.kind !== 'distribute' ||
    !('gap' in layout) ||
    !valid(layout.gap)
  ) {
    throw new Error('ui.layout')
  }
  const participant: Participant = {
    prepare(next, previous) {
      if (!valid(next[field])) throw new Error('ui.gap')
      const candidate = open(current.source)
      const command = {
        commandId: field + '-' + (current.revision + 1),
        document: current.source.id,
        scope: 'definition' as const,
        baseRevision: candidate.read().revision,
        path: ['body', 'layout', 'gap'],
        before: previous[field],
        after: next[field],
      }
      const result = candidate.apply(command)
      if (!result.ok) throw new Error(result.error.code)
      const prepared = { ...candidate.read(), revision: current.revision + 1 }
      return {
        install() {
          current = prepared
        },
        discard() {
          /* Private source and plan have no sessions or device handles. */
        },
      }
    },
  }
  return { initial: layout.gap, participant, read: () => current.source }
}

/** With no project input this opens the local two-line status widget. */
export function openGapWidget(source: Definition = status, options: WidgetProjectOptions = local) {
  const { initial, participant, read } = bindGapWidget(source, options)
  const owner = openAuthoring({
    values: { gap: initial },
    participants: [participant],
    writable: (key) => key === 'gap',
    validate: ({ gap }) => (valid(gap) ? undefined : 'ui.gap'),
  })
  return { owner, read }
}
