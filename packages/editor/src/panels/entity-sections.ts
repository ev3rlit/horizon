// The entity inspector and the component editor share the same editable fields.
const componentSections = ['target', 'form', 'create', 'fields', 'relations'] as const

export const entitySections = {
  'game-hierarchy': ['create', 'form', 'search', 'entities', 'actions', 'scope'],
  'entity-inspector': componentSections,
  'component-editor': componentSections,
  'rule-editor': ['target', 'form', 'create', 'rules'],
  'rule-graph': ['target', 'unit', 'graph', 'source', 'export'],
  'execution-trace': ['playback', 'target', 'capture', 'report'],
  'execution-metrics': ['capture', 'recording', 'metrics'],
  'runtime-inspector': ['playback', 'target', 'readings', 'events'],
  console: ['playback', 'target', 'event', 'response'],
  problems: ['count', 'issues'],
} as const
