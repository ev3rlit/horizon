import type { ProjectSource } from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import { author, millimetres } from '../author.mts'
import { castella, castellaModel, castellaProject, type Stage } from './design.ts'

const { root } = castellaModel
const stages = castella.map((section) => section.id as Stage)

// Re-read the authored functions in one undoable change. Keep the viewer's
// proportions and do not reveal groups that have not arrived yet.
function refresh(source: ProjectSource, through?: Stage) {
  const visible = new Set(source.root.groups.map((group) => group.id))
  const sections = through ? castella.slice(0, stages.indexOf(through) + 1) : castella
  const items = sections.flatMap((section) =>
    'items' in section ? section.items.filter((item) => through || visible.has(item.id)) : [],
  )
  if (!through && items.length !== visible.size) throw Error('live.order')
  const values = Object.fromEntries(
    Object.entries(root.values).map(([key, initial]) => [key, source.root.values[key] ?? initial]),
  )
  const { files } = modeling.modelAssemblySource(
    {
      ...castellaModel,
      root: { ...root, presentation: source.root.presentation ?? root.presentation, values },
    },
    items,
  )
  return { changes: files.map((file) => ({ ...file, beforeDigest: source.digests[file.path] })) }
}

await author<Stage>({
  id: root.id,
  stages,
  composition: { assembly: castellaModel, sections: castella, partition: 'sections' },
  open: castellaProject,
  extend: refresh,
  edits: { refresh, refreshAll: (source) => refresh(source, 'finish') },
  adjustments: Object.fromEntries(
    Object.keys(root.values).map((key) => [
      key,
      (n?: number) => {
        if (key !== 'widthPct') return { [key]: millimetres(n) }
        if (n === undefined) throw Error('live.percent')
        return { widthPct: n }
      },
    ]),
  ),
})
