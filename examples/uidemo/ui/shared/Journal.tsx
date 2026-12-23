import { useState } from 'react'
// Bounded window for long journals. Row height follows the player's text size.
export function Journal({ lines }: { lines: string[] }) {
  const [start, setStart] = useState(0)
  return (
    <div
      className="journal"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget
        setStart(
          Math.max(0, Math.floor(el.scrollTop / (2 * parseFloat(getComputedStyle(el).fontSize))) - 2),
        )
      }}
    >
      <div style={{ height: lines.length * 2 + 'em', paddingTop: start * 2 + 'em' }}>
        {lines.slice(start, start + 12).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  )
}
