import { useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, Focus, RotateCcw, Search, X } from 'lucide-react'
import type { Editor } from '../model/editor'
import type { Scene } from '../host/scene'
import { parameterPaths, parameters, getParameter, surfacePaths, shaderPaths } from '../model/parameters'
import { FeatureIcon } from './Inspector'
import { focusFeature } from './Viewport'
import { Button } from './controls'

export type ToolProps = { editor: Editor; scene: Scene; id: string }
export function Hierarchy({ editor, scene, id }: ToolProps) {
  const [filter, find] = useState('')
  const copy = editor.copies.get(id)
  const features = editor.game.world.architecture.features
  const selected = editor.target(id)
  const current = features.find((f) => f.id === selected)
  const filtered = features.filter((f) =>
    (f.id + ' ' + f.kind).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return (
    <div className="studio-panel">
      <div className="row">
        <Search />
        <input
          className="line-edit"
          placeholder="이름 또는 종류로 찾기"
          aria-label="구조물 찾기"
          type="search"
          value={filter}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <div className="caption-row">
        <strong>구조물</strong>
        <small>
          {filtered.length} / {features.length}
        </small>
      </div>
      <div className="tree-list">
        {filtered.map((f) => (
          <div key={f.id} className="row" data-selected={selected === f.id}>
            <button
              className="row"
              aria-label={f.id + ' 선택'}
              aria-pressed={selected === f.id}
              onClick={() => editor.chooseFeature(id, f.id!)}
            >
              <FeatureIcon kind={f.kind} />
              <span>{f.id}</span>
              <small>{f.kind}</small>
            </button>
            <Button
              icon={Focus}
              label={f.id + ' 확대'}
              onClick={() => focusFeature(editor, scene, id, f)}
            />
          </div>
        ))}
        {!filtered.length && <small>일치하는 구조물이 없습니다.</small>}
      </div>
      {copy ? (
        <form
          className="copy-form"
          onSubmit={(e) => {
            e.preventDefault()
            void editor.commitCopy(id)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              editor.discard(id)
            }
          }}
        >
          <small>
            {copy.id} 사본 · v{copy.revision}
          </small>
          <label>
            새 ID
            <input
              name="name"
              className="line-edit"
              aria-label="새 구조물 ID"
              required
              value={copy.as}
              onChange={(e) => editor.updateCopy(id, { as: e.target.value })}
            />
          </label>
          <label>
            X 이동 (m)
            <input
              name="offset"
              className="line-edit"
              type="number"
              required
              step="any"
              value={copy.offset}
              onChange={(e) => editor.updateCopy(id, { offset: e.target.value })}
            />
          </label>
          <div className="row">
            <Button label="복제 취소" icon={X} text="취소" onClick={() => editor.discard(id)} />
            <Button
              label="사본 만들기"
              className="primary"
              text="사본 만들기"
              icon={Copy}
              disabled={editor.busy}
              type="submit"
            />
          </div>
        </form>
      ) : (
        <Button
          label="구조물 복제"
          text={current ? current.id + ' 복제' : '구조물 복제'}
          icon={Copy}
          disabled={!current}
          onClick={() => editor.beginCopy(id)}
        />
      )}
    </div>
  )
}

export function Properties({ editor, id }: ToolProps) {
  const kind = editor.kind(id)
  const draft = editor.properties.get(id)
  const basis = useRef(editor.game)
  useLayoutEffect(() => {
    if (!draft) basis.current = editor.game
  }, [draft, editor])
  const filtered =
    kind === 'shader'
      ? shaderPaths(editor.game.world)
      : parameterPaths.filter((path) =>
          kind === 'assets'
            ? parameters[path].type === 'color'
            : parameters[path].type === 'number' &&
              !surfacePaths.includes(path) &&
              !path.startsWith('render.'),
        )
  const groups = { architecture: '건축', terrain: '지형', environment: '대기와 빛', render: '후처리' }
  return (
    <form
      className="property-form"
      onSubmit={(e) => {
        e.preventDefault()
        void editor.commitParameters(id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          editor.discard(id)
        }
      }}
    >
      <div className="studio-panel">
        <small>
          월드 사본 ·{' '}
          {kind === 'assets' ? 'sRGB 색상' : kind === 'shader' ? '셰이더 매개변수' : '지형과 렌더 설정'}
        </small>
        {kind === 'shader' && (
          <div className="shader-flow">
            <div>표면 재질</div>
            <span>↓</span>
            <div>광원 · 대기</div>
            <span>↓</span>
            <div>블룸 · 노출</div>
            <small>
              {editor.game.world.render.passes?.layeredMaterials
                ? '다층 지표 재질 사용 중'
                : '현재 월드에서 지원하는 매개변수만 표시합니다.'}
            </small>
          </div>
        )}
        {Object.entries(groups).map(([section, title]) => {
          const paths = filtered.filter((path) => path.startsWith(section + '.'))
          if (!paths.length) return null
          return (
            <div key={section} className="properties">
              <strong>{title}</strong>
              {paths.map((path) => {
                const meta = parameters[path]
                const value = draft?.values[path] ?? getParameter(editor.game.world, path)
                const set = (text: string) => editor.setParameter(id, path, text, basis.current)
                const begin = () => {
                  basis.current = editor.game
                }
                return (
                  <div
                    className={'field' + (draft?.values[path] !== undefined ? ' dirty' : '')}
                    key={path}
                    title={path}
                  >
                    <span>{meta.name}</span>
                    {meta.type === 'color' ? (
                      <div className="row">
                        <input
                          type="color"
                          aria-label={meta.name + ' 색상'}
                          value={/^#[a-f\d]{6}$/i.test(String(value)) ? value : '#000000'}
                          onFocus={begin}
                          onChange={(e) => set(e.target.value)}
                        />
                        <input
                          aria-label={meta.name + ' 색상 코드'}
                          className="line-edit"
                          maxLength={7}
                          value={value}
                          onFocus={begin}
                          onChange={(e) => set(e.target.value)}
                          required
                          pattern="#[a-fA-F0-9]{6}"
                        />
                      </div>
                    ) : (
                      <span className="numeric">
                        <input
                          aria-label={meta.name}
                          type="number"
                          min={meta.range.min}
                          max={meta.range.max}
                          step={meta.range.whole ? 1 : 'any'}
                          required
                          value={value}
                          onFocus={begin}
                          onChange={(e) => set(e.target.value)}
                        />
                        <span>{['normalized', 'factor'].includes(meta.unit) ? '' : meta.unit}</span>
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      <div className="actions">
        <small>
          {draft
            ? '미확정 ' + Object.keys(draft.values).length + ' · v' + draft.revision
            : 'v' + editor.game.revision}
        </small>
        <Button
          icon={RotateCcw}
          label="변경 취소"
          disabled={!draft}
          onClick={() => editor.discard(id)}
        />
        <Button
          icon={Check}
          label="변경 적용"
          text="변경 적용"
          className="primary"
          type="submit"
          disabled={!draft || editor.busy}
        />
      </div>
    </form>
  )
}
