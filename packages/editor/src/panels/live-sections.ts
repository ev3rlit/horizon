// Each surface owns the overlay and input handlers that share its canvas.
export const liveSections = {
  viewport: ['surface', 'transport'],
  play: ['surface', 'transport', 'session'],
  ui: ['mode', 'preview', 'content'],
  'reactive-context': [
    'document',
    'mode',
    'preview',
    'tree',
    'selection',
    'override',
    'translation',
    'status',
    'origin',
    'trace',
    'catalog',
    'response',
  ],
  // Keep the delegation, costs and scope with the commands they authorize.
  'plan-review': ['selection', 'revision', 'edit', 'approval', 'orders', 'status'],
} as const
