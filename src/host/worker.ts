import { sectionBudget } from '../../packages/engine/src/architecture'
import { generateParts } from '../../packages/engine/src/compile'
import { changedParts, geometryKeys, type GenerationJob, type Geometry } from '../../packages/engine/src/compile'
import type { Compiler } from '../../packages/engine/src/runtime'
export const generate: Compiler = async (world, signal, previous) => {
  signal.throwIfAborted()
  const changes = changedParts(geometryKeys(world), previous?.keys)
  if (previous && !Object.values(changes).some(Boolean)) return previous.data
  const job: GenerationJob = { world, changes }
  // At 3,351 sections the measured median is 2.3 ms directly vs 86 ms
  // including worker startup and clone. Never run terrain jobs on the UI.
  if (
    previous &&
    changes.sections &&
    !changes.terrain &&
    !changes.rocks &&
    !changes.plants &&
    !changes.noise &&
    sectionBudget(world.architecture.features) <= 4096
  ) {
    return { ...previous.data, ...generateParts(job) }
  }
  if (
    !changes.terrain &&
    ((changes.rocks && (world.rocks?.length||world.terrain.profile==='coast')) || (changes.plants && world.meadows?.length))
  ) {
    const ground = previous?.data.terrain
    job.positions = ground?.positions
    if (changes.plants && world.meadows?.some((m) => m.windwardThinning))
      job.windShadow = ground?.windShadow
    if (changes.rocks && world.rocks?.some((f) => f.talusBias)) {
      job.shelter = ground?.shelter
      job.runoff = ground?.runoff
    }
    if (ground?.branches) {
      job.branches = ground.branches
      job.indices = ground.indices
    }
  }
  const parts = await new Promise<Partial<Geometry>>((resolve, reject) => {
    const worker = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' })
    function stop() {
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function abort() {
      stop()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort)
    worker.onmessage = (e) => {
      stop()
      if (typeof e.data?.error === 'string') reject(new Error(e.data.error))
      else resolve(e.data)
    }
    worker.onerror = (e) => {
      e.preventDefault()
      stop()
      reject(new Error(e.message))
    }
    worker.onmessageerror = () => {
      stop()
      reject(new Error('월드 생성 결과를 읽을 수 없습니다.'))
    }
    try {
      worker.postMessage(job)
    } catch (e) {
      stop()
      reject(e)
    }
  })
  return { ...previous?.data, ...parts } as Geometry
}
