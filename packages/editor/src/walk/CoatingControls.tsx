import { ArrowUpRight, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { coatIds, coats, type CoatId } from '../../../../examples/rendering/materials/courtyard/surfaces'
import { parts, placements } from '../../../../examples/rendering/materials/courtyard/wear'
import type { Application, Target } from '../../../../examples/rendering/materials/courtyard/yard'
import type { LocalEdits } from '../../../../examples/rendering/materials/courtyard/coat-atlas'

type Props = {
  children?: React.ReactNode
  target: Target
  edits: LocalEdits
  change: (index: number, value?: readonly Application[]) => void
  open: (id: CoatId) => void
  close: () => void
  disabled: boolean
}

// Pin the hit while the pointer moves from the scene to the controls.
export function CoatingControls({ target, edits, change, open, close, disabled, children }: Props) {
  const { index, part, layers } = target
  const stack = edits.get(index) ?? layers
  const masks = new Map(placements.map(({ mask, name }) => [mask, name]))
  for (const layer of layers) masks.set(layer.mask, coats[layer.top].title + ' 위치')
  const replace = (i: number, patch: Partial<Application>) =>
    change(
      index,
      stack.map((entry, j) => (i === j ? { ...entry, ...patch } : entry)),
    )
  const add = () => change(index, [...stack, { ...layers[0], amount: 0.4, mask: placements[1].mask }])
  return (
    <section className="cw-coats" aria-label="부품별 흔적">
      <header>
        <strong>{parts[part].title}</strong>
        <span>이 부품만 조절</span>
        <button
          title="이 부품 원복"
          disabled={disabled || !edits.has(index)}
          onClick={() => change(index)}
        >
          <RotateCcw />
        </button>
        <button onClick={close} aria-label="흔적 조절 닫기">
          <X />
        </button>
      </header>
      {children}
      {stack.map(({ top, amount, mask }, i) => (
        <fieldset key={i} disabled={disabled}>
          <select
            aria-label={`흔적 ${i + 1} 재질`}
            value={top}
            onChange={(e) => replace(i, { top: e.target.value as CoatId })}
          >
            {coatIds.map((id) => (
              <option key={id} value={id}>
                {coats[id].title}
              </option>
            ))}
          </select>
          <button title="이 흔적의 공통 재질 함수 열기" onClick={() => open(top)}>
            함수 <ArrowUpRight />
          </button>
          <button
            title="이 흔적 제거"
            onClick={() =>
              change(
                index,
                stack.filter((_, j) => i !== j),
              )
            }
          >
            <Trash2 />
          </button>
          <select
            className="cw-mask"
            aria-label={`흔적 ${i + 1} 위치`}
            value={mask}
            onChange={(e) => replace(i, { mask: Number(e.target.value) })}
          >
            {[...masks].map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <label>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              aria-label={coats[top].title + ' 강도'}
              value={Math.round(amount * 100)}
              onChange={(e) => replace(i, { amount: e.target.valueAsNumber / 100 })}
            />
            <output>{Math.round(amount * 100)}%</output>
          </label>
        </fieldset>
      ))}
      <button className="cw-add" onClick={add} disabled={disabled}>
        <Plus /> 흔적 추가
      </button>
      <small>함수를 수정하면 같은 흔적을 쓰는 모든 부품에 반영됩니다.</small>
    </section>
  )
}
