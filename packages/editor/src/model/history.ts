import type { World } from '../../../engine/src/world'

export type Direction = 'undo' | 'redo'
// Snapshot the compact source document, never generated buffers or textures.
// Move the cursor only after validation, generation and first draw succeed.
export class History<Snapshot = World> {
  private undo: string[] = []
  private redo: string[] = []
  private group = ''
  private changedAt = -Infinity
  remember(before: Snapshot, group = '', now = performance.now()) {
    if (!group || group !== this.group || now - this.changedAt > 450) {
      this.undo.push(JSON.stringify(before))
      if (this.undo.length > 64) this.undo.shift()
    }
    this.group = group
    this.changedAt = now
    this.redo = []
  }
  endGroup() {
    this.group = ''
  }
  peek(direction: Direction) {
    return this[direction].at(-1)
  }
  commit(direction: Direction, before: Snapshot) {
    if (!this[direction].pop()) return
    this[direction === 'undo' ? 'redo' : 'undo'].push(JSON.stringify(before))
    this.endGroup()
  }
  clear() {
    this.undo = []
    this.redo = []
    this.endGroup()
  }
}
