import { createRoot } from 'react-dom/client'
import { parseArgv } from '../../cli/src/argv'
import { Registry } from '../../cli/src/registry'
import { execute } from '../../cli/src/service'
import { inputResources } from '../../cli/src/semantic-input'
import { unwrap } from '../../cli/src/protocol'
import * as gameplay from '../../engine/src/gameplay/abilities'
import { InputEditor } from '../src/semantic-input'
import { openExample } from '../src/model/semantic-input'

function success<T>(result: gameplay.Result<T>) {
  if (result.status !== 'Succeeded') throw Error(JSON.stringify(result.failures))
  return result.value
}

/** The embedded CLI and the real canvas observe one owner. Only the host can advance or drain it. */
export async function mount(grounded: boolean) {
  const session = openExample()
  const definitions = new gameplay.DefinitionRegistry()
  success(
    definitions.prepare({
      schemaVersion: 1,
      kind: 'Ability',
      id: 'Jump',
      data: {
        implementation: { kind: 'Ability', id: 'Jump', version: 1 },
        triggers: [{ kind: 'WhileInputActive', tag: 'Jump' }],
        requirements: { op: 'All', tags: ['Grounded'] },
      },
    }),
  )
  const runtime = success(gameplay.AbilityRuntime.create(definitions, { Jump: () => {} }))
  const system = success(runtime.createSystem([]))
  if (grounded) success(system.addTag('Grounded'))
  success(system.grant('Jump'))
  const binding = success(gameplay.bindInput(system, session, { Jump: 'Jump' }))
  const history: gameplay.InputResponse[] = []
  const owner = { responses: () => history, authorizeReplay: () => true }
  const registry = new Registry(...inputResources(() => ({ session, generation: 1, ...owner })))
  let id = 0
  async function call(...args: string[]) {
    const { command } = parseArgv(
      [...args, '--session', 'local', '--generation', '1'],
      registry,
      'cmd' + ++id,
    )
    return unwrap(
      await execute(
        command,
        {
          project: '.',
          permissions: ['read', 'control', 'execute'],
          read: async () => '',
        },
        registry,
      ),
    )
  }
  const root = document.createElement('div')
  root.id = 'root'
  document.getElementById('root')!.replaceWith(root)
  createRoot(root).render(<InputEditor session={session} owner={owner} />)
  await call(
    'inject',
    'input',
    'keyboard.Space',
    '--player',
    'p1',
    '--raw',
    '--value',
    'true',
    '--sequence',
    '1',
    '--at-us',
    '2000',
  )
  unwrap(session.advance(2000))
  return {
    trace: () => call('trace', 'input'),
    commit() {
      for (const response of success(binding.drain())) {
        // The owner also keeps results from other worlds and replaced sessions.
        history.push({ ...response, scope: 'other' }, { ...response, generation: 2 }, response)
      }
      return system.snapshot().activations.filter((entry) => entry.active).length
    },
    record: () => call('record', 'input', '--kind', 'semantic'),
    cursor: () => binding.cursor(),
  }
}
