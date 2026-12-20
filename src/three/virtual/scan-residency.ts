import * as T from 'three/webgpu'

export type ScanTier = 'original' | 'multiscale' | 'far' | 'off'
export type ScanSet = 'original' | 'base' | 'detail'
const needed: Record<ScanTier, ScanSet[]> = {
  original: ['original'],
  multiscale: ['base', 'detail'],
  far: ['base'],
  off: [],
}

// The detail band has zero weight past 24 m. Start loading it slightly
// earlier on approach, but never discard it while it can affect shading.
export function scanTier(distance: number, previous: ScanTier): ScanTier {
  if (distance <= (previous === 'original' ? 2.5 : 1.5)) return 'original'
  if (distance >= (previous === 'far' ? 26 : 28)) return 'far'
  return 'multiscale'
}

// The centre of a cliff can be far behind the face the camera is touching.
// Use the pinned triangles, independent of the current GPU geometry cut.
// Group consecutive triangles into boxes to skip distant patches.
export function scanDistance(shape: T.BufferGeometry, matrix: T.Matrix4) {
  const points = shape.getAttribute('position')
  const vertices = Array.from({ length: points.count }, (_, i) =>
    new T.Vector3().fromBufferAttribute(points, i).applyMatrix4(matrix),
  )
  const indices = shape.index!.array
  const groups: { box: T.Box3; start: number; end: number }[] = []
  for (let start = 0; start < indices.length; start += 96) {
    const end = Math.min(start + 96, indices.length)
    const box = new T.Box3()
    for (let i = start; i < end; i++) box.expandByPoint(vertices[indices[i]])
    groups.push({ box, start, end })
  }
  const last = new T.Vector3(NaN, NaN, NaN),
    hit = new T.Vector3(),
    triangle = new T.Triangle()
  let distance = Infinity
  return (eye: T.Vector3) => {
    if (last.equals(eye)) return distance
    last.copy(eye)
    distance = Infinity
    for (const { box, start, end } of groups) {
      if (box.distanceToPoint(eye) >= distance) continue
      for (let i = start; i < end; i += 3) {
        triangle.set(vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]])
        triangle.closestPointToPoint(eye, hit)
        distance = Math.min(distance, hit.distanceTo(eye))
      }
    }
    return distance
  }
}

// Predict in absolute survey space, using elapsed seconds rather than frame count.
// Ignore seeks, long gaps, and the first sample after a change of direction.
const fadeMs = 180
export function scanMotion() {
  const last = new T.Vector3(),
    velocity = new T.Vector3(),
    step = new T.Vector3()
  const ahead = new T.Vector3(),
    soon = new T.Vector3()
  let time = NaN
  return (eye: T.Vector3, now: number) => {
    const dt = (now - time) / 1000
    time = now
    const length = step.subVectors(eye, last).length()
    last.copy(eye)
    if (!(dt > 0 && dt <= 0.25 && length > 0.00001 && length <= 2 && length / dt <= 30)) {
      velocity.setScalar(0)
      return
    }
    step.divideScalar(dt)
    if (step.dot(velocity) <= 0) {
      velocity.copy(step)
      return
    }
    velocity.lerp(step, 1 - Math.exp(-dt / 0.06))
    ahead.copy(velocity).multiplyScalar(0.6).clampLength(0, 4).add(eye)
    soon
      .copy(velocity)
      .multiplyScalar(fadeMs / 1000)
      .clampLength(0, 4)
      .add(eye)
    return { ahead, soon }
  }
}

type Forecast = { ahead: ScanTier; soon: ScanTier }
type Resource<T> = { value: T; ready: Promise<unknown>; dispose(): void }
type Entry<T> = Resource<T> & { controller: AbortController; done: Promise<void>; loaded: boolean }

// Speculation never changes the distance policy. Keep at most one extra tier,
// and publish a pair of complete materials only while the fade needs them.
export function scanResidency<T>(
  load: (key: ScanSet, signal: AbortSignal) => Resource<T>,
  bind: (tier: ScanTier, get: (key: ScanSet) => T, blend?: { to: ScanTier; weight: number }) => void,
  invalidate: () => void,
  smooth = false,
) {
  const entries = new Map<ScanSet, Entry<T>>()
  let current: ScanTier = 'off',
    target: ScanTier = 'off',
    hint: ScanTier = 'off'
  let fade: { to: ScanTier; progress: number; time: number } | undefined
  let closed = false,
    failed = false,
    swaps = 0,
    cancelled = 0
  let missed: ScanTier = 'off'
  const get = (key: ScanSet) => entries.get(key)!.value
  const ready = (tier: ScanTier) => needed[tier].every((key) => entries.get(key)?.loaded)
  function trim(keep: ScanSet[]) {
    for (const [key, entry] of entries) {
      if (keep.includes(key)) continue
      entries.delete(key)
      if (!entry.loaded) cancelled++
      entry.controller.abort()
      entry.dispose()
    }
  }
  function request(key: ScanSet) {
    const controller = new AbortController()
    const resource = load(key, controller.signal)
    const entry: Entry<T> = {
      ...resource,
      controller,
      loaded: false,
      done: resource.ready.then(
        () => {
          if (controller.signal.aborted) return
          entry.loaded = true
          invalidate()
        },
        (error) => {
          if (controller.signal.aborted) return
          // A failed speculative load gets one normal retry on actual demand.
          if (needed[target].includes(key)) failed = true
          else missed = hint
          hint = 'off'
          trim(needed[current])
          console.warn('재질 로드 실패', key, error)
          invalidate()
        },
      ),
    }
    entries.set(key, entry)
  }
  function publish(tier: ScanTier) {
    fade = undefined
    hint = 'off'
    bind(tier, get)
    if (tier !== current) swaps++
    current = tier
    trim(needed[current])
  }
  function redraw() {
    // Viewport clears its dirty flag after draw. Continue even when paused.
    queueMicrotask(() => {
      if (!closed) invalidate()
    })
  }
  return {
    update(next: ScanTier, forecast?: Forecast, now = performance.now(), still = false) {
      if (closed) return
      if (next !== target) {
        target = next
        failed = false
        missed = 'off'
      }
      if (target === 'off') {
        if (current !== 'off' || entries.size) publish('off')
        return
      }
      if (failed) return
      if (still && fade) {
        if (target === fade.to) return publish(target)
        publish(current)
      }
      if (fade) {
        const forward = target === fade.to || (target === current && forecast?.soon === fade.to)
        const step = Math.max(0, now - fade.time) / fadeMs
        fade.time = now
        fade.progress = T.MathUtils.clamp(fade.progress + (forward ? step : -step), 0, 1)
        if (fade.progress === 1 && target === fade.to) return publish(fade.to)
        if (!forward && fade.progress === 0) publish(current)
        else {
          bind(current, get, { to: fade.to, weight: T.MathUtils.smoothstep(fade.progress, 0, 1) })
          redraw()
          return
        }
      }
      const guess = !still && current === target ? forecast?.ahead : undefined
      if (guess !== missed) missed = 'off'
      // Moving from mid to far only drops detail. There is nothing to read.
      hint =
        guess && guess !== missed && needed[guess].some((key) => !needed[current].includes(key))
          ? guess
          : 'off'
      if (current === target && hint === 'off') {
        trim(needed[current])
        return
      }
      const desired = current === target ? hint : target
      trim([...needed[current], ...needed[desired]])
      for (const key of needed[desired]) if (!entries.has(key)) request(key)
      if (!ready(desired)) return
      const cross =
        smooth && !still && current !== 'off' && (current === 'original') !== (desired === 'original')
      if (cross && (target === desired || forecast?.soon === desired)) {
        fade = { to: desired, progress: 0, time: now }
        hint = 'off'
        bind(current, get, { to: desired, weight: 0 })
        redraw()
      } else if (target === desired) publish(desired)
    },
    get failed() { return failed },
    get hasOriginal() { return entries.has('original') },
    get target() {
      return target
    },
    get stats() {
      return {
        tier: current,
        target,
        pending: !failed && (current !== target || !!fade),
        failed,
        swaps,
        cancelled,
        prefetch: hint === 'off' ? undefined : hint,
        blending: fade?.to,
        weight: fade && T.MathUtils.smoothstep(fade.progress, 0, 1),
        ready: ready(target),
      }
    },
    idle: () => Promise.all([...entries.values()].map((entry) => entry.done)),
    dispose() {
      closed = true
      trim([])
    },
  }
}
