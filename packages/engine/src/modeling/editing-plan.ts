import { compileExecution, type ExecutionPlan } from '../execution/index.js'
import { checked } from './source.js'

function schedule() {
  return checked(
    compileExecution(
      {
        version: 1,
        sources: { edit: { clock: 'author', contract: 'model.edit' } },
        maps: {},
        root: {
          kind: 'group',
          id: 'model',
          pause: 'inherit',
          inputs: { edit: { port: 'edit' } },
          outputs: {},
          children: [
            {
              kind: 'unit',
              id: 'evaluate',
              work: 'apply',
              clock: 'author',
              when: { kind: 'change', from: { port: 'edit' } },
              reads: {},
            },
          ],
        },
      },
      {
        contracts: { 'model.edit': 'value' },
        work: { apply: { executor: 'cpu', inputs: {}, outputs: {}, writes: ['source'], effects: [] } },
      },
    ),
  )
}
let plan: ExecutionPlan | undefined
export function modelEditingPlan() {
  return (plan ??= schedule())
}
