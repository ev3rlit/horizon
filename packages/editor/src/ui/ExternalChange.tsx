import { useState } from 'react'
import { AlertTriangle, Copy, GitCompare, RotateCw, X } from 'lucide-react'
import type { Projects } from '../host/projects'
import type { Conflict, External } from '../model/reconcile'
import { worldDifferences } from '../model/reconcile'
import { Button, Modal } from './controls'
import { Differences } from './Review'

export function ExternalChange({ projects, change }: { projects: Projects; change: External }) {
  const [review, setReview] = useState<Conflict>()
  const [collapsed, collapse] = useState(false)
  const disk = change.kind === 'conflict' ? change : undefined
  const id = projects.file!.path
  const stale =
    review &&
    (!disk || disk.disk.hash !== review.disk.hash || disk.disk.identity !== review.disk.identity)
  const error = change.kind === 'conflict' ? undefined : change.error
  const read = () => (disk ? setReview(disk) : void projects.refresh())
  const close = () => setReview(undefined)
  const apply = async () => {
    if (review && !stale && (await projects.reload(review))) close()
  }
  if (review)
    return (
      <Modal title="외부 변경 비교" close={close}>
        <div className="modal-content external-review">
          <code>{id}</code>
          <div className="caption-row">
            <strong>디스크 → 편집기</strong>
            <small>월드 v{projects.editor.game.revision}</small>
          </div>
          <Differences effects={worldDifferences(review.world, projects.editor.game.world)} />
          {projects.drafts > 0 && (
            <small>미확정 입력 {projects.drafts}개는 비교에서 제외했습니다.</small>
          )}
          {stale ? (
            <p role="alert">검토 중 원본이 다시 바뀌었습니다. 최신 내용을 확인하세요.</p>
          ) : (
            <p>디스크 내용으로 교체하면 편집 중인 월드와 초안, 실행 취소 이력이 사라집니다.</p>
          )}
          <div className="row project-choices">
            <Button icon={X} label="취소" text="취소" onClick={close} />
            <Button
              icon={Copy}
              label="사본 저장"
              text="사본 저장"
              onClick={() => void projects.copy()}
            />
            {stale ? (
              <Button
                icon={GitCompare}
                label="다시 비교"
                text="다시 비교"
                disabled={!disk}
                onClick={read}
              />
            ) : (
              <Button
                icon={RotateCw}
                className="danger"
                label="디스크 내용으로 교체"
                text="디스크 내용으로 교체"
                disabled={projects.opening || projects.saving}
                onClick={() => void apply()}
              />
            )}
          </div>
          {projects.copyName && <small role="status">{projects.copyName} 사본 저장됨</small>}
        </div>
      </Modal>
    )
  if (collapsed)
    return (
      <button className="alert external collapsed" onClick={() => collapse(false)}>
        <AlertTriangle />
        외부 변경 확인
      </button>
    )
  return (
    <div className="alert external" role="alert">
      <AlertTriangle />
      <div>
        <strong>
          {change.kind === 'missing'
            ? '원본 파일이 없습니다'
            : change.kind === 'invalid'
              ? '변경된 원본을 읽을 수 없습니다'
              : '외부 변경과 편집 내용이 충돌합니다'}
        </strong>
        <code>
          {error?.code ?? 'project.conflict'} · {id}
        </code>
        {error?.message && <small>{error.message.slice(0, 220)}</small>}
        {projects.copyName && <small role="status">{projects.copyName} 사본 저장됨</small>}
      </div>
      <div className="row project-choices">
        {disk && <Button icon={GitCompare} label="비교" text="비교" onClick={read} />}
        <Button icon={RotateCw} label="다시 읽기" text="다시 읽기" onClick={read} />
        <Button icon={Copy} label="사본 저장" text="사본 저장" onClick={() => void projects.copy()} />
        <Button icon={X} label="외부 변경 알림 접기" onClick={() => collapse(true)} />
      </div>
    </div>
  )
}
