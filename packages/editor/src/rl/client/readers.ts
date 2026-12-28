import type { Run, SelectionReport, TimelineRow } from './index'
import type { DecisionRow, Report } from '../records/types'

export type Request = <T>(path: string, body?: object, signal?: AbortSignal) => Promise<T>
type Part<T> = { items: T[]; next: number | null; total: number; version: number }
type Policy = { task: string; bundleId: string; specSha256: string }
type Header = Omit<Report, 'rows' | 'trainer'> & {
  trainingLength?: number
  policy?: Policy
  version: number
  generation: number
}

type Pending = { result: Promise<DecisionRow>; controller: AbortController; readers: number }

// One consumer may be hidden, unmounted or cancelled while another still needs the same row.
function readShared(pending: Pending, signal: AbortSignal, release: () => void) {
  return new Promise<DecisionRow>((resolve, reject) => {
    pending.readers++
    const done = () => {
      signal.removeEventListener('abort', abort)
      if (--pending.readers === 0) release()
    }
    const abort = () => {
      done()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    pending.result.then(
      (value) => {
        if (!signal.aborted) {
          done()
          resolve(value)
        }
      },
      (error) => {
        if (!signal.aborted) {
          done()
          reject(error)
        }
      },
    )
  })
}

// A generation is append-only. A replaced or damaged source retires the whole reader,
// including callbacks retained by previously published reports.
function reader(
  run: Run,
  request: Request,
  publish: (report: SelectionReport) => void,
  failed: () => void,
) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const path = '/runs/' + run.id
  const query = (version: number) =>
    '?attempt=' + encodeURIComponent(run.attemptId) + '&version=' + version
  const details = new Map<string, { row: DecisionRow; size: number }>()
  const pending = new Map<string, Pending>()
  let bytes = 0,
    version = 0,
    requested = 0,
    loading = false
  let cached: SelectionReport | undefined

  async function fetchDetail(key: string, at: number, reading: AbortSignal) {
    const result = await request<{ version: number; row: DecisionRow }>(
      path + '/detail' + query(at) + '&key=' + encodeURIComponent(key),
      undefined,
      reading,
    )
    reading.throwIfAborted()
    if (result.version !== at || result.row.key !== key) throw Error('만료된 조회')
    const size = new TextEncoder().encode(JSON.stringify(result.row)).byteLength
    details.set(key, { row: result.row, size })
    bytes += size
    while (bytes > 8 * 1024 * 1024 || details.size > 32) {
      const [old, item] = details.entries().next().value!
      bytes -= item.size
      details.delete(old)
    }
    return result.row
  }

  async function detail(key: string, caller: AbortSignal) {
    signal.throwIfAborted()
    caller.throwIfAborted()
    const hit = details.get(key)
    if (hit) {
      details.delete(key)
      details.set(key, hit)
      return hit.row
    }
    let current = pending.get(key)
    if (!current) {
      const controller = new AbortController()
      const result = fetchDetail(key, version, AbortSignal.any([controller.signal, signal]))
      current = { controller, result, readers: 0 }
      pending.set(key, current)
    }
    const item = current
    return readShared(item, caller, () => {
      pending.delete(key)
      item.controller.abort()
    })
  }

  function advice(policy: Policy, at: number) {
    return {
      bundleId: policy.bundleId,
      async ask(key: string, caller: AbortSignal) {
        const guard = AbortSignal.any([caller, signal, AbortSignal.timeout(2000)])
        guard.throwIfAborted()
        if (at !== requested || !details.has(key)) throw Error('현재 결정을 다시 확인하세요.')
        const requestId = crypto.randomUUID()
        const answer = await request<
          Policy & { requestId: string; key: string; version: number; action: number }
        >(
          '/advice',
          {
            requestId,
            runId: run.id,
            attemptId: run.attemptId,
            version: at,
            key,
            bundleId: policy.bundleId,
          },
          guard,
        )
        const input = details.get(key)?.row.before?.point
        if (
          guard.aborted ||
          requested !== at ||
          answer.key !== key ||
          answer.version !== at ||
          answer.requestId !== requestId ||
          answer.task !== policy.task ||
          answer.bundleId !== policy.bundleId ||
          answer.specSha256 !== policy.specSha256 ||
          !Number.isInteger(answer.action) ||
          input?.mask[answer.action] !== true
        )
          throw Error('현재 결정과 일치하지 않는 추천입니다.')
        return answer.action
      },
    }
  }

  async function pages<T>(section: string, previous: T[], at: number) {
    const all = previous.slice()
    do {
      const page = await request<Part<T>>(
        path + section + query(at) + '&summary=1&offset=' + all.length,
        undefined,
        signal,
      )
      signal.throwIfAborted()
      if (page.version !== at) throw Error('이전 요청')
      all.push(...page.items)
      if (page.next === null && page.total === all.length) return all
      if (page.next !== all.length || !page.items.length) throw Error('잘못된 페이지')
    } while (true)
  }

  async function training(at: number, length: number): Promise<Pick<Report, 'fields' | 'training'>> {
    if (!Number.isSafeInteger(length) || length < 1 || length > 128 * 1024 ** 2)
      throw Error('잘못된 기록 크기')
    let text = ''
    while (text.length < length) {
      const part = await request<{ version: number; offset: number; chunk: string }>(
        path + '/training' + query(at) + '&offset=' + text.length,
        undefined,
        signal,
      )
      signal.throwIfAborted()
      if (
        part.version !== at ||
        part.offset !== text.length ||
        !part.chunk ||
        text.length + part.chunk.length > length
      )
        throw Error('만료된 훈련 기록')
      text += part.chunk
    }
    return JSON.parse(text)
  }

  async function refresh(at: number) {
    requested = at
    if (loading || signal.aborted || !at || at === version) return
    loading = true
    try {
      const { policy, trainingLength, ...header } = await request<Header>(
        path + '/report' + query(at),
        undefined,
        signal,
      )
      signal.throwIfAborted()
      if (header.runId !== run.id || header.version !== at || header.generation !== run.generation)
        throw Error('만료된 원본')
      if (trainingLength !== undefined) {
        const data = await training(at, trainingLength)
        signal.throwIfAborted()
        version = at
        cached = { ...header, ...data, rows: [], trainer: [] }
        publish(cached)
        return
      }
      const [rows, trainer] = await Promise.all([
        pages<TimelineRow>('/rows', cached?.timeline ?? [], at),
        pages<Report['trainer'][number]>('/events', cached?.trainer ?? [], at),
      ])
      signal.throwIfAborted()
      version = at
      cached = {
        ...header,
        rows: [],
        timeline: rows,
        detail,
        trainer,
        advice: policy && advice(policy, at),
      }
      publish(cached)
    } catch {
      if (!signal.aborted && requested === at) failed()
    } finally {
      loading = false
      if (!signal.aborted && requested !== at) void refresh(requested)
    }
  }

  return {
    generation: run.generation,
    refresh,
    latest: () => cached,
    close() {
      lifetime.abort()
      pending.clear()
      details.clear()
      cached = undefined
    },
  }
}

type Listener = { show: (report: SelectionReport) => void; invalidate?: () => void }
type Source = {
  run: Run
  listeners: Set<Listener>
  current?: ReturnType<typeof reader>
}

export function readers(request: Request, failed: () => void) {
  const sources = new Map<string, Source>()
  function reset(source: Source) {
    source.current?.close()
    source.current = undefined
    for (const listener of source.listeners) listener.invalidate?.()
  }
  function refresh(source: Source) {
    const { run, listeners } = source
    if (!run.version || !listeners.size) return
    source.current ??= reader(
      run,
      request,
      (report) => {
        for (const listener of listeners) listener.show(report)
      },
      failed,
    )
    void source.current.refresh(run.version)
  }
  function select(run: Run, show: Listener['show'], invalidate?: () => void) {
    const key = JSON.stringify([run.id, run.attemptId])
    const source: Source = sources.get(key) ?? { run, listeners: new Set() }
    sources.set(key, source)
    const listener = { show, invalidate }
    source.listeners.add(listener)
    const latest = source.current?.latest()
    if (latest) show(latest)
    else refresh(source)
    return () => {
      if (source.listeners.delete(listener) && !source.listeners.size) {
        if (sources.get(key) === source) sources.delete(key)
        source.current?.close()
      }
    }
  }
  function update(runs: Run[]) {
    for (const [key, source] of sources) {
      const next = runs.find((r) => r.id === source.run.id && r.attemptId === source.run.attemptId)
      if (!next) {
        sources.delete(key)
        reset(source)
        source.listeners.clear()
        continue
      }
      source.run = next
      if (source.current && (source.current.generation !== next.generation || !next.version))
        reset(source)
      refresh(source)
    }
  }
  return {
    select,
    update,
    close() {
      for (const source of sources.values()) {
        source.listeners.clear()
        source.current?.close()
      }
      sources.clear()
    },
  }
}
