import { hostTemplate } from './foundation'
import { type Instances } from './definition'
import { declarationReader } from '../../../engine/src/authoring'
import { openContextTools, type ContextReport } from '../../../engine/src/context-tools'
import { asIssue, err, type Result } from '../../../engine/src/result'
import { inventoryDocument } from '../../../../examples/reactive-context/workbench'

export const contextPanel = hostTemplate({
  id: 'reactive-context',
  title: '컨텍스트 · 번역',
  version: 1,
  renderer: 'reactive-context',
  size: [560, 650],
  commands: [
    'dock',
    'duplicate',
    'close',
    'inspect',
    'trace',
    'preview',
    'override',
    'inherit',
    'validate',
    'export',
    'import',
  ],
  capabilities: ['read'],
})
const reader = declarationReader((data) => data)

// The panel instance owns an isolated set of documents across tab switches.
// No game mutation, file writer or network capability enters this object.
class Copy {
  tools = openContextTools(inventoryDocument)
  generation = 0
  name = 'Forge · 예제'
  scope = 'previewJa'
  key = 'locale.language'
  locale = 'en-US'
  translation = false
  result?: Result<ContextReport>
  loading = false
  closed = false

  select(scope: string, key: string) {
    this.scope = scope
    this.key = key
    this.result = undefined
  }
  execute(request: unknown) {
    this.result = this.tools.execute(request)
    if (this.result.ok) return this.result.value
  }
  async read(file: File, translate: boolean, notify: () => void) {
    if (this.loading || this.closed) return
    this.loading = true
    notify()
    try {
      const source = await file.text()
      if (this.closed) return
      const value = /\.ya?ml$/i.test(file.name) ? reader.yaml(source) : reader.json(source)
      if (translate) {
        const result = this.execute({
          action: 'import',
          base: this.tools.document().revision,
          sheet: value,
        })
        if (result) this.locale = (value as { locale: string }).locale
      } else {
        const next = openContextTools(value)
        const { keys = [], scopes = [] } = next.run({ action: 'list' })
        this.tools.dispose()
        this.tools = next
        this.generation++
        this.name = file.name
        this.select(scopes.find((s) => s.kind === 'preview')?.id ?? scopes[0]?.id ?? '', keys[0] ?? '')
        this.translation = false
        this.locale = next.document().catalog?.locale === 'en-US' ? 'ja-JP' : 'en-US'
      }
    } catch (error) {
      this.result = err(asIssue(error, 'validation', 'context.file'))
    } finally {
      this.loading = false
      if (!this.closed) notify()
    }
  }
  dispose() {
    this.closed = true
    this.tools.dispose()
  }
}
const copies = new WeakMap<Instances, Map<string, Copy>>()
export function contextCopy(instances: Instances, id: string) {
  let panels = copies.get(instances)
  if (!panels) copies.set(instances, (panels = new Map()))
  const found = panels.get(id)
  if (found) return found
  const copy = new Copy()
  panels.set(id, copy)
  instances.own(id, () => {
    panels.delete(id)
    copy.dispose()
  })
  return copy
}
