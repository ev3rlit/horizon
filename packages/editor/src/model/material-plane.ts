import type { Editor } from './editor'
import { allSheets, deckOf, type Sheet } from './canvases'
import { refs } from './workspace'
import { launchSheet } from '../panels/sheets'
import { savePackage } from './package'
import { materialCanvas } from '../panels/recipes'

/** A material declaration belongs to the editor. Its projection is visible on
 * authoring canvases, never on the other tabs opened just to inspect a model. */
export function showsMaterialNodes(editor: Editor, sheet: Sheet) {
  if (!('kind' in sheet.layout && sheet.layout.kind === 'canvas')) return false
  if (editor.notes.origins?.some((o) => o.sheet === sheet.id && o.recipe.id === materialCanvas.id))
    return true
  return refs(sheet.layout).some((id) =>
    ['material-library', 'material-assets', 'material-inspector'].includes(editor.kind(id)),
  )
}

const pending = new WeakMap<Editor, string>()
export function takeMaterialFocus(editor: Editor, sheet: string) {
  if (pending.get(editor) !== sheet) return false
  pending.delete(editor)
  return true
}
export function returnToMaterial(editor: Editor) {
  const page = allSheets(deckOf(editor)).find((p) => showsMaterialNodes(editor, p))
  if (page) {
    pending.set(editor, page.id)
    editor.tab({ kind: 'select', id: page.id })
  } else {
    const opened = launchSheet(editor, editor.activeTab.id, materialCanvas, {}, editor.game.world)
    pending.set(editor, opened.sheet)
    if (editor.openLayout(savePackage(opened.desk)).ok) editor.focusTab(opened.sheet)
  }
}
