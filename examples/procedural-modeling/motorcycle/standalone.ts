import { EngineFault, type Result } from 'everlight-engine/result'
import { bindModelParts, modelParts, type ProjectDocument } from 'everlight-engine/modeling'
import { compileProgressive, progressive, sections } from 'everlight-engine/progressive'
import { ember, motorcycle } from './design.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

/** Same parts as Live Canvas, with a private document and no transport or renderer. */
export function standalone(partition = sections) {
  let current: ProjectDocument | undefined
  const plan = read(compileProgressive(progressive(ember, partition), modelParts))
  const owner = bindModelParts({
    scope: { id: motorcycle.root.id, generation: 1 },
    assembly: motorcycle,
    get: () => current,
    install: (doc) => {
      current = doc
    },
  })
  const run = read(plan.open(owner))
  return {
    run,
    document() {
      if (!current) throw Error('No groups committed')
      return current
    },
    dispose() {
      run.dispose()
      current?.dispose()
    },
  }
}
