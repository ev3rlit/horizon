import { SourceArea } from './SourceArea'
import { useMemo, useRef, useState } from 'react'
import { Check, Diamond, Power, RotateCcw, Trash2 } from 'lucide-react'
import { cameraAt } from '../../../engine/src/time'
import { frameIndex, timecode } from '../../../engine/src/shot'
import { limits } from '../../../engine/src/limits'
import { declarationSource } from '../../../engine/src/authoring'
import { ruleSchema } from '../../../engine/src/composition/schema'
import { attempt } from '../../../engine/src/result'
import { planWorld } from '../model/edit'
import type { ToolProps } from './Properties'
import { Transport } from './Viewport'
import { Problem } from './Sources'
import { Button } from './controls'
import { PanelBody } from './PanelBody'

export function Timeline({ editor, scene, id }: ToolProps) {
  const { game } = editor
  const { clock } = scene.runtime
  const [camera, pick] = useState('')
  const views = [...scene.views.values()]
  const view = scene.views.get(camera) ?? views[0]
  const draft = editor.sources.get(id)
  const lens = draft?.context?.kind === 'lens' ? draft.context : undefined
  const at = lens?.at ?? clock.time
  const pose = lens?.pose ?? view?.camera?.pose() ?? cameraAt(game.world.camera, at)
  const selected = game.world.camera.find((key) => frameIndex(key.at) === frameIndex(clock.time))
  const meta = { document: draft?.document ?? game.id, revision: draft?.revision ?? game.revision }
  async function store() {
    const result = await editor.edit([
      { ...meta, kind: 'keyframe', at, pose: { ...pose, fov: draft ? Number(draft.text) : pose.fov } },
    ])
    if (result.ok && editor.sources.get(id) === draft) editor.discard(id)
  }
  return (
    <div className="tool-column">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          transport: <Transport scene={scene} />,
          keyframes: (
            <div className="studio-panel">
              <div className="key-track">
                <div className="needle" style={{ left: (100 * clock.time) / clock.duration + '%' }} />
                {game.world.camera.map((key) => (
                  <button
                    key={key.at}
                    aria-label={timecode(key.at) + ' 키'}
                    aria-pressed={key === selected}
                    style={{ left: (100 * key.at) / clock.duration + '%' }}
                    onClick={() => scene.seek(frameIndex(key.at))}
                  >
                    <Diamond />
                  </button>
                ))}
              </div>
              <div className="caption-row">
                <strong>카메라 경로</strong>
                <small>24 fps · {game.world.camera.length} / 64</small>
              </div>
              {game.world.camera.map((key, i, keys) => (
                <div key={key.at} className="row key-row">
                  <button
                    className="row"
                    aria-label={key.at + '초로 이동'}
                    aria-pressed={key === selected}
                    onClick={() => scene.seek(frameIndex(key.at))}
                  >
                    {timecode(key.at)}
                    <small>{+key.fov.toFixed(2)}°</small>
                  </button>
                  <Button
                    label={key.at + '초 키 삭제'}
                    icon={Trash2}
                    disabled={!!draft || editor.busy || i === 0 || i === keys.length - 1}
                    onClick={() => void editor.edit([{ ...meta, kind: 'removeKey', at: key.at }])}
                  />
                </div>
              ))}
            </div>
          ),
          lens: (
            <form
              className="key-options"
              onSubmit={(e) => {
                e.preventDefault()
                void store()
              }}
            >
              <label className="field">
                카메라
                <select
                  aria-label="기준 카메라"
                  disabled={!!draft}
                  value={view?.id ?? ''}
                  onChange={(e) => pick(e.target.value)}
                >
                  {!views.length ? (
                    <option value="">경로 카메라</option>
                  ) : (
                    views.map((v) => <option key={v.id}>{v.id}</option>)
                  )}
                </select>
              </label>
              <label className="field">
                렌즈 화각
                <span className="numeric">
                  <input
                    aria-label="렌즈 화각"
                    type="number"
                    step="any"
                    min={limits.fov.min}
                    max={limits.fov.max}
                    required
                    value={draft?.text ?? +pose.fov.toFixed(3)}
                    onChange={(e) => editor.text(id, 'json', e.target.value, { kind: 'lens', pose, at })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') editor.discard(id)
                    }}
                  />
                  <span>°</span>
                </span>
              </label>
              <div className="actions">
                <small>
                  {draft ? '초안 · ' : ''}
                  {timecode(at)}
                </small>
                {draft && (
                  <Button icon={RotateCcw} label="키 초안 취소" onClick={() => editor.discard(id)} />
                )}
                <Button
                  className="primary"
                  label="카메라 키 저장"
                  textOnly
                  text="키 저장"
                  icon={Diamond}
                  disabled={editor.busy || clock.playing}
                  type="submit"
                />
              </div>
            </form>
          ),
        }}
      />
    </div>
  )
}

export function Rules({ editor, id }: ToolProps) {
  const { game } = editor
  const sim = game.world.simulation
  const area = useRef<HTMLTextAreaElement>(null)
  const [selected, select] = useState(editor.textViews.get(id)?.current ?? '')
  const draft = editor.sources.get(id)
  const targets =
    sim?.game.entities.flatMap((entity) =>
      entity.rules.flatMap((rule) => (rule.id ? [{ owner: entity.id, rule: rule.id, data: rule }] : [])),
    ) ?? []
  const fixed = draft?.context?.kind === 'rule' ? draft.context : undefined
  const current = fixed ?? targets.find((t) => t.owner + '/' + t.rule === selected) ?? targets[0]
  const original =
    current && targets.find((t) => t.owner === current.owner && t.rule === current.rule)?.data
  const text = draft?.text ?? JSON.stringify(original, null, 2) ?? ''
  const owner = current?.owner,
    rule = current?.rule
  const analysis = useMemo(() => {
    if (!draft || !owner || !rule) return
    const input = declarationSource(text, 'json')
    const parsed = input.read()
    if (!parsed.ok) return { problem: input.diagnose(parsed.error)[0] }
    const checked = attempt(() => ruleSchema.parse(parsed.value), 'validation', 'rule.invalid')
    if (!checked.ok) return { problem: input.diagnose(checked.error)[0] }
    const command = {
      kind: 'rule' as const,
      document: draft.document,
      revision: draft.revision,
      owner,
      rule,
      value: checked.value,
    }
    const result = planWorld(game, [command])
    return result.ok ? { command } : { problem: input.diagnose(result.error)[0] }
  }, [game, owner, rule, text, draft])
  const available = !!sim || !!draft
  const apply = async () => {
    if (!analysis?.command) return
    const result = await editor.edit([analysis.command])
    if (result.ok && draft === editor.sources.get(id)) editor.discard(id)
  }
  const enabled = sim?.enabled !== false
  return (
    <div className="source-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          target: available && (
            <div className="row toolbar">
              <Button
                label="시뮬레이션 켜기 또는 끄기"
                icon={Power}
                textOnly
                text={enabled ? '실행 중' : '꺼짐'}
                aria-pressed={enabled}
                disabled={!sim || !!draft || editor.busy}
                onClick={() =>
                  void editor.edit([
                    {
                      kind: 'simulation',
                      document: game.id,
                      revision: game.revision,
                      enabled: !enabled,
                      intensity: sim?.intensity ?? 1,
                    },
                  ])
                }
              />
              <select
                aria-label="행동 규칙"
                value={current ? current.owner + '/' + current.rule : ''}
                disabled={!!draft}
                onChange={(e) => select(e.target.value)}
              >
                {targets.map((t) => (
                  <option key={t.owner + '/' + t.rule} value={t.owner + '/' + t.rule}>
                    {t.owner} · {t.rule}
                  </option>
                ))}
              </select>
            </div>
          ),
          effects: available && original && (
            <small className="source-title">
              {[original.trigger.kind, ...original.effects.map((e) => e.kind)].join(' · ')}
            </small>
          ),
          source: !available ? (
            <div className="empty">시뮬레이션을 포함하는 월드를 여세요.</div>
          ) : (
            <>
              {current ? (
                <SourceArea
                  {...{ editor, id, area }}
                  label="행동 규칙 JSON"
                  value={text}
                  buffer={current.owner + '/' + current.rule}
                  problem={analysis?.problem?.start.line}
                  change={(value) =>
                    editor.text(id, 'json', value, {
                      kind: 'rule',
                      owner: current.owner,
                      rule: current.rule,
                    })
                  }
                />
              ) : (
                <div className="empty">이름이 있는 엔티티 규칙이 없습니다.</div>
              )}
              {analysis?.problem && <Problem where={analysis.problem} area={area} />}
              <div className="actions">
                <small>
                  {draft ? '규칙 초안 v' + draft.revision : '시뮬레이션 · v' + game.revision}
                </small>
                <Button
                  icon={RotateCcw}
                  label="규칙 취소"
                  disabled={!draft}
                  onClick={() => editor.discard(id)}
                />
                <Button
                  icon={Check}
                  label="규칙 적용"
                  textOnly
                  text="규칙 적용"
                  className="primary"
                  disabled={editor.busy || !analysis?.command}
                  onClick={() => void apply()}
                />
              </div>
            </>
          ),
        }}
      />
    </div>
  )
}

export function Profiler({ editor, scene, id }: ToolProps) {
  const stats = scene.metrics()
  return (
    <div className="studio-panel stats">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          runtime: (
            <>
              <strong>편집 런타임</strong>
              <dl>
                <div>
                  <dt>설치 · 컴파일</dt>
                  <dd>
                    {stats.installations} · {stats.compiles}
                  </dd>
                </div>
                <div>
                  <dt>프레임 알림 · 구독</dt>
                  <dd>
                    {stats.frames} · {stats.subscriptions}
                  </dd>
                </div>
                <div>
                  <dt>뷰 생성 · 해제</dt>
                  <dd>
                    {stats.created} · {stats.released}
                  </dd>
                </div>
              </dl>
            </>
          ),
          views: stats.views.map((v) => (
            <div key={v.id}>
              <div className="caption-row">
                <strong>
                  {v.id} · {v.device?.api}
                </strong>
                <small>{v.parked ? '자원 회수됨' : v.visible ? '표시 중' : '화면 밖'}</small>
              </div>
              <small>{v.device?.name}</small>
              <dl>
                <div>
                  <dt>출력 크기</dt>
                  <dd>{v.size.join(' × ')}</dd>
                </div>
                <div>
                  <dt>그리기 호출 · 삼각형</dt>
                  <dd>
                    {v.stats?.calls} · {v.stats?.triangles.toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt>제출 시간</dt>
                  <dd>{v.stats?.submitMs.toFixed(2)} ms</dd>
                </div>
                <div>
                  <dt>타깃 · 텍스처</dt>
                  <dd>
                    {v.memory?.renderTargets} · {v.stats?.textures}
                  </dd>
                </div>
                <div>
                  <dt>Three.js 할당량</dt>
                  <dd>{v.memory ? (v.memory.total / 1048576).toFixed(1) + ' MiB' : '—'}</dd>
                </div>
              </dl>
            </div>
          )),
          activity: (
            <>
              <strong>최근 작업</strong>
              {[...editor.events]
                .reverse()
                .slice(0, 12)
                .map((event, i) => (
                  <div key={i} className="caption-row">
                    <small>
                      {event.area} · {event.action}
                    </small>
                    <code className={event.error ? 'error' : ''}>
                      {event.error?.code ?? 'v' + event.revision}
                    </code>
                  </div>
                ))}
            </>
          ),
        }}
      />
    </div>
  )
}
