import { Fragment, type ReactNode } from 'react'
import { attempt } from '../../../engine/src/result'
import type { Editor } from '../model/editor'
import { panelView } from '../panels/foundation'
import { readControl } from '../panels/interaction'
import { ControlField } from './ControlField'
import { Failure } from './Failure'

/** The compiled Foundation order drives both built-ins and project variants.
 * Only these local outlets can mount executable host code. */
export function PanelBody({
  editor,
  id,
  sections,
}: {
  editor: Editor
  id: string
  sections: Record<string, ReactNode>
}) {
  const def = editor.definition(id)
  return panelView(def).rows.map((row) => {
    if (row.kind === 'slot') {
      if (!Object.hasOwn(sections, row.id)) throw new Error('패널 영역이 없습니다. ' + row.id)
      return <Fragment key={row.id}>{sections[row.id]}</Fragment>
    }
    const read = attempt(() => readControl(editor, id, def, row), 'validation', 'control.invalid')
    return (
      <div key={row.id} data-control={row.id} className="panel-readout">
        {read.ok ? (
          <ControlField row={{ unit: read.value.info.unit, ...row }} value={read.value.value} disabled />
        ) : (
          <Failure error={read.error} />
        )}
      </div>
    )
  })
}
