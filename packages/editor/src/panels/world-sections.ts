/** Default order of the world editor's independently composable regions. */
export const worldSections = {
  hierarchy: ['search', 'summary', 'features', 'duplicate'],
  assets: ['architecture', 'terrain', 'environment'],
  terrain: ['terrain', 'environment'],
  shader: ['flow', 'terrain', 'layers', 'render'],
  declaration: ['formats', 'document', 'source'],
  signals: ['connections', 'file', 'source'],
  timeline: ['transport', 'keyframes', 'lens'],
  rules: ['target', 'effects', 'source'],
  profiler: ['runtime', 'views', 'activity'],
} as const
