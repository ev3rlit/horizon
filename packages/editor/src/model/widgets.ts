import { sameData } from '../../../../src/engine/declarations'
import { frameValue, readUI, type UI } from '../../../../src/engine/ui'
import { attempt } from '../../../../src/engine/result'
import { reject } from './edit'

export type UIDocument = { tree: UI; revision: number }
export function uiDocument(): UIDocument {
  const value = frameValue('environment.clouds')
  return {
    revision: 0,
    tree: readUI([
      {
        kind: 'panel',
        id: 'panel',
        space: 'screen',
        anchor: 'top-right',
        width: 240,
        padding: 16,
        gap: 11,
        children: [
          {
            kind: 'stack',
            direction: 'horizontal',
            children: [
              { kind: 'text', value: '구름량', weight: 'bold' },
              { kind: 'text', value, format: 'percent', align: 'end', tone: 'accent' },
            ],
          },
          { kind: 'progress', id: 'cover', value, label: '구름량', tone: 'accent' },
        ],
      },
    ]),
  }
}
export function reviseUI(base: UIDocument, revision: number, input: unknown) {
  return attempt(
    () => {
      if (revision !== base.revision)
        reject('revision.conflict', ['ui'], 'UI 선언의 버전이 변경되었습니다.')
      return { tree: readUI(input), revision: revision + 1 }
    },
    'validation',
    'ui.invalid',
  )
}

// UI files are independent artifacts. Their timeline never enters the world
// or the shared desk, only validated trees may replace the current preview.
export class WidgetFile {
  current = uiDocument()
  private exported = this.current.tree
  get dirty() {
    return !sameData(this.current.tree, this.exported)
  }
  markExported() {
    this.exported = this.current.tree
  }
  revert() {
    return this.commit(this.current.revision, this.exported)
  }
  private past: UI[] = []
  private future: UI[] = []
  can(direction: 'undo' | 'redo') {
    return !!(direction === 'undo' ? this.past : this.future).length
  }
  commit(revision: number, input: unknown) {
    const next = reviseUI(this.current, revision, input)
    if (next.ok && !sameData(next.value.tree, this.current.tree)) {
      this.past.push(this.current.tree)
      if (this.past.length > 32) this.past.shift()
      this.future = []
      this.current = next.value
    }
    return next
  }
  travel(direction: 'undo' | 'redo') {
    const undo = direction === 'undo'
    const next = (undo ? this.past : this.future).pop()
    if (next) {
      const destination = undo ? this.future : this.past
      destination.push(this.current.tree)
      this.current = { tree: next, revision: this.current.revision + 1 }
    }
  }
}
