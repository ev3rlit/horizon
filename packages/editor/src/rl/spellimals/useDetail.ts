import { useEffect, useState } from 'react'
import type { DecisionRow } from '../records'
import type { TimelineRow, SelectionReport } from '../client'

export function useDetail(report: SelectionReport | undefined, selected?: TimelineRow) {
  const [fetched, set] = useState<{ key: string; row?: DecisionRow; error?: string }>()
  const key = selected?.key
  const detail = report?.detail
  useEffect(() => {
    if (!detail || !key) return
    const request = new AbortController()
    void detail(key, request.signal).then(
      (row) => {
        if (!request.signal.aborted && key === row.key) set({ key, row })
      },
      () => {
        if (!request.signal.aborted)
          set({ key, error: '결정을 불러올 수 없습니다. 기록 판본을 확인하세요.' })
      },
    )
    return () => request.abort()
  }, [key, detail, report?.issues])
  return detail
    ? fetched?.key === key
      ? fetched
      : undefined
    : { row: report?.rows.find((row) => row.key === key), error: undefined }
}
