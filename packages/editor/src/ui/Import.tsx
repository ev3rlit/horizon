import { useMemo, useRef, useState } from 'react'
import { Archive, ArrowRight, PackagePlus } from 'lucide-react'
import { asIssue, type EngineIssue } from '../../../../src/engine/result'
import { decode } from '../host/source'
import { inspectImport, importPlan, type ImportOptions } from '../model/imports'
import { savePackage } from '../model/package'
import type { Editor } from '../model/editor'
import { Button, Modal } from './controls'
import { Failure } from './Failure'

export type Candidate = { name: string; data: unknown }
export function PackageImport({
  editor,
  close,
  refit,
  candidate,
}: {
  editor: Editor
  close: () => void
  refit: () => void
  candidate?: Candidate
}) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<Candidate | undefined>(candidate)
  const [fault, fail] = useState<EngineIssue>()
  const [options, configure] = useState<ImportOptions>(
    candidate
      ? { mode: 'replace', prefix: '', pins: {} }
      : { mode: 'merge', prefix: 'imported', pins: {} },
  )
  const update = (partial: Partial<ImportOptions>) => {
    fail(undefined)
    configure({ ...options, ...partial })
  }
  const { workspace, game } = editor
  const info = useMemo(() => file && inspectImport(editor, file.data), [editor, file, workspace, game])
  const plan = useMemo(
    () => (file && info?.ok ? importPlan(editor, file.data, options) : undefined),
    [editor, info, file, options],
  )
  const issue = fault ?? (info && !info.ok ? info.error : plan && !plan.ok ? plan.error : undefined)
  const choose = async (file: File) => {
    setFile(undefined)
    fail(undefined)
    try {
      const { source, data } = await decode(file)
      setFile({ data, name: source.name })
      configure({ mode: 'merge', prefix: 'imported', pins: {} })
    } catch (error) {
      fail(asIssue(error, 'validation', 'package.invalid'))
    }
  }
  const apply = () => {
    if (!plan?.ok) return
    const result = editor.openLayout(savePackage(plan.value))
    if (!result.ok) {
      fail(result.error)
      return
    }
    refit()
    close()
  }
  return (
    <Modal title={candidate ? '월드 참조 확인' : '패키지 가져오기'} close={close}>
      <div className="modal-content package-import">
        <div className="row">
          <input
            aria-label="패키지 파일"
            ref={input}
            type="file"
            hidden
            accept=".json,.yaml,.yml"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void choose(file)
              e.currentTarget.value = ''
            }}
          />
          <Button
            label="패키지 선택"
            text="파일 선택"
            icon={Archive}
            onClick={() => input.current?.click()}
          />
          <small>{file?.name ?? '작업 공간 또는 에디터 패키지'}</small>
        </div>
        {info?.ok && (
          <>
            {candidate && (
              <p>
                배치를 저장할 때의 파일명과 다릅니다. 이 배치를 현재 월드에 연결하려면 두 파일과 고정
                대상을 확인하세요.
              </p>
            )}
            <div className="document-pair">
              <code>{info.value.document}</code>
              <ArrowRight />
              <code>{workspace.documents.world}</code>
            </div>
            <label>
              가져올 도구 {info.value.count}개
              <select
                aria-label="가져오기 방식"
                value={options.mode}
                onChange={(e) => {
                  const mode = e.target.value === 'merge' ? 'merge' : 'replace'
                  update({ mode, prefix: mode === 'merge' ? 'imported' : '' })
                }}
              >
                <option value="merge">배치에 추가</option>
                <option value="replace">배치 교체</option>
              </select>
            </label>
            {options.mode === 'merge' && !!info.value.collisions.length && (
              <small className="unsaved">겹치는 도구 · {info.value.collisions.join(', ')}</small>
            )}
            <label>
              도구 접두어
              <input
                className="line-edit"
                placeholder="영문 소문자"
                value={options.prefix}
                onChange={(e) => update({ prefix: e.target.value })}
              />
            </label>
            {info.value.missing.map((pin) => (
              <label key={pin}>
                {pin} 고정 대상
                <select
                  aria-label={pin + ' 고정 대상'}
                  value={options.pins[pin] ?? ''}
                  onChange={(e) => update({ pins: { ...options.pins, [pin]: e.target.value } })}
                >
                  <option value="">대상 선택</option>
                  {game.world.architecture.features.map((t) => (
                    <option key={t.id}>{t.id}</option>
                  ))}
                </select>
              </label>
            ))}
          </>
        )}
        {issue && <Failure error={issue} />}
        <div className="actions">
          <small>게임 선언은 유지됩니다.</small>
          <Button
            className="primary"
            icon={PackagePlus}
            text="패키지 적용"
            label="패키지 적용"
            disabled={!plan?.ok || editor.busy}
            onClick={apply}
          />
        </div>
      </div>
    </Modal>
  )
}
