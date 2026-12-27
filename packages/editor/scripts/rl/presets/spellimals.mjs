import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const labels = ['completed', 'interrupted', 'failed']

// The example supplies both its trainer launch and its optional policy service.
export const spellimals = {
  id: 'spellimals-smoke',
  title: 'Spellimals · CPU · 시드 71',
  worldView: { kind: 'spellimals-v1', slots: ['A', 'B', 'C', 'D'] },
  recover(folder) {
    return labels.find((phase) => existsSync(join(folder, phase + '.json')))
  },
  async prepare(folder) {
    const { manifest } = await import('../../../../../examples/spellimals/learning/spec.ts')
    const { task, space_sha256: spaceSha, spec_sha256: specSha } = manifest()
    return {
      task,
      spaceSha,
      specSha,
      args: ['--import', 'tsx', 'examples/spellimals/learning/run.mjs', 'learn', folder],
      verify(phase) {
        const end = join(folder, 'editor/end.json')
        return (
          existsSync(join(folder, phase + '.json')) &&
          existsSync(end) &&
          JSON.parse(readFileSync(end, 'utf8')).phase === phase
        )
      },
    }
  },
  async advisor(options) {
    const { connectPolicy } = await import('../../../../../examples/spellimals/learning/proxy.mjs')
    const { registerAdvisor } = await import('../advice.mjs')
    return registerAdvisor(options, connectPolicy)
  },
}
