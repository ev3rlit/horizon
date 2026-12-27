import type { Projects } from '../host/projects'
import { ProjectActions } from './ProjectActions'
import { useMemo, useRef, useState } from 'react'
import {
  PackagePlus,
  ExternalLink,
  Archive,
  ArrowRight,
  Check,
  ClipboardList,
  Download,
  FileJson2,
  FolderOpen,
  PencilLine,
  Redo2,
  Undo2,
  X,
} from 'lucide-react'
import { saveJSON, Differences, type ReviewProps } from './Review'
import { Share } from './Share'
import type { Room } from '../host/room'
import { restorePreferences, type Preferences } from '../model/preferences'
import { Share2, Settings2 } from 'lucide-react'
import { readFile } from '../host/files'
import { declarationSource } from '../../../engine/src/authoring'
import { asIssue, type EngineIssue } from '../../../engine/src/result'
import { baseOf, readCommands, replay, type Review } from '../model/commands'
import sample from '../../examples/boreal.commands.json' with { type: 'json' }
import comparison from '../../examples/two-canvases.commands.json' with { type: 'json' }
import { PackageImport } from './Import'
import { Failure } from './Failure'
import { Button, Modal } from './controls'

function CommandReview({ editor, close, refit }: ReviewProps) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [grant, setGrant] = useState({ workspace: true, game: false })
  const [ignored, ignore] = useState<string[]>([])
  const [ticket, review] = useState<Review>()
  const [fault, fail] = useState<EngineIssue>()
  const { document, layout, game } = baseOf(editor)
  const data = useMemo(() => {
    if (!text) return
    const parsed = declarationSource(text, 'json').read()
    return parsed.ok ? readCommands(parsed.value) : parsed
  }, [text])
  const commands = data?.ok ? data.value : undefined
  const checked = commands?.steps.map((s) => s.id).filter((id) => !ignored.includes(id)) ?? []
  const reset = () => {
    if (ticket) editor.cancelReview(ticket)
    review(undefined)
    fail(undefined)
  }
  const cancel = () => {
    reset()
    close()
  }
  const load = (text: string) => {
    reset()
    setText(text)
    ignore([])
    setGrant({ workspace: true, game: false })
  }
  const read = async (file: File) => {
    try {
      load((await readFile(file)).text)
    } catch (error) {
      reset()
      fail(asIssue(error, 'validation', 'commands.file'))
    }
  }
  const preview = () => {
    reset()
    const plan = editor.review(commands, grant, checked)
    if (plan.ok) review(plan.value)
    else fail(plan.error)
  }
  const apply = async () => {
    if (!ticket) return
    const result = await editor.applyReview(ticket)
    review(undefined)
    if (result.ok) {
      if (ticket.effects.some((e) => e.area === 'workspace')) refit()
      close()
    } else fail(result.error)
  }
  const error = fault ?? (data && !data.ok ? data.error : undefined)
  return (
    <Modal title="명령 검토" close={cancel}>
      <div className="review-panel">
        <div className="caption-row">
          <code>{document}</code>
          <small>
            배치 v{layout} · 게임 v{game}
          </small>
        </div>
        {!ticket ? (
          <div className="review-grid">
            <div>
              <div className="row">
                <input
                  type="file"
                  aria-label="명령 파일"
                  hidden
                  ref={input}
                  accept=".json"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void read(file)
                    e.currentTarget.value = ''
                  }}
                />
                <Button
                  icon={FolderOpen}
                  label="명령 열기"
                  text="파일 열기"
                  onClick={() => input.current?.click()}
                />
                <Button
                  icon={FileJson2}
                  label="Boreal 예제"
                  text="Boreal 예제"
                  onClick={() => load(JSON.stringify(sample, null, 2))}
                />
                <Button
                  icon={FileJson2}
                  label="두 캔버스 예제"
                  text="두 캔버스"
                  onClick={() => load(JSON.stringify(comparison, null, 2))}
                />
              </div>
              <textarea
                aria-label="명령 JSON"
                spellCheck={false}
                value={text}
                placeholder="everlight.commands JSON을 붙여 넣으세요."
                onChange={(e) => load(e.target.value)}
              />
            </div>
            <div className="choice-list">
              <strong>이번 승인에 허용할 범위</strong>
              {(['workspace', 'game'] as const).map((key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={grant[key]}
                    onChange={(e) => {
                      reset()
                      setGrant({ ...grant, [key]: e.target.checked })
                    }}
                  />
                  {key === 'game' ? '게임' : '배치'} 쓰기 허용
                </label>
              ))}
              <div className="caption-row">
                <strong>작업 선택</strong>
                <small>
                  {checked.length} / {commands?.steps.length ?? 0}
                </small>
              </div>
              {commands?.steps.map((step) => (
                <label key={step.id}>
                  <input
                    type="checkbox"
                    aria-label={step.id + ' 선택'}
                    checked={!ignored.includes(step.id)}
                    onChange={(e) => {
                      reset()
                      ignore(
                        e.target.checked
                          ? ignored.filter((id) => id !== step.id)
                          : [...ignored, step.id],
                      )
                    }}
                  />
                  <span>
                    {step.id}
                    <small>
                      {step.kind}
                      {step.requires ? ' · 필요 ' + step.requires.join(', ') : ''}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="caption-row">
              <strong>
                {ticket.id} · {ticket.steps.length}개 작업
              </strong>
              <small>변경 {ticket.effects.length}건</small>
            </div>
            <Differences effects={ticket.effects} />
          </>
        )}
        {error && <Failure error={error} />}
        <div className="actions">
          <Button icon={X} label="검토 취소" text="취소" onClick={cancel} />
          {ticket ? (
            <>
              <Button
                icon={PencilLine}
                label="선택 수정"
                text="선택 수정"
                disabled={editor.busy}
                onClick={reset}
              />
              <Button
                icon={Check}
                className="primary"
                label="선택한 변경 적용"
                text={editor.busy ? '적용 중…' : '선택한 변경 적용'}
                disabled={editor.busy}
                onClick={() => void apply()}
              />
            </>
          ) : (
            <Button
              icon={ArrowRight}
              className="primary"
              label="변경 검토"
              text="변경 검토"
              disabled={!commands || !checked.length || editor.busy}
              onClick={preview}
            />
          )}
        </div>
      </div>
    </Modal>
  )
}

type Props = ReviewProps & {
  preferences: Preferences
  setPreferences: (value: Preferences) => void
  room: Room
  projects: Projects
}
export function Project({ editor, close, refit, preferences, setPreferences, room, projects }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [error, fail] = useState<EngineIssue>()
  const restore = async (source: File) => {
    try {
      const result = restorePreferences(JSON.parse((await readFile(source)).text))
      if (!result.ok) {
        fail(result.error)
        return
      }
      setPreferences(result.value)
      close()
    } catch (error) {
      fail(asIssue(error, 'validation', 'preferences.invalid'))
    }
  }
  const [screen, show] = useState<'menu' | 'commands' | 'import' | 'share'>('menu')
  const save = (data: unknown, suffix: string) => {
    saveJSON(data, editor.workspace.id + suffix)
    close()
  }
  async function group(direction: 'undo' | 'redo') {
    const result = await editor.travelGroup(direction)
    if (result.ok) refit()
    close()
  }
  const other = new URL(location.href)
  other.searchParams.set('project', 'open')
  if (screen === 'share') return <Share {...{ editor, close, refit, room }} />
  if (screen === 'import') return <PackageImport {...{ editor, close, refit }} />
  if (screen === 'commands') return <CommandReview {...{ editor, close, refit }} />
  return (
    <Modal title="프로젝트" close={close}>
      <div className="modal-content project-menu">
        <div className="caption-row">
          <strong>{editor.game.world.name}</strong>
          <small>
            게임 v{editor.game.revision} · 배치 v{editor.layoutRevision}
          </small>
        </div>
        <code>{editor.workspace.documents.world}</code>
        {projects.host ? (
          <ProjectActions projects={projects} close={close} />
        ) : (
          <>
            <a className="button" target="_blank" rel="noopener" href={other.href}>
              <ExternalLink />
              다른 월드 열기
            </a>
            <small>
              웹에서는 월드를 가져와 사본으로 저장합니다. 폴더 열기와 원본 저장은 데스크톱 앱에서
              지원합니다.
            </small>
          </>
        )}
        <Button
          label="패키지 가져오기"
          text="패키지 가져오기"
          icon={PackagePlus}
          onClick={() => show('import')}
        />
        <Button
          label="변경 공유"
          text={'변경 공유' + (room.inbox.length ? ' · 받은 제안 ' + room.inbox.length : '')}
          icon={Share2}
          onClick={() => show('share')}
        />
        <Button
          label="명령 검토"
          text="명령 검토"
          icon={ClipboardList}
          onClick={() => show('commands')}
        />
        <Button
          label="배치 재현 명령 저장"
          text="배치 재현 명령 저장"
          icon={Archive}
          onClick={() => save(replay(editor), '.commands.json')}
        />
        <Button
          label="CLI 배치 저장"
          text="CLI 배치 저장"
          icon={Download}
          onClick={() => save(editor.workspace, '.workspace.json')}
        />
        <small>
          CLI 배치 v{editor.workspace.version}에는 기본 도구와 배치만 저장됩니다.
          {editor.workspace.version === 2 &&
            ' 빈 캔버스와 탭 이름을 함께 보존하려면 상단의 배치 저장을 사용하세요.'}
        </small>
        <Button
          label="그룹 실행 취소"
          text="그룹 실행 취소"
          icon={Undo2}
          disabled={!editor.canGroup('undo') || editor.busy}
          onClick={() => void group('undo')}
        />
        <Button
          label="그룹 다시 실행"
          text="그룹 다시 실행"
          icon={Redo2}
          disabled={!editor.canGroup('redo') || editor.busy}
          onClick={() => void group('redo')}
        />
        <div className="row personal">
          <input
            ref={file}
            type="file"
            hidden
            accept=".json"
            aria-label="개인 설정 파일"
            onChange={(e) => {
              const input = e.target.files?.[0]
              if (input) void restore(input)
              e.currentTarget.value = ''
            }}
          />
          <Button
            icon={Settings2}
            text="개인 설정 열기"
            label="개인 설정 열기"
            onClick={() => file.current?.click()}
          />
          <Button
            icon={Download}
            text="개인 설정 저장"
            label="개인 설정 저장"
            onClick={() => save(preferences, '.preferences.json')}
          />
        </div>
        {error && <Failure error={error} />}
      </div>
    </Modal>
  )
}
