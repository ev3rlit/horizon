import { FolderOpen, FileInput, AlertTriangle, X, Trash2, RotateCw } from 'lucide-react'
import { useRef } from 'react'
import type { Projects } from '../host/projects'
import { Button, Modal } from './controls'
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
      {close && <SingleWorld projects={projects} close={close} />}
    </>
  )
}
export function ProjectFeedback({ projects }: { projects: Projects }) {
  const { error, prompt } = projects
  if (prompt)
    return (
      <Modal title="변경 내용 확인" close={() => projects.answer(false)}>
        <div className="modal-content">
          <strong>{prompt.target} 열기</strong>
          <p>
            {[
              projects.drafts ? '미확정 입력 ' + projects.drafts + '개' : '',
              projects.dirty ? '저장하지 않은 월드' : '',
              projects.layoutChanged ? '내보내지 않은 배치' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>변경 사항을 버리면 되돌릴 수 없습니다.</p>
          <div className="row">
            <Button icon={X} label="취소" text="취소" onClick={() => projects.answer(false)} />
            <Button
              icon={Trash2}
              label="변경 버리기"
              text="변경 버리기"
              onClick={() => projects.answer(true)}
            />
          </div>
        </div>
      </Modal>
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
          {error.code} · {error.path.join('.')}
        </code>
      </div>
      {error.code === 'manifest.missing' && <SingleWorld projects={projects} />}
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
  ) : null
}
