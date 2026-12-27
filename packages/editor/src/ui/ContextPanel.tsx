import { PanelBody } from './PanelBody'
import { useMemo, useState } from 'react'
import type { Editor } from '../model/editor'
import { contextCopy } from '../panels/context'
import { saveJSON } from './Review'
import type { ContextReport } from '../../../engine/src/context-tools'
import type { ContextInput, ScopeDefinition } from '../../../engine/src/context'
import type { Pattern } from '../../../engine/src/localization'
import { asIssue, err } from '../../../engine/src/result'
import '../context.css'

type Node = NonNullable<ContextReport['node']>
type View = NonNullable<ContextReport['views']>[number]
const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
function Preview({ view }: { view: View }) {
  const { values, id } = view
  const locale = values['locale.language']
  const size = values['ui.size']
  const fields = ['item.name', 'inventory.remaining', 'inventory.equip']
  const sample = fields.every((key) => Object.hasOwn(values, key))
  return (
    <article data-preview={id} data-light={values['ui.theme'] === 'light'}>
      <span className="context-caption">
        {id} {typeof locale === 'string' && <span>{locale}</span>}
      </span>
      {sample && (
        <div
          lang={typeof locale === 'string' ? locale : undefined}
          dir="auto"
          style={{ fontSize: typeof size === 'number' ? Math.max(10, Math.min(40, size)) : undefined }}
        >
          <strong>{show(values['item.name'])}</strong>
          <div>{show(values['inventory.remaining'])}</div>
          <span>{show(values['inventory.equip'])}</span>
        </div>
      )}
      <details open={!sample}>
        <summary>표시 값 {typeof size === 'number' && ' · ' + size + ' px'}</summary>
        {Object.entries(values).map(([k, v]) => (
          <div key={k}>
            <code>{k}</code> {show(v)}
          </div>
        ))}
      </details>
    </article>
  )
}
function Phrase({ text }: { text: Pattern }) {
  if (typeof text === 'string') return <>{text}</>
  return (
    <>
      {Object.entries(text.forms).map(([form, line]) => (
        <span className="context-form" key={form}>
          <code>
            {text.plural} · {form}
          </code>{' '}
          <bdi>{line}</bdi>
        </span>
      ))}
    </>
  )
}
function Tree({
  scopes,
  active,
  onSelect,
}: {
  scopes: ScopeDefinition[]
  active: string
  onSelect: (scope: string) => void
}) {
  const children = new Map<string, ScopeDefinition[]>()
  for (const row of scopes) {
    const parent = row.parent ?? ''
    const group = children.get(parent)
    if (group) group.push(row)
    else children.set(parent, [row])
  }
  function branch(id: string): React.ReactNode {
    const rows = children.get(id)
    if (!rows) return
    return (
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <button aria-pressed={active === row.id} onClick={() => onSelect(row.id)}>
              {row.id}
            </button>
            <small>
              {row.kind} · 지정 {Object.keys(row.values ?? {}).length}
            </small>
            {branch(row.id)}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <details className="context-tree">
      <summary>범위 계층 · {scopes.length}</summary>
      {branch('')}
    </details>
  )
}
function Input({
  node,
  spec,
  allow,
  apply,
  inherit,
}: {
  node: Node
  spec: ContextInput
  allow: boolean
  apply: (text: string) => void
  inherit: () => void
}) {
  const [draft, write] = useState(
    spec.type === 'string' ? String(node.value) : JSON.stringify(node.value),
  )
  const values = spec.choices ?? (spec.type === 'boolean' ? ['true', 'false'] : undefined)
  const control = { 'aria-label': '재정의 값', value: draft, disabled: !allow }
  return (
    <form
      className="context-line"
      onSubmit={(e) => {
        e.preventDefault()
        if (allow) apply(draft)
      }}
    >
      {values ? (
        <select {...control} onChange={(e) => write(e.target.value)}>
          {values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...control}
          inputMode={spec.type === 'number' ? 'decimal' : 'text'}
          onChange={(e) => write(e.target.value)}
        />
      )}
      <button disabled={!allow} className="context-change">
        재정의
      </button>
      <button type="button" disabled={!allow || node.provider !== node.scope} onClick={inherit}>
        상속 복원
      </button>
    </form>
  )
}

function Origin({ node, choose }: { node: Node; choose: (key: string) => void }) {
  const m = node.message
  return (
    <section className="context-info">
      <div>
        <strong dir="auto">{show(node.value)}</strong> {node.unit} <small> · {node.type}</small>
      </div>
      <div>
        공급자 <code>{node.provider ?? (node.path.length ? '기본값' : '파생식')}</code>{' '}
        {node.path.length > 1 && ' · ' + node.path.join(' → ')}
      </div>
      {node.source && <code>{node.source}</code>}
      {m && (
        <div>
          {m.id} · 원문 v{m.sourceRevision} · {m.requested} → {m.locale}{' '}
          {m.skipped?.map((item) => item.locale + ' ' + item.reason).join(', ')}
        </div>
      )}
      {(
        [
          ['읽기', node.reads],
          ['사용처', node.readers],
          ['비활성', node.possible.filter((k) => !node.reads.includes(k))],
        ] as const
      ).map(
        ([label, keys]) =>
          keys.length > 0 && (
            <div key={label} className="context-links">
              {label}{' '}
              {keys.map((k) => (
                <button key={k} onClick={() => choose(k)}>
                  {k}
                </button>
              ))}
            </div>
          ),
      )}
    </section>
  )
}

export function ContextPanel({ editor, id }: { editor: Editor; id: string }) {
  const copy = contextCopy(editor.instances, id)
  const notify = () => editor.notify()
  const { scope, key, tools, translation, locale, result } = copy
  const document = tools.document()
  const { revision: base, catalog, scopes } = document
  const { keys, node, views } = useMemo(
    () => ({
      keys: tools.run({ action: 'list' }).keys ?? [],
      node: scope && key ? tools.run({ action: 'inspect', scope, key }).node : undefined,
      views: tools.run({ action: 'preview' }).views ?? [],
    }),
    [tools, scope, key, base],
  )
  const target = scopes.find((s) => s.id === scope)
  const spec = document.program.inputs.find((item) => item.id === key)
  const allow =
    target?.kind === 'preview' &&
    spec?.mutable !== false &&
    (!spec?.scopes || spec.scopes.includes(target.kind))
  const response = result?.ok ? result.value : undefined
  const totals = response?.coverage
  function run(request: unknown) {
    const reply = copy.execute(request)
    notify()
    return reply
  }
  function select(scope: string, key: string) {
    copy.select(scope, key)
    notify()
  }
  function pin(raw: string) {
    try {
      run({
        action: 'override',
        base,
        scope,
        key,
        value: spec?.type === 'string' ? raw : JSON.parse(raw),
      })
    } catch (e) {
      copy.result = err(asIssue(e, 'validation', 'context.json'))
      notify()
    }
  }
  function file(label: string, translate = false) {
    return (
      <label className="context-load">
        {label}
        <input
          type="file"
          aria-label={label}
          accept=".json,.yaml,.yml"
          onChange={(e) => {
            const picked = e.target.files?.[0]
            e.target.value = ''
            if (picked) void copy.read(picked, translate, notify)
          }}
        />
      </label>
    )
  }
  return (
    <div className="studio-panel context-tool">
      <fieldset disabled={copy.loading}>
        <PanelBody
          editor={editor}
          id={id}
          sections={{
            document: (
              <div className="context-line">
                <strong>{copy.name}</strong>
                <small>v{base}</small>
                {file('컨텍스트 문서 열기')}
                <button onClick={() => saveJSON(document, 'context-v' + base + '.json')}>
                  사본 저장
                </button>
              </div>
            ),
            mode: (
              <div className="context-line">
                {['범위', '번역'].map((label, i) => (
                  <button
                    key={label}
                    aria-pressed={translation === Boolean(i)}
                    disabled={i === 1 && !catalog}
                    onClick={() => {
                      copy.translation = Boolean(i)
                      copy.result = undefined
                      notify()
                    }}
                  >
                    {label}
                  </button>
                ))}
                <small>{copy.loading ? '읽는 중…' : '닫기 전 사본 저장'}</small>
              </div>
            ),
            preview: !translation && (
              <div className="context-views">
                {views.map((v) => (
                  <Preview key={v.id} view={v} />
                ))}
              </div>
            ),
            tree: !translation && (
              <Tree scopes={scopes} active={scope} onSelect={(s) => select(s, key)} />
            ),
            selection: !translation && (
              <div className="context-line">
                <label>
                  범위
                  <select
                    aria-label="컨텍스트 범위"
                    value={scope}
                    onChange={(e) => select(e.target.value, key)}
                  >
                    {scopes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id} {s.parent ? '← ' + s.parent : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  키
                  <select
                    aria-label="컨텍스트 키"
                    value={key}
                    onChange={(e) => select(scope, e.target.value)}
                  >
                    {keys.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <button disabled={!node} onClick={() => run({ action: 'trace', scope, key })}>
                  의존성 추적
                </button>
              </div>
            ),
            override: !translation && (
              <>
                {node && spec && (
                  <Input
                    key={JSON.stringify([copy.generation, scope, key, base])}
                    node={node}
                    spec={spec}
                    allow={allow}
                    apply={pin}
                    inherit={() => run({ action: 'inherit', base, scope, key })}
                  />
                )}
                {node && !allow && (
                  <small>
                    {spec ? '이 범위에서는 읽기만 가능합니다.' : '파생식의 입력을 선택해 변경하세요.'}
                  </small>
                )}
              </>
            ),
            translation: translation && catalog && (
              <>
                <div className="context-line">
                  <label>
                    번역 언어
                    <input
                      value={locale}
                      aria-label="번역 언어"
                      onChange={(e) => {
                        copy.locale = e.target.value
                        copy.result = undefined
                        notify()
                      }}
                    />
                  </label>
                  <button onClick={() => run({ action: 'validate', locale })}>번역 검증</button>
                  <button
                    onClick={() => {
                      const sheet = run({ action: 'export', locale })?.sheet
                      if (sheet) saveJSON(sheet, locale + '.json')
                    }}
                  >
                    번역 내보내기
                  </button>
                  {file('번역 가져오기', true)}
                </div>
                <small>
                  원문 {catalog.locale} · 카탈로그 v{catalog.revision}
                </small>
              </>
            ),
            status: (
              <>
                {result && !result.ok && (
                  <div role="alert">
                    {result.error.code} · {result.error.path.join(' › ')} {result.error.message}
                  </div>
                )}
                {totals && (
                  <div role="status">
                    승인 {totals.approved}/{totals.total} · 누락 {totals.missing} · 재검수{' '}
                    {totals.needsReview}
                  </div>
                )}
                {response?.affected && (
                  <div role="status">
                    {response.affected.length === 0
                      ? '변경 없음'
                      : response.affected.map((row) => (
                          <div key={row.id}>
                            {row.id} · 변경 {row.changed.join(', ') || '없음'}{' '}
                            {row.providers.length > 0 && ' · 공급자 ' + row.providers.join(', ')}
                          </div>
                        ))}
                  </div>
                )}
              </>
            ),
            origin: !translation && node && <Origin node={node} choose={(k) => select(scope, k)} />,
            trace: response?.trace?.map((item) => (
              <div key={item.key} className="context-step">
                <code>{item.key}</code> {item.reads.join(' + ') || item.provider || '기본값'} →{' '}
                {show(item.value)}
              </div>
            )),
            catalog:
              translation &&
              catalog?.entries
                .filter((row) => !row.retired)
                .map((row) => {
                  const text = Object.hasOwn(row.translations, locale)
                    ? row.translations[locale]
                    : undefined
                  return (
                    <section key={row.id} className="context-info">
                      <div>
                        <code>
                          {row.object}.{row.field}
                        </code>{' '}
                        · {row.id} · v{row.source.revision} ·{' '}
                        {locale === catalog.locale
                          ? '원문'
                          : text?.status === 'approved'
                            ? '승인'
                            : text
                              ? '재검수'
                              : '누락'}
                      </div>
                      <div dir="auto">
                        <Phrase text={row.source.text} />
                      </div>
                      {text && (
                        <strong dir="auto" lang={locale}>
                          <Phrase text={text.text} />
                        </strong>
                      )}
                      <small>
                        {row.note} {row.file} {row.path.join(' › ')}
                      </small>
                      {row.history.length > 0 && (
                        <details>
                          <summary>원문 이력</summary>
                          {row.history.map((h) => (
                            <div key={h.revision}>
                              v{h.revision} · {show(h.text)}
                            </div>
                          ))}
                        </details>
                      )}
                    </section>
                  )
                }),
            response: result && (
              <details>
                <summary>응답 JSON</summary>
                <pre data-context-response>{JSON.stringify(result, null, 2)}</pre>
              </details>
            ),
          }}
        />
      </fieldset>
    </div>
  )
}
