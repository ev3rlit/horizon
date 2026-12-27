import { compileContexts, set } from 'everlight-engine/context'

// Domain data is owned by the caller. The engine resolves and validates scoped choices.
const plan = compileContexts({
  version: 1,
  inputs: [
    { id: 'ui.system', type: 'string', choices: ['Everlight', 'Relay'], default: 'Everlight' },
    { id: 'ui.theme', type: 'string', choices: ['dark', 'light'], default: 'dark' },
    { id: 'ui.borrowMeter', type: 'boolean', default: false },
  ],
})

export function preferences() {
  const scope = plan.create().open({ id: 'catalog' })
  return {
    subscribe: (notify: () => void) => scope.observe(notify),
    snapshot: () => scope.version,
    system: () => (scope.read('ui.system') === 'Relay' ? ('Relay' as const) : ('Everlight' as const)),
    theme: () => (scope.read('ui.theme') === 'dark' ? ('dark' as const) : ('light' as const)),
    borrowMeter: () => scope.read('ui.borrowMeter') === true,
    choose: (name: string) => scope.apply([set('ui.system', name), set('ui.borrowMeter', false)]),
    toggleTheme: () =>
      scope.apply([set('ui.theme', scope.read('ui.theme') === 'dark' ? 'light' : 'dark')]),
    toggleMeter: () => scope.apply([set('ui.borrowMeter', !scope.read('ui.borrowMeter'))]),
    dispose: () => scope.dispose(),
  }
}
