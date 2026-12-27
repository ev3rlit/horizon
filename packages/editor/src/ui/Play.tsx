import { PanelBody } from './PanelBody'
import { SourceArea } from './SourceArea'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Check,
  Download,
  FolderOpen,
  RotateCcw,
  Undo2,
  Redo2,
  CloudSun,
  EyeOff,
  RefreshCw,
} from 'lucide-react'
import { download, readFile } from '../host/files'
import { declarationSource } from '../../../engine/src/authoring'
import { reviseUI } from '../model/widgets'
import { Problem } from './Sources'
import { EngineFault } from '../../../engine/src/result'
import type { DisplayItem } from '../../../engine/src/ui'
import type { Editor } from '../model/editor'
import type { Hud } from '../host/hud'
import type { Sessions, Play } from '../host/sessions'
import type { Tool } from '../model/workspace'
import { Button } from './controls'
import { Transport } from './Viewport'

function Widget({ item, hud }: { item: DisplayItem; hud: Hud }) {
  const { rect, node } = item
  const style = { left: rect.x, top: rect.y, width: rect.width, height: rect.height }
  const attrs = {
    'data-widget': node.id,
    className: 'widget ' + node.kind,
    style,
    'data-tone': 'tone' in node ? node.tone : undefined,
  }
  switch (node.kind) {
    case 'panel':
      return <div {...attrs} />
    case 'stack':
      return null
    case 'button':
      return (
        <button
          {...attrs}
          aria-label={node.label}
          disabled={node.disabled}
          aria-expanded={node.expanded}
          onClick={() => hud.screen.press(node.id)}
        />
      )
    case 'text':
      return (
        <span
          {...attrs}
          style={{ ...style, textAlign: node.align, fontWeight: node.weight === 'bold' ? 620 : 450 }}
          aria-live={node.announce}
        >
          {item.text}
        </span>
      )
    case 'icon':
      return (
        <svg {...attrs} viewBox="0 0 24 24" aria-hidden>
          <path d={node.path} />
        </svg>
      )
    case 'progress':
      return (
        <div
          {...attrs}
          role="progressbar"
          aria-label={node.label}
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={item.ratio}
        >
          <div style={{ width: (item.ratio ?? 0) * 100 + '%' }} />
        </div>
      )
  }
}
function HudSurface({ hud }: { hud: Hud }) {
  const node = useRef<HTMLDivElement>(null)
  useSyncExternalStore(hud.subscribe, hud.versionOf)
  useLayoutEffect(() => {
    const element = node.current!
    const resize = () => {
      if (element.clientWidth && element.clientHeight)
        hud.screen.resize(element.clientWidth, element.clientHeight, 1)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [hud])
  return (
    <div className="hud" ref={node}>
      {hud.screen.items.map((item, i) => (
        <Widget key={item.node.id ?? i} {...{ item, hud }} />
      ))}
    </div>
  )
}
type Props = { editor: Editor; sessions: Sessions; tool: Tool }
export function UIPanel({ sessions, tool, editor }: Props) {
  const [hud, setHud] = useState<Hud>()
  useEffect(() => setHud(sessions.preview(tool.id)), [sessions, tool.id])
  if (!hud) return null
  const draft = editor.sources.get(tool.id)
  const show = (custom: boolean) => {
    hud.show(custom)
    editor.notify()
  }
  return (
    <div className="source-panel ui-art">
      <PanelBody
        editor={editor}
        id={tool.id}
        sections={{
          mode: (
            <div className="row toolbar">
              <button aria-pressed={!hud.custom} disabled={!!draft} onClick={() => show(false)}>
                WeatherHud
              </button>
              <button aria-pressed={hud.custom} onClick={() => show(true)} aria-label="UI 선언 편집">
                UI 선언
              </button>
            </div>
          ),
          preview: (
            <div className="ui-preview">
              <HudSurface hud={hud} />
            </div>
          ),
          content: hud.custom ? (
            <WidgetSource editor={editor} hud={hud} id={tool.id} />
          ) : (
            <div className="studio-panel">
              <InspectTree hud={hud} />
            </div>
          ),
        }}
      />
    </div>
  )
}

function WidgetSource({ hud, editor, id }: { hud: Hud; editor: Editor; id: string }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const { file } = hud
  const draft = editor.sources.get(id)
  const text = draft?.text ?? JSON.stringify(file.current.tree, null, 2)
  const revision = draft?.context?.kind === 'ui' ? draft.context.revision : file.current.revision
  const analysis = useMemo(() => {
    if (!draft) return
    const source = declarationSource(text, 'json')
    const data = source.read()
    const next = data.ok ? reviseUI(file.current, revision, data.value) : data
    return next.ok ? { tree: next.value.tree } : { problem: source.diagnose(next.error)[0] }
  }, [file, file.current, draft, text, revision])
  const travel = (direction: 'undo' | 'redo') => {
    file.travel(direction)
    hud.show(true)
    editor.notify()
  }
  const apply = () => {
    if (!analysis?.tree) return
    const result = file.commit(revision, analysis.tree)
    if (!result.ok) {
      editor.report(new EngineFault(result.error))
      return
    }
    hud.show(true)
    editor.discard(id)
  }
  const importUI = async (file: File) => {
    try {
      const content = await editor.instances.read(id, () => readFile(file))
      if (!content) return
      if (
        !editor.sources.has(id) &&
        editor.workspace.objects.some((t) => t.id === id) &&
        editor.renderer(id) === 'ui'
      )
        editor.text(id, 'json', content.text, { kind: 'ui', revision })
    } catch (error) {
      editor.report(error)
    }
  }
  return (
    <>
      <div className="row toolbar ui-history">
        <small>
          UI v{revision}
          {file.dirty ? ' · 미저장' : ''}
        </small>
        <Button
          label="UI 실행 취소"
          icon={Undo2}
          disabled={!!draft || !file.can('undo')}
          onClick={() => travel('undo')}
        />
        <Button
          label="UI 다시 실행"
          icon={Redo2}
          disabled={!!draft || !file.can('redo')}
          onClick={() => travel('redo')}
        />
        <input
          type="file"
          accept=".json"
          hidden
          ref={input}
          aria-label="UI 파일"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importUI(file)
            e.currentTarget.value = ''
          }}
        />
        <Button
          label="저장한 UI로 복원"
          icon={RotateCcw}
          disabled={!!draft || !file.dirty}
          onClick={() => {
            file.revert()
            hud.show(true)
            editor.notify()
          }}
        />
        <Button
          label="UI 열기"
          icon={FolderOpen}
          disabled={!!draft}
          onClick={() => input.current?.click()}
        />
        <Button
          label="UI 저장"
          icon={Download}
          disabled={!!draft}
          onClick={() => {
            download(new Blob([text + '\n'], { type: 'application/json' }), id + '.ui.json')
            file.markExported()
            editor.notify()
          }}
        />
      </div>
      <SourceArea
        {...{ editor, id, area }}
        buffer="widget"
        label="UI 선언 JSON"
        value={text}
        problem={analysis?.problem?.start.line}
        change={(value) => editor.text(id, 'json', value, { kind: 'ui', revision })}
      />
      {analysis?.problem && <Problem area={area} where={analysis.problem} />}
      <div className="actions">
        <Button
          label="UI 초안 취소"
          icon={RotateCcw}
          disabled={!draft}
          onClick={() => editor.discard(id)}
        />
        <Button
          label="UI 적용"
          textOnly
          text="UI 적용"
          className="primary"
          icon={Check}
          disabled={!analysis?.tree}
          onClick={apply}
        />
      </div>
    </>
  )
}
function InspectTree({ hud }: { hud: Hud }) {
  useSyncExternalStore(hud.subscribe, hud.versionOf)
  return (
    <div className="widget-list">
      {hud.screen.items
        .filter((item) => item.node.id)
        .map(({ node, rect }) => (
          <div key={node.id} className="caption-row">
            <code>{node.id}</code>
            <small>
              {node.kind} · {Math.round(rect.width)} × {Math.round(rect.height)}
            </small>
          </div>
        ))}
    </div>
  )
}

function PlayerView({ play, sessions, editor }: { play: Play; sessions: Sessions; editor: Editor }) {
  const { scene, hud, baseline, id } = play
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    scene.attach(id, host.current!)
  }, [scene, id])
  const events = new Map<string, string>()
  const score = baseline.world.simulation
  if (score && score.enabled !== false)
    for (const entity of score.game.entities)
      for (const { trigger } of entity.rules)
        if (trigger.kind === 'event') events.set(trigger.name, trigger.label ?? trigger.name)
  const send = (event: string) => {
    const result = scene.runtime.trySend(event)
    if (!result.ok) editor.report(new EngineFault(result.error))
    else scene.invalidate()
  }
  return (
    <div className="viewport-content player">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          surface: (
            <div className="raster">
              <div ref={host} className="surface" />
              <HudSurface hud={hud} />
              {play.loading && (
                <div className="loading" role="status">
                  플레이 준비 중…
                </div>
              )}
              <div className="row play-events">
                {[...events].map(([name, label]) => (
                  <Button
                    key={name}
                    icon={CloudSun}
                    label={label}
                    textOnly
                    text={label}
                    disabled={play.loading}
                    onClick={() => send(name)}
                  />
                ))}
              </div>
            </div>
          ),
          transport: <Transport scene={scene} />,
          session: (
            <div className="actions">
              <small className={editor.game.revision === baseline.revision ? '' : 'unsaved'}>
                분리된 사본 v{baseline.revision} · 입력 {scene.runtime.recording().length}개
              </small>
              <Button
                label="화면 밖에서도 실행"
                icon={EyeOff}
                aria-pressed={scene.background}
                onClick={() => {
                  scene.background = !scene.background
                  scene.invalidate()
                  editor.notify()
                }}
              />
              <Button
                icon={RefreshCw}
                label="최신 월드로 재시작"
                disabled={play.loading || editor.busy}
                onClick={() => void sessions.restart(play)}
              />
            </div>
          ),
        }}
      />
    </div>
  )
}
export function IndependentPlay({ editor, tool, sessions }: Props) {
  const [play, setPlay] = useState<Play>()
  useEffect(() => setPlay(sessions.player(tool.id)), [sessions, tool.id])
  return play ? <PlayerView {...{ editor, sessions, play }} /> : null
}
