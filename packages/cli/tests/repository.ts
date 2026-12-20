import { localEnvironment } from '../src/node.js'
import { root } from './process.js'

// The example declares "." as its logical project. The child CLI always
// runs in the repository root, even if npm launched these tests elsewhere.
export function repositoryEnvironment(input?: string) {
  const host = localEnvironment(root, input === undefined ? {} : { stdin: async () => input })
  return { ...host, project: '.' }
}
