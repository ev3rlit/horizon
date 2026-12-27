import {
  FolderOpen,
  FileInput,
  AlertTriangle,
  X,
  Trash2,
  RotateCw,
  Save,
  Copy,
  Check,
  PanelsTopLeft,
} from 'lucide-react'
import { localDraft } from '../model/pending'
import { useRef } from 'react'
import type { Projects } from '../host/projects'
import { Button, Modal } from './controls'
import { ExternalChange } from './ExternalChange'
function SingleWorld({ projects, close }: { projects: Projects; close?: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        hidden
        type="file"
        aria-label="단일 월드 파일"
        accept=".json,.yaml,.yml"
        ref={input}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.currentTarget.value = ''
          if (file) {
            close?.()
            void projects.single(file)
          }
        }}
      />
      <Button
        icon={FileInput}
        label="단일 월드 열기"
        text="단일 월드 열기"
        disabled={projects.opening}
        onClick={() => input.current?.click()}
      />
    </>
  )
}
export function ProjectActions({ projects, close }: { projects: Projects; close?: () => void }) {
  if (!projects.host) return null
  return (
    <>
      <Button
        icon={FolderOpen}
        className={close ? '' : 'open-project'}
        label="프로젝트 폴더 열기"
        disabled={projects.opening}
        text={close ? '프로젝트 폴더 열기' : (projects.folder?.manifest.name ?? '폴더 열기')}
        onClick={() => {
          close?.()
          void projects.choose()
        }}
      />
      {close && import.meta.env.DEV && (
        <Button
          icon={FolderOpen}
          label="에디터 예제 · 모션·리깅·형상 변형"
          text="예제 · 모션·리깅·형상 변형"
          disabled={projects.opening}
          onClick={() => {
            close()
            void projects.choose('motion-deformation')
          }}
        />
      )}
      {close && <SingleWorld projects={projects} close={close} />}
      {close && projects.file && (
        <>
          <Button
            icon={Save}
            label="원본 저장"
            text="원본 저장"
            onClick={() => {
              close()
              void projects.save()
            }}
          />
          <Button
            icon={Copy}
            label="사본 저장"
            text="사본 저장"
            onClick={() => {
              close()
              void projects.copy()
            }}
          />
          <Button
            icon={PanelsTopLeft}
            label="기본 배치로 복구"
            text="기본 배치로 복구"
            onClick={() => {
              close()
              void projects.reset()
            }}
          />
        </>
      )}
    </>
  )
}
export function ProjectFeedback({ projects }: { projects: Projects }) {
  const { error, prompt, recovery, profileFailure } = projects
  const blocked = prompt && localDraft(projects.editor)
  if (profileFailure)
    return (
      <Modal title="개인 설정 저장 실패" close={() => profileFailure.resolve(false)}>
        <div className="modal-content">
          <strong>{profileFailure.error.message ?? profileFailure.error.code}</strong>
          <p>계속 닫으면 이번 배치가 다음 실행에 반영되지 않습니다.</p>
          <div className="row project-choices">
            <Button icon={X} label="취소" text="취소" onClick={() => profileFailure.resolve(false)} />
            <Button
              icon={X}
              label="설정 저장 없이 닫기"
              text="설정 저장 없이 닫기"
              onClick={() => profileFailure.resolve(true)}
            />
          </div>
        </div>
      </Modal>
    )
  if (prompt)
    return (
      <Modal title="변경 내용 확인" close={() => projects.answer(false)}>
        <div className="modal-content">
          <strong>
            {prompt.target}
            {prompt.closing ? '' : ' 열기'}
          </strong>
          <p>
            {[
              projects.drafts ? '미확정 입력 ' + projects.drafts + '개' : '',
              projects.dirty ? '저장하지 않은 월드' : '',
              projects.layoutChanged
                ? prompt.closing && projects.file
                  ? '개인 배치 자동 저장'
                  : '내보내지 않은 배치'
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {blocked && <p>{blocked.message}</p>}
          <p>
            {projects.layoutChanged && !(prompt.closing && projects.file)
              ? '월드 저장에는 배치가 포함되지 않습니다. 배치를 보관하려면 취소 후 배치 저장을 선택하세요.'
              : '변경 사항을 버리면 되돌릴 수 없습니다.'}
          </p>
          <div className="row project-choices">
            <Button
              disabled={projects.saving}
              icon={X}
              label="취소"
              text="취소"
              onClick={() => projects.answer(false)}
            />
            <Button
              icon={Trash2}
              disabled={projects.saving}
              label="변경 버리기"
              text="변경 버리기"
              onClick={() => projects.answer(true)}
            />
            {!blocked && projects.file && !!(projects.drafts || projects.dirty) && (
              <Button
                className="primary"
                disabled={projects.saving}
                icon={Save}
                label="적용 후 저장"
                text={projects.saving ? '저장 중…' : '적용 후 저장'}
                onClick={() => void projects.answer('save')}
              />
            )}
          </div>
        </div>
      </Modal>
    )
  if (
    projects.external &&
    (!error || ['project.conflict', 'project.missing', 'project.changed'].includes(error.code))
  )
    return <ExternalChange projects={projects} change={projects.external} />
  if (!error && recovery)
    return (
      <div className="alert external" role="status" aria-label="작업 복원 안내">
        <AlertTriangle />
        <div>
          <strong>{recovery.message}</strong>
          <code>{recovery.code}</code>
        </div>
        <div className="row project-choices">
          {!projects.folder && (
            <Button
              icon={FolderOpen}
              label="프로젝트 다시 선택"
              text="프로젝트 다시 선택"
              onClick={() => void projects.choose()}
            />
          )}
          <Button
            icon={PanelsTopLeft}
            label="기본 배치로 복구"
            text="기본 배치로 복구"
            onClick={() => void projects.reset()}
          />
          <Button
            icon={X}
            label="안내 닫기"
            onClick={() => {
              projects.recovery = undefined
              projects.editor.notify()
            }}
          />
        </div>
      </div>
    )
  return error ? (
    <div className="alert" role="alert">
      <AlertTriangle />
      <div>
        <strong>
          {projects.retryPath && projects.retryPath + ' · '}
          {error.message ?? error.code}
        </strong>
        <code>
          {error.code}
          {error.path.length ? ' · ' + error.path.join('.') : ''}
        </code>
      </div>
      {error.code === 'manifest.missing' && <SingleWorld projects={projects} />}
      {projects.failedSave && projects.file && !projects.retryPath && (
        <>
          {!error.code.endsWith('.lossy') && (
            <Button
              icon={RotateCw}
              label="저장 재시도"
              text="저장 재시도"
              onClick={() => void projects.save()}
            />
          )}
          <Button icon={Copy} label="사본 저장" text="사본 저장" onClick={() => void projects.copy()} />
        </>
      )}
      {projects.copyName && <span role="status">{projects.copyName} 저장됨</span>}
      {projects.retryPath && (
        <Button
          icon={RotateCw}
          label="다시 시도"
          text="다시 시도"
          onClick={() => void projects.open(projects.retryPath!)}
        />
      )}
      <Button icon={X} label="오류 닫기" onClick={() => projects.report()} />
    </div>
  ) : projects.copyName ? (
    <div className="alert copy-success" role="status">
      <Check />
      <div>
        <strong>{projects.copyName} 사본 저장됨</strong>
        <small>원본 파일은 유지했습니다.</small>
      </div>
      <Button icon={X} label="닫기" onClick={() => projects.report()} />
    </div>
  ) : null
}
