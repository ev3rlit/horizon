import { PanelBody } from './PanelBody'
import { useLayoutEffect, useRef } from 'react'
import {
  Crosshair,
  ChevronDown,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Video,
  Move3D,
  RotateCcw,
} from 'lucide-react'
import type { Scene } from '../host/scene'
import type { Editor } from '../model/editor'
import { pageFor, scopeOf } from '../model/canvases'
import { MoveHandles } from './Position'
import { Button } from './controls'
import { frameIndex, timecode } from '../../../engine/src/shot'
import { FlyCamera } from '../../../engine/src/time'
import type { Feature } from '../../../engine/src/world'
import type { Tool } from '../model/workspace'

export function focusFeature(editor: Editor, scene: Scene, tool: string, feature: Feature) {
  const local = scopeOf(editor, pageFor(editor, tool).id).objects
  const visible = [...scene.views.values()].filter((v) => v.visible && v.canvas.isConnected)
  const view = visible.find((v) => local.some((t) => t.id === v.id)) ?? visible[0]
  if (!view) return
  const [x, y, z] =
    feature.kind === 'spire' ? feature.base : feature.kind === 'halo' ? feature.center : feature.path[0]
  const size =
    feature.kind === 'spire'
      ? feature.height
      : feature.kind === 'halo'
        ? feature.radius * 2
        : feature.width * 6
  const h = y + (feature.kind === 'spire' ? size * 0.55 : 0)
  view.camera = new FlyCamera({
    eye: [x - size * 0.42, h + size * 0.15, z + size * 1.65],
    target: [x, h, z],
    fov: 47,
  })
  scene.invalidate()
}

export function Viewport({
  tool,
  editor,
  scene,
}: {
  tool: Extract<Tool, { kind: 'viewport' }>
  editor: Editor
  scene: Scene
}) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    scene.attach(tool.id, host.current!)
  }, [scene, tool.id])
  const { world } = scene.runtime
  const draft = editor.motions.get(tool.id)
  const camera = scene.views.get(tool.id)?.camera
  const selected = editor.selections[tool.document + '/' + tool.selectionScope]
  const features = editor.game.world.architecture.features
  const begin = () => {
    if (editor.beginMotion(tool.id).ok && scene.runtime.clock.playing) scene.toggle()
  }
  return (
    <div className="viewport-content">
      <PanelBody
        editor={editor}
        id={tool.id}
        sections={{
          surface: (
            <div
              className="raster"
              onKeyDown={(e) => {
                if (
                  !(e.target instanceof HTMLCanvasElement) ||
                  e.metaKey ||
                  e.altKey ||
                  e.ctrlKey ||
                  e.repeat
                )
                  return
                if (!draft && e.code === 'KeyG' && selected && !editor.busy) begin()
                else if (draft && e.key === 'Escape') editor.discard(tool.id)
                else return
                e.preventDefault()
                e.stopPropagation()
              }}
            >
              <div className="surface" ref={host} />
              {scene.views.get(tool.id)?.parked && (
                <div className="loading" role="status">
                  뷰 복원 중…
                </div>
              )}
              {!world && (
                <div className="loading" role="status">
                  월드 여는 중…
                </div>
              )}
              {draft && <MoveHandles editor={editor} scene={scene} id={tool.id} draft={draft} />}
              <label className="scene-selection">
                <Crosshair />
                <select
                  aria-label="장면 선택"
                  value={features.some((f) => f.id === selected) ? selected : ''}
                  onChange={(e) => editor.select(tool.selectionScope, e.target.value)}
                >
                  <option value="" disabled>
                    대상 선택
                  </option>
                  {features.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <div className="view-actions">
                {!draft && (
                  <Button
                    label="이동 도구"
                    icon={Move3D}
                    className="move-tool"
                    title="선택한 구조물 이동 (G) · 재생 일시 정지"
                    disabled={!selected || editor.busy}
                    onClick={begin}
                  />
                )}
                <Button
                  icon={camera ? RotateCcw : Video}
                  label="경로 카메라로 복귀"
                  className="camera"
                  onClick={() => scene.views.get(tool.id)?.reset()}
                />
              </div>
            </div>
          ),
          transport: <Transport scene={scene} />,
        }}
      />
    </div>
  )
}
export function Transport({ scene }: { scene: Scene }) {
  const { clock } = scene.runtime
  const frame = frameIndex(clock.time)
  return (
    <div className="transport">
      <Button icon={SkipBack} label="처음으로" onClick={() => scene.seek(0)} />
      <Button
        className="play"
        icon={clock.playing ? Pause : Play}
        label={clock.playing ? '일시 정지' : '재생'}
        onClick={() => scene.toggle()}
      />
      <Button icon={SkipForward} label="다음 프레임" onClick={() => scene.seek(frame + 1)} />
      <output>{timecode(clock.time)}</output>
      <input
        aria-label="재생 위치"
        type="range"
        min="0"
        max={frameIndex(clock.duration)}
        value={frame}
        style={{ '--progress': (100 * frame) / frameIndex(clock.duration) + '%' } as React.CSSProperties}
        onChange={(e) => scene.seek(e.target.valueAsNumber)}
      />
      <small>{timecode(clock.duration)}</small>
    </div>
  )
}
