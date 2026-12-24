import { Component, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { FlowRun, FlowView } from 'everlight-engine/ui'
import type { OrderDesk } from './orders'
import { forms, type Glyph } from './glyphs'

const Icon = ({ id }: { id: Glyph }) => (
  <svg
    viewBox="0 0 24 24"
    width="24"
    height="24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    dangerouslySetInnerHTML={{ __html: forms[id] }}
  />
)

type DrawState = { view?: FlowView; broken: boolean }
/** The window stays open when its content cannot be drawn. Every new view of
 * the flow tries again, and drawing again sends no command. */
class Redraw extends Component<{ view: FlowView; flow: FlowRun; children: ReactNode }, DrawState> {
  state: DrawState = { broken: false }
  static getDerivedStateFromProps({ view }: { view: FlowView }, state: DrawState) {
    return state.view === view ? null : { view, broken: false }
  }
  static getDerivedStateFromError() {
    return { broken: true }
  }
  render() {
    if (!this.state.broken) return this.props.children
    const { flow } = this.props
    return (
      <>
        <div className="detail" role="alert">
          <strong>화면을 표시하지 못했습니다</strong>
          <p>진행 상황은 그대로입니다.</p>
        </div>
        <div className="pair">
          <button onClick={() => flow.back()}>닫기</button>
          <button className="gold" id="redraw" onClick={() => flow.refresh()}>
            다시 표시
          </button>
        </div>
      </>
    )
  }
}

type Props = { flow: FlowRun; view: FlowView; desk?: OrderDesk; footer: Element }
type Entry = FlowView['visible'][number]

function OrderForm({ flow, desk, entry }: { flow: FlowRun; desk: OrderDesk; entry: Entry }) {
  const { focus, sheet } = desk.at(entry)
  return (
    <>
      {sheet.options.length > 0 && (
        <div className="pair">
          {sheet.options.map(({ pick, label, glyph, price, selected }) => (
            <button
              key={pick}
              data-pick={pick}
              aria-pressed={selected}
              onClick={(e) => {
                // Enter confirms after a pointer picked. A keyboard keeps its place.
                if (!e.currentTarget.matches(':focus-visible')) e.currentTarget.blur()
                desk.pick(entry, pick)
                flow.refresh()
              }}
            >
              {glyph && <Icon id={glyph} />}
              {glyph ? <span>{label}</span> : label}
              {price !== undefined && <small>{price}</small>}
            </button>
          ))}
        </div>
      )}
      <div className="detail">
        <strong>{sheet.title}</strong>
        <p>{sheet.detail}</p>
      </div>
      <div className="pair">
        <button id="cancel" aria-label="취소" onClick={() => flow.back()}>
          <Icon id="close" />
        </button>
        <button
          id="confirm"
          className="gold"
          disabled={!!sheet.reason}
          onClick={() => flow.confirm(entry.key, focus.order)}
        >
          {sheet.reason ?? sheet.confirm}
        </button>
      </div>
    </>
  )
}

function GuideFrame({ flow, entry, children }: { flow: FlowRun; entry: Entry; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => dialog.current!.showModal(), [])
  // The browser may close a dialog without a cancelable event.
  const leave = () => {
    if (flow.top().key === entry.key) flow.back()
  }
  return (
    <dialog
      id="guide"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        leave()
      }}
      onClose={leave}
    >
      {children}
    </dialog>
  )
}
function GuideText({ flow }: { flow: FlowRun }) {
  return (
    <>
      <div className="insignia">
        <i />
        <span>
          <Icon id="wave" />
        </span>
        <i />
      </div>
      <h2>등대지기의 수첩</h2>
      <p>
        <strong>항로를 지키세요.</strong> 선박이 등대에 닿으면 불빛이 줄어듭니다. 다섯 번째 밀물까지 한
        칸이라도 남겨야 합니다.
      </p>
      <p>
        <strong>황금빛 + 를 누르세요.</strong> 원하는 건물과 사거리를 보고 건설하세요. 물길이 가까운
        가운데 두 섬에서 작살탑과 불항아리로 시작해 보세요.
      </p>
      <p>
        <strong>포대를 다시 누르면</strong> 강화하거나, 선두와 체력 높은 적 중 누굴 먼저 쏠지 바꿀 수
        있어요. 판매하면 은화의 65%를 돌려받습니다.
      </p>
      <p>
        <strong>함선 5척마다 종소리 +1.</strong> 3개를 써서 한 물길을 3초간 되돌립니다. 왕관고래는
        멈추면서 4초간 갑주가 깨집니다.
      </p>
      <p>
        건설과 역류 선택 중에는 시간이 멈춰요. 저장하면 같은 브라우저와 같은 파일에서 이어갈 수 있습니다.
      </p>
      <p className="keys">1~8 암초 · Q / E 역류 · P 출항과 정지 · Esc 취소</p>
      <button className="gold" onClick={() => flow.back()}>
        확인
      </button>
    </>
  )
}

function Screens({ flow, view, desk, footer }: Props) {
  return view.visible.map((entry) => {
    if (entry.screen === 'Order' && desk)
      return createPortal(
        <section id="orders">
          <Redraw flow={flow} view={view}>
            <OrderForm flow={flow} desk={desk} entry={entry} />
          </Redraw>
        </section>,
        footer,
        String(entry.key),
      )
    if (entry.screen === 'Guide')
      return (
        <GuideFrame key={entry.key} flow={flow} entry={entry}>
          <Redraw flow={flow} view={view}>
            <GuideText flow={flow} />
          </Redraw>
        </GuideFrame>
      )
    return null
  })
}

/** Draws before returning, so focus and the next input see the new windows. */
export function mountScreens(host: Element) {
  const root = createRoot(host, {
    onCaughtError: (error) => console.warn('screen', error),
  })
  return {
    draw: (props: Props) => flushSync(() => root.render(<Screens {...props} />)),
    dispose: () => root.unmount(),
  }
}
