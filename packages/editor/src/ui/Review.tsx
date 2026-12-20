import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Editor } from '../model/editor'
import type { Difference } from '../model/commands'
import { download } from '../../../../src/host/download'
export function saveJSON(data: unknown, file: string) {
  download(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }), file)
}
export type ReviewProps = { editor: Editor; close: () => void; refit: () => void }
export function Differences({ effects }: { effects: Difference[] }) {
  const [limit, more] = useState(75)
  return (
    <div className="diff-list" tabIndex={0}>
      {effects.slice(0, limit).map((effect, index) => (
        <div key={index}>
          <code>{(effect.area === 'workspace' ? '배치' : '게임') + ' · ' + effect.path.join('.')}</code>
          <div className="row">
            <del>{effect.before ?? '없음'}</del>
            <ArrowRight />
            <ins>{effect.after ?? '없음'}</ins>
          </div>
        </div>
      ))}
      {limit < effects.length && (
        <button className="show-more" onClick={() => more(limit + 75)}>
          변경 더 보기 ({effects.length - limit})
        </button>
      )}
      {!effects.length && <small>이미 동일한 상태입니다.</small>}
    </div>
  )
}
