import { useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Download, FolderOpen, Radio, Send, Trash2, Undo2, Flag } from 'lucide-react'
import { asIssue, type EngineIssue } from '../../../../src/engine/result'
import { readFile } from '../../../../src/host/platform'
import type { Room } from '../host/room'
import { mergeExchange, sharedWorkspace, type Answers } from '../model/share'
import type { Permissions, Review } from '../model/commands'
import { saveJSON, Differences, type ReviewProps } from './Review'
import { Failure } from './Failure'
import { Button, Modal } from './controls'

export function Share({ room, editor, close, refit }: ReviewProps & { room: Room }) {
  const file = useRef<HTMLInputElement>(null)
  const [output, setOutput] = useState<Permissions>(sharedWorkspace)
  const [input, setInput] = useState<Permissions>(sharedWorkspace)
  const [answers, choose] = useState<Answers>({})
  const [ticket, hold] = useState<Review>()
  const [fault, fail] = useState<EngineIssue>()
  const [message, report] = useState('')
  const item = room.inbox[0]
  const include = { workspace: input.workspace && !!item?.workspace, game: input.game && !!item?.game }
  const { game, workspace, notes } = editor
  const result = useMemo(
    () => item && mergeExchange(editor, item, include, answers),
    [editor, game, workspace, notes, item, include.workspace, include.game, answers],
  )
  const problem = fault ?? (result && !result.ok ? result.error : undefined)
  const plan = result?.ok ? result.value : undefined
  function run(action: () => void) {
    report('')
    fail(undefined)
    try {
      action()
    } catch (error) {
      fail(asIssue(error, 'effect', 'exchange.failure'))
    }
  }
  function cancel() {
    if (ticket) editor.cancelReview(ticket)
    hold(undefined)
    fail(undefined)
  }
  function discard() {
    cancel()
    choose({})
    setInput(sharedWorkspace)
    room.discard(item)
  }
  async function read(file: File) {
    try {
      const result = room.accept(JSON.parse((await readFile(file)).text))
      fail(result.ok ? undefined : result.error)
      if (result.ok) report('공유 파일을 받았습니다.')
    } catch (error) {
      fail(asIssue(error, 'validation', 'exchange.file'))
    }
  }
  function review() {
    if (!plan?.proposal) return
    const result = editor.review(plan.proposal, include)
    if (!result.ok) {
      fail(result.error)
      return
    }
    fail(undefined)
    hold(result.value)
  }
  async function apply() {
    if (!ticket) return
    const result = await editor.applyReview(ticket)
    if (result.ok) {
      if (ticket.effects.some((e) => e.area === 'workspace')) refit()
      discard()
      close()
    } else {
      hold(undefined)
      fail(result.error)
    }
  }
  const disabled = !output.workspace && !output.game
  return (
    <Modal
      title="변경 공유"
      close={() => {
        cancel()
        close()
      }}
    >
      <div className="review-panel exchange">
        {!ticket ? (
          <>
            <div className="caption-row">
              <div>
                <strong>같은 브라우저의 탭</strong>
                <small>같은 주소와 월드를 연 탭끼리 제안을 주고받습니다.</small>
              </div>
              <Button
                label={room.connected ? '탭 연결 해제' : '이 탭 연결'}
                text={room.connected ? '연결 해제' : '이 탭 연결'}
                aria-pressed={room.connected}
                icon={Radio}
                onClick={() => run(() => (room.connected ? room.close() : room.connect()))}
              />
            </div>
            <div className="share-block">
              <strong>보내기</strong>
              <div className="row">
                <label>
                  <input
                    type="checkbox"
                    checked={output.workspace}
                    onChange={(e) => setOutput({ ...output, workspace: e.target.checked })}
                  />
                  배치 보내기
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={output.game}
                    onChange={(e) => setOutput({ ...output, game: e.target.checked })}
                  />
                  게임 선언 보내기
                </label>
              </div>
              <small>
                선택한 항목의 기준본과 현재 사본이 함께 들어갑니다. 처음 연 상태가 기본 기준입니다.
              </small>
              <div className="row">
                <Button
                  label="공유 기준 갱신"
                  text="현재를 기준으로"
                  icon={Flag}
                  onClick={() =>
                    run(() => {
                      room.mark()
                      report('현재 확정된 배치와 월드를 기준으로 설정했습니다.')
                    })
                  }
                />
                <Button
                  label="공유 파일 저장"
                  text="파일 저장"
                  icon={Download}
                  disabled={disabled}
                  onClick={() =>
                    run(() => saveJSON(room.create(output), editor.workspace.id + '.exchange.json'))
                  }
                />
                <Button
                  label="연결된 탭에 보내기"
                  text="탭에 보내기"
                  icon={Send}
                  disabled={disabled || !room.connected}
                  onClick={() =>
                    run(() => {
                      room.send(output)
                      report('연결된 탭에 제안을 보냈습니다.')
                    })
                  }
                />
              </div>
              {message && (
                <small className="success" role="status">
                  {message}
                </small>
              )}
            </div>
            <div className="share-block">
              <div className="caption-row">
                <strong>받은 제안 · {room.inbox.length}</strong>
                <input
                  ref={file}
                  hidden
                  type="file"
                  aria-label="공유 파일"
                  accept=".json"
                  onChange={(e) => {
                    const source = e.target.files?.[0]
                    if (source) void read(source)
                    e.currentTarget.value = ''
                  }}
                />
                <Button
                  label="공유 파일 열기"
                  text="파일 열기"
                  icon={FolderOpen}
                  onClick={() => file.current?.click()}
                />
              </div>
              {item ? (
                <div className="row">
                  <label>
                    <input
                      type="checkbox"
                      checked={include.workspace}
                      disabled={!item.workspace}
                      onChange={(e) => {
                        cancel()
                        setInput({ ...input, workspace: e.target.checked })
                      }}
                    />
                    배치 받기
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={include.game}
                      disabled={!item.game}
                      onChange={(e) => {
                        cancel()
                        setInput({ ...input, game: e.target.checked })
                      }}
                    />
                    게임 선언 받기
                  </label>
                </div>
              ) : (
                <small>받은 변경은 검토 후 적용할 수 있습니다.</small>
              )}
              {!!plan?.conflicts.length && (
                <div className="disputes">
                  {plan.conflicts.map((c) => (
                    <div key={c.key}>
                      <code>{c.path.join('.')}</code>
                      <small>기준값 {c.summary?.before ?? c.before}</small>
                      <div className="row">
                        {(['local', 'incoming'] as const).map((side) => (
                          <button
                            key={side}
                            aria-label={(side === 'local' ? '내' : '받은') + ' 값 사용'}
                            aria-pressed={answers[c.key] === side}
                            onClick={() => {
                              fail(undefined)
                              choose({ ...answers, [c.key]: side })
                            }}
                          >
                            {side === 'local' ? '내 값' : '받은 값'}
                            <code>{c.summary?.[side] ?? c[side]}</code>
                          </button>
                        ))}
                      </div>
                      {c.summary && (
                        <details>
                          <summary>원본 값 비교</summary>
                          {(['before', 'local', 'incoming'] as const).map((side, i) => (
                            <div key={side}>
                              <strong>{['기준값', '내 값', '받은 값'][i]}</strong>
                              <pre tabIndex={0}>{JSON.stringify(JSON.parse(c[side]), null, 2)}</pre>
                            </div>
                          ))}
                        </details>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <strong>적용할 변경 · {ticket.effects.length}건</strong>
            <Differences effects={ticket.effects} />
          </>
        )}
        {problem && <Failure error={problem} />}
        {item && (
          <div className="actions">
            {ticket ? (
              <>
                <Button
                  icon={Undo2}
                  label="병합 수정"
                  text="다시 선택"
                  disabled={editor.busy}
                  onClick={cancel}
                />
                <Button
                  className="primary"
                  icon={Check}
                  label="병합 적용"
                  text="병합 적용"
                  disabled={editor.busy}
                  onClick={() => void apply()}
                />
              </>
            ) : (
              <>
                <Button icon={Trash2} label="제안 지우기" text="제안 지우기" onClick={discard} />
                <Button
                  className="primary"
                  icon={ArrowRight}
                  label="병합 검토"
                  text="병합 검토"
                  disabled={!plan?.proposal || editor.busy}
                  onClick={review}
                />
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
