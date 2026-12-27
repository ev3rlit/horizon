import { useId, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'

type ButtonProps = ComponentProps<'button'> & {
  icon: LucideIcon
  label: string
  text?: string
  textOnly?: boolean
}
export function Button({ icon: Icon, label, text, textOnly, className = '', ...attrs }: ButtonProps) {
  return (
    <button type="button" aria-label={label} title={label} className={'button ' + className} {...attrs}>
      {!(textOnly && text) && <Icon aria-hidden />}
      {text && <span>{text}</span>}
    </button>
  )
}

export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const element = useRef<HTMLDialogElement>(null),
    id = useId()
  useLayoutEffect(() => {
    const dialog = element.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={element}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) return
        const b = e.currentTarget.getBoundingClientRect()
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
          close()
      }}
    >
      <div className="modal-heading">
        <h2 id={id}>{title}</h2>
        <Button icon={X} label="닫기" onClick={close} />
      </div>
      {children}
    </dialog>
  )
}

export function Divider({
  axis,
  ratio,
  set,
  label = '분할 비율',
}: {
  label?: string
  axis: 'horizontal' | 'vertical'
  ratio: number
  set: (value: number) => void
}) {
  const horizontal = axis === 'horizontal'
  const start = useRef<{ offset: number; length: number; ratio: number }>(undefined)
  const clamp = (r: number) => Math.round(Math.min(0.92, Math.max(0.08, r)) * 1000) / 1000
  function drag(e: React.PointerEvent<HTMLDivElement>, end = false) {
    const d = start.current
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const newRatio = clamp(d.ratio + ((horizontal ? e.clientX : e.clientY) - d.offset) / d.length)
    e.currentTarget.parentElement!.style.setProperty('--ratio', newRatio * 100 + '%')
    if (end) {
      start.current = undefined
      set(newRatio)
    }
  }
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      aria-valuemin={8}
      aria-valuemax={92}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      className="divider"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const b = e.currentTarget.parentElement!.getBoundingClientRect()
        start.current = {
          offset: horizontal ? e.clientX : e.clientY,
          length: horizontal ? b.width : b.height,
          ratio,
        }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => drag(e)}
      onPointerUp={(e) => drag(e, true)}
      onPointerCancel={(e) => {
        start.current = undefined
        e.currentTarget.parentElement!.style.setProperty('--ratio', ratio * 100 + '%')
      }}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        set(
          clamp(
            e.key === 'Home'
              ? 0.08
              : e.key === 'End'
                ? 0.92
                : ratio + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -0.025 : 0.025),
          ),
        )
      }}
      onDoubleClick={() => set(0.5)}
    />
  )
}
