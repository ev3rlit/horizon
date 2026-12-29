import { mergeSphereRows, type SphereBakeRequest, type SphereBakeResult, type SphereMaps } from './bake'

export type SpawnWorker = () => Worker
export const spawnWorker: SpawnWorker = () =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

export const resolutions = [2048, 1024, 512, 256, 128] as const

/** One worker owns the offscreen device. Only CPU fallback splits a grid across workers. */
export function baker(create: SpawnWorker, forceGL = false) {
  const concurrency = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1))
  let workers: Worker[] = [],
    epoch = 0,
    busy = false
  function release() {
    for (const w of workers) w.terminate()
    workers = []
    busy = false
  }
  function cancel() {
    epoch++
    if (busy) release()
  }
  function run(
    input: Omit<SphereBakeRequest, 'size' | 'rows' | 'device'>,
    target: number,
    receive: (maps: SphereMaps) => void,
    fail: (reason: string) => void,
    previous: 'empty' | 'edit' | 'resolution' = 'empty',
  ) {
    cancel()
    if (!resolutions.some((size) => size === target)) {
      fail('지원하지 않는 미리보기 해상도입니다.')
      return
    }
    const owner = epoch
    const devices: SphereBakeRequest['device'][] =
      forceGL || !navigator.gpu ? ['webgl2'] : ['webgpu', 'webgl2']
    if (input.inputs) devices.length = 0
    function stage(size: number, device?: SphereBakeRequest['device']) {
      if (owner !== epoch) return
      const count = input.detail || device || size <= 48 ? 1 : concurrency
      const parts: SphereMaps[] = []
      busy = true
      const error = (reason: string) => {
        if (owner !== epoch) return
        if (device) {
          console.warn('시편 계산 장치 전환', device, reason)
          release()
          devices.shift()
          if (devices.length) stage(size, devices[0])
          else stage(input.detail ? target : Math.min(128, target))
          return
        }
        cancel()
        fail(reason)
      }
      try {
        for (let i = 0; i < count; i++) {
          const worker = workers[i] ?? (workers[i] = create())
          worker.onerror = (e) => {
            if (workers[i] === worker) error(e.message || '재질 계산을 시작할 수 없습니다.')
          }
          worker.onmessage = ({ data }: MessageEvent<SphereBakeResult>) => {
            if (owner !== epoch || workers[i] !== worker) return
            if (!data.ok) return error(data.error)
            parts.push(data.maps)
            if (parts.length === count) {
              try {
                const maps = count === 1 ? parts[0] : mergeSphereRows(parts)
                busy = false
                receive(maps)
                if (size === target) return
                if (devices.length)
                  stage(
                    previous === 'edit' ? target : size < 512 ? Math.min(512, target) : target,
                    devices[0],
                  )
                else stage(size === 48 ? Math.min(128, target) : Math.min(size * 2, target))
              } catch (e) {
                error(String(e))
              }
            }
          }
          const y = Math.floor((i * size) / count)
          const rows = count === 1 ? undefined : { y, height: Math.floor(((i + 1) * size) / count) - y }
          worker.postMessage({ ...input, size, rows, device } satisfies SphereBakeRequest)
        }
      } catch (e) {
        error(String(e))
      }
    }
    if (previous === 'resolution') stage(target, devices[0])
    // The initial draft and all incremental edits share the same physical grid.
    // Skip the intermediate GPU pass for an edit of an already visible selection.
    else stage(48)
  }
  return {
    run,
    cancel,
    close() {
      epoch++
      release()
    },
  }
}

/** Two full-resolution map sets fit this budget. Also cap the number of small edited snapshots. */
export function previewCache(limit = 128 * 1024 * 1024) {
  const items = new Map<string, SphereMaps>()
  const bytes = (m: SphereMaps) =>
    m.color.byteLength + m.normal.byteLength + m.orm.byteLength + m.height.byteLength
  let total = 0
  function drop(key: string) {
    const old = items.get(key)
    if (old) total -= bytes(old)
    items.delete(key)
  }
  return {
    get(key: string) {
      const found = items.get(key)
      if (found) {
        items.delete(key)
        items.set(key, found)
      }
      return found
    },
    set(key: string, maps: SphereMaps) {
      drop(key)
      const cost = bytes(maps)
      if (cost > limit) return
      while (items.size >= 8 || total + cost > limit) drop(items.keys().next().value!)
      items.set(key, maps)
      total += cost
    },
  }
}
