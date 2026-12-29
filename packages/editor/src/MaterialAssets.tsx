import { useRef, useState } from 'react'
import { Download, FolderOpen, Redo2, Undo2 } from 'lucide-react'
import { materialNames, type MaterialPanelName } from './panels/material'
import { z } from 'zod'
import { stringify } from 'yaml'
import {
  createMaterialGraph,
  materialGraphCommandSchema,
  type MaterialGraphCommand,
} from '@everlight/rendering/material'
import { config, type MaterialDesk, download, presets } from './material-desk'
import { decode } from './host/source'
import { readDeclaration } from './model/declaration'
import moss from '../../../examples/rendering/materials/moss-wall.source.json'
import { savePackage } from './model/package'
type Props = { desk: MaterialDesk }
const templates: Record<string, unknown> = { ...presets, moss }
export function Templates({ desk }: Props) {
  const openFile = useRef<HTMLInputElement>(null)
  const finishes = desk.state.source.program.compose
    .filter((c) => c.use === 'finish@1')
    .map((c) => String(c.options.id))
  return (
    <div className="mt-file-tools">
      <div className="mt-row">
        <select
          aria-label="머티리얼 예제"
          value=""
          onChange={(e) => {
            const value = e.target.value
            if (value === 'empty' || value === 'pbr') {
              const graph = createMaterialGraph(config)
              if (value === 'pbr') graph.apply({ op: 'add', use: 'surface@1' })
              desk.load(graph.save())
            } else if (templates[value]) desk.load(templates[value])
          }}
        >
          <option value="" disabled>
            새로 만들기 · 예제
          </option>
          <option value="empty">빈 머티리얼</option>
          <option value="pbr">기본 PBR</option>
          {Object.keys(templates).map((k) => (
            <option key={k} value={k}>
              {(
                {
                  wall: '다층 콘크리트',
                  peeling: '박리 · 강철과 콘크리트',
                  moss: '갈라진 벽돌과 이끼',
                  brick: '벽돌',
                } as Record<string, string>
              )[k] ?? k}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="머티리얼 파일 열기"
          title="JSON · YAML 열기"
          onClick={() => openFile.current?.click()}
        >
          <FolderOpen size={15} />
        </button>
        <input
          ref={openFile}
          hidden
          aria-label="JSON · YAML 열기"
          type="file"
          accept=".json,.yml,.yaml"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file)
              try {
                desk.load((await decode(file)).data)
              } catch (e) {
                desk.error(String(e))
              }
          }}
        />
        <button
          title="머티리얼과 사용자 함수 저장"
          aria-label="그래프 사본 저장"
          onClick={() => download(desk.state.finish + '.material.json', desk.graph.save())}
        >
          <Download size={15} />
        </button>
      </div>
      {finishes.length > 1 && (
        <select
          aria-label="편집할 마감"
          value={desk.state.finish}
          onChange={(e) => {
            const prior = desk.call?.options.as
            desk.apply({
              op: 'load',
              source: desk.graph.save(),
              finish: e.target.value,
            })
            if (prior && desk.state.calls.some((c) => c.options.as === prior)) desk.select(prior)
          }}
        >
          {finishes.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      )}
      <div className="mt-row">
        <select
          value=""
          aria-label="제작 도구 열기"
          onChange={(e) => {
            if (e.target.value) desk.open(e.target.value as MaterialPanelName)
          }}
        >
          <option value="" disabled>
            ＋ 제작 도구 열기
          </option>
          {Object.entries(materialNames).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
        <button
          title="머티리얼 실행 취소"
          disabled={!desk.state.canUndo}
          aria-label="이전 판 적용"
          onClick={() => desk.undo()}
        >
          <Undo2 size={15} />
        </button>
        <button
          title="머티리얼 다시 실행"
          disabled={!desk.state.canRedo}
          aria-label="다시 실행"
          onClick={() => desk.redo()}
        >
          <Redo2 size={15} />
        </button>
      </div>
    </div>
  )
}
export function Assets({ desk }: Props) {
  const [query, search] = useState('')
  function update(path: string, op: 'remove' | 'copy' | 'move') {
    const items = desk.assets.slice(),
      index = items.findIndex((v) => v.path === path)
    if (index < 0) return
    const key = desk.path.trim()
    if (op !== 'remove' && (!key || items.some((v) => v.path === key)))
      return desk.error('새 경로를 입력하세요.')
    if (op === 'remove') items.splice(index, 1)
    else if (op === 'copy') items.push({ ...items[index], path: key })
    else items[index] = { ...items[index], path: key }
    const result = desk.editor.saveMaterials(items)
    desk.error(result.ok ? '' : (result.error.message ?? result.error.code))
  }
  return (
    <>
      <div className="mt-row">
        <strong>프로젝트 머티리얼</strong>
        <button onClick={() => desk.open('library')}>라이브러리 · {desk.library.entries.length}</button>
      </div>
      {desk.state.catalog && <small>{desk.state.catalog.use} · 개인 사본</small>}
      <div className="mt-row">
        <input
          aria-label="머티리얼 경로"
          value={desk.path}
          placeholder="폴더/이름"
          onChange={(e) => {
            desk.path = e.target.value
            desk.refresh()
          }}
        />
        <button className="primary" onClick={() => desk.saveAsset(desk.path)}>
          {desk.assets.some((a) => a.path === desk.path) ? '덮어쓰기' : '등록'}
        </button>
      </div>
      {desk.state.catalog && (
        <button
          disabled={!desk.extentM || !desk.state.valid}
          onClick={() => {
            try {
              const bundle = desk.portable()
              download(bundle.graph.finish + '.material.bundle.json', bundle)
            } catch (error) {
              desk.error(String(error))
            }
          }}
        >
          사용한 함수와 의존 판을 묶어 저장
        </button>
      )}
      <button onClick={() => download('materials.editor.json', savePackage(desk.editor))}>
        자산 포함 작업공간 저장
      </button>
      <input
        type="search"
        placeholder="자산 검색"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <small>다른 경로를 입력한 뒤 목록에서 복제하거나 이동하세요.</small>
      {desk.assets
        .filter((a) => a.path.toLowerCase().includes(query.toLowerCase()))
        .map((a) => (
          <section key={a.path} className="mt-card">
            <button
              className="mt-row"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/everlight-material', a.path)}
              onClick={() => desk.loadAsset(a.path)}
            >
              {a.thumbnail?.startsWith('data:image/png;base64,') && (
                <img width={44} height={44} alt="" src={a.thumbnail} />
              )}{' '}
              {a.path}
            </button>
            <div className="mt-row">
              <button onClick={() => update(a.path, 'copy')}>복제</button>
              <button onClick={() => update(a.path, 'move')}>이동</button>
              <button onClick={() => update(a.path, 'remove')}>삭제</button>
            </div>
            <button onClick={() => desk.importFunctions(a.path)}>이 자산의 함수 가져오기</button>
          </section>
        ))}
    </>
  )
}
export function Declaration({ desk }: Props) {
  const [format, choose] = useState<'json' | 'yaml'>('json')
  const [draft, edit] = useState<{ digest: string; text: string }>()
  const data = desk.graph.save()
  const text = draft?.text ?? (format === 'json' ? JSON.stringify(data, null, 2) : stringify(data))
  function commit() {
    const result = readDeclaration(text, format).input
    if (!result.ok) return desk.error(result.error.message ?? result.error.code)
    if (desk.apply({ op: 'load', source: result.value }, draft?.digest)) edit(undefined)
  }
  return (
    <>
      <div className="mt-row">
        <select
          aria-label="선언 형식"
          disabled={!!draft}
          value={format}
          onChange={(e) => choose(e.target.value as typeof format)}
        >
          <option value="json">JSON</option>
          <option value="yaml">YAML</option>
        </select>
        <button disabled={!draft} className="primary" onClick={commit}>
          선언 적용
        </button>
        <button disabled={!draft} onClick={() => edit(undefined)}>
          취소
        </button>
        <button
          aria-label="원본 사본 저장"
          onClick={() =>
            download(
              data.finish + '.' + format,
              format === 'json' ? data.source : stringify(data.source),
            )
          }
        >
          원본 ↓
        </button>
      </div>
      <textarea
        className="mt-source"
        aria-label="머티리얼 선언"
        value={text}
        spellCheck={false}
        onChange={(e) => edit({ digest: draft?.digest ?? desk.state.digest, text: e.target.value })}
      />
    </>
  )
}
const instance = z.strictObject({
  kind: z.literal('material.instance'),
  version: z.literal(1),
  base: z.string(),
  digest: z.string(),
  changes: z.array(materialGraphCommandSchema).min(1).max(1024),
})
export function Variant({ desk }: Props) {
  const [path, choose] = useState(''),
    [changes, store] = useState<MaterialGraphCommand[]>([])
  const [digest, mark] = useState('')
  function base() {
    try {
      return createMaterialGraph({ ...config, source: desk.readAsset(path).file })
    } catch {
      return undefined
    }
  }
  async function relink(file: File) {
    try {
      const saved = instance.parse((await decode(file)).data)
      const candidates = desk.assets.filter((a) => a.path === saved.base || a.path === path)
      const match = candidates.find(
        (a) =>
          createMaterialGraph({ ...config, source: desk.readAsset(a.path).file }).read().digest ===
          saved.digest,
      )
      if (!match) throw Error('기준 선언이 일치하지 않습니다. 이동한 자산을 선택한 후 다시 여세요.')
      if (!saved.changes.every((c) => c.op === 'set' && typeof c.value === 'number'))
        throw Error('인스턴스는 숫자 재정의만 허용합니다.')
      choose(match.path)
      mark(match.data)
      store(saved.changes as MaterialGraphCommand[])
      desk.error('')
    } catch (e) {
      desk.error(String(e))
    }
  }
  const graph = base()
  const preview = graph?.propose(changes)
  return (
    <>
      <p>저장된 원본을 골라 인스턴스에서 바꿀 값만 지정하세요.</p>
      <select
        aria-label="기준 자산"
        value={path}
        onChange={(e) => {
          const p = e.target.value
          choose(p)
          store([])
          mark(desk.assets.find((a) => a.path === p)?.data ?? '')
        }}
      >
        <option value="">기준 선택</option>
        {desk.assets.map((a) => (
          <option key={a.path}>{a.path}</option>
        ))}
      </select>
      <label>
        변경 파일 다시 연결
        <input
          type="file"
          accept=".json,.yaml"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void relink(f)
            e.target.value = ''
          }}
        />
      </label>
      {graph?.read().calls.flatMap((c) =>
        Object.entries(c.options).map(([input, v]) => {
          if (typeof v !== 'number') return null
          const as = c.options.as,
            old = changes.find((x) => x.op === 'set' && x.as === as && x.input === input)
          return (
            <label key={path + ':' + as + ':' + input}>
              {as} · {input}
              <input
                type="number"
                step="any"
                value={old?.op === 'set' ? Number(old.value) : v}
                onChange={(e) =>
                  store([
                    ...changes.filter((x) => x !== old),
                    { op: 'set', as, input, value: +e.target.value },
                  ])
                }
              />
            </label>
          )
        }),
      )}
      <p>
        {changes.length}개 변경 · {preview?.ok && preview.value.valid ? '유효' : '대기'}
      </p>
      <button
        disabled={!graph || !changes.length}
        onClick={() => {
          if (!graph || digest !== desk.assets.find((a) => a.path === path)?.data)
            return desk.error('원본이 바뀌었습니다. 다시 선택하세요.')
          const result = graph.apply(changes)
          if (!result.ok || !result.value.valid) return desk.error('변경 범위를 확인하세요.')
          if (desk.load(graph.save())) {
            let next = path + '-variant',
              index = 1
            while (desk.assets.some((a) => a.path === next)) next = path + '-variant-' + ++index
            desk.inputs = { ...desk.inputs, ...desk.readAsset(path).inputs }
            desk.schedule()
            desk.saveAsset(next)
          }
        }}
      >
        새 변형으로 저장
      </button>
      <button
        disabled={!changes.length}
        onClick={() =>
          download('instance.json', {
            kind: 'material.instance',
            version: 1,
            base: path,
            digest: graph?.read().digest,
            changes,
          })
        }
      >
        인스턴스 변경만 저장
      </button>
    </>
  )
}
