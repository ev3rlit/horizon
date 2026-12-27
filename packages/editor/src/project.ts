/**
 * Add project tools and panels to the spatial editor.
 * @module
 */
export {
  defineTool,
  registerProjectTools,
  type ProjectTools,
  type ProjectTool,
  type ToolProps,
} from './panels/project'
export { ProjectCanvas } from './ui/ProjectCanvas'
export {
  projectDesk,
  restoreProjectDesk,
  ProjectWorkspace,
  type Placement,
} from './model/project-canvas'
export {
  widgetDocument,
  restoreWidgetDocument,
  type WidgetDocument,
  type WidgetSample,
  type WidgetProjectOptions,
  type PreviewSnapshot,
} from './panels/widget-document'
export { defineWidgetTool, type WidgetToolOptions, type WidgetField } from './panels/widget-tool'

export { traceWidgetOrigin, type WidgetOriginFile } from './panels/widget-origin'

export { definePanel, derivePanel, editorPanels, type PanelOptions } from './model/registry'
export { propertyPanel, rowsOf, type Control, type Binding } from './panels/controls'
export {
  panelPorts,
  defineBoundPanel,
  readBoundPanel,
  writePanelKit,
  type BoundPanel,
  type Plan,
  type PanelPorts,
} from './panels'
export { exportKit, readKit, type Kit } from './panels/library'
export { structureInspector, deriveInspector } from './panels/inspector'
export type { PanelDefinition, ControlStep } from './panels/definition'
export { panelSlot, panelView, requiredSlots } from './panels/foundation'
