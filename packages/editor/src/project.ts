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
