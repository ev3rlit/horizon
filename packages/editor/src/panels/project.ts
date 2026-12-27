import type { BoundPanel } from '../panels'
import type { ComponentType } from 'react'
import { sameData } from '../../../engine/src/declarations'
import { PanelRegistry, verifiedPanel } from '../model/registry'
import { declarePanel, type PanelDefinition, type Values } from './definition'
import { nameOf } from './recipes'

export type ToolProps = {
  id: string
  properties: Readonly<Values>
  configure: (properties: Values) => void
}

type Options = Pick<PanelDefinition, 'id' | 'title'> &
  Partial<Pick<PanelDefinition, 'size' | 'version' | 'properties'>> & {
    component: ComponentType<ToolProps>
    actions?: ComponentType<ToolProps>
  }

// Only the host supplies executable components. The serialized definition is
// an ordinary controls panel and remains readable in a host without this kit.
export function defineTool({ component, actions, ...options }: Options) {
  const definition = declarePanel({
    version: 1,
    ...options,
    renderer: 'controls',
    parts: [{ kind: 'add', row: { id: 'host', kind: 'value', label: '프로젝트 도구가 필요합니다' } }],
  })
  return Object.freeze({ definition, component, actions })
}
export type ProjectTool = ReturnType<typeof defineTool>
export function registerProjectTools(
  entries: readonly ProjectTool[],
  panels: readonly PanelDefinition[] = [],
  boundPanels: readonly BoundPanel[] = [],
) {
  // ProjectCanvas has no world. Only the editor can mount document-bound panels.
  const definitions = entries.map((t) => t.definition)
  const registry = new PanelRegistry(definitions)
  const editorLibrary = {
    definitions: [...definitions, ...panels],
    ...(boundPanels.length && { boundPanels: boundPanels.map(verifiedPanel) }),
  }
  if (panels.length || boundPanels.length)
    new PanelRegistry(editorLibrary.definitions, editorLibrary.boundPanels)
  const byName = new Map(entries.map((t) => [nameOf(t.definition), t]))
  return {
    definitions,
    editorLibrary,
    get(id: string, version?: number) {
      const def = registry.get(id, version)
      const tool = byName.get(nameOf(def))
      if (!tool) throw Error('프로젝트에 등록되지 않은 도구입니다. ' + id)
      return tool
    },
    resolve(def: PanelDefinition) {
      const tool = byName.get(nameOf(def))
      return tool && sameData(def, tool.definition) ? tool : undefined
    },
  }
}
export type ProjectTools = ReturnType<typeof registerProjectTools>
