// Scrollable dialogs may have off-screen rows. Check each action where it actually receives input.
export function blockedControls(page) {
  return page.evaluate(() => {
    const results = []
    const body = document.querySelector('.r-body')
    const top = body?.scrollTop

    for (const b of document.querySelectorAll('#rpg button:not(:disabled)')) {
      const r = b.getBoundingClientRect()
      if (!r.width) continue
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2
      const scroll = b.closest('.r-body')
      if (scroll) b.scrollIntoView({ block: 'nearest' })
      const next = b.getBoundingClientRect()
      if (
        (b.closest('.r-controls') && b.clientHeight > 60) ||
        b.scrollWidth > b.clientWidth + 2 ||
        next.left < 0 ||
        next.right > innerWidth ||
        !b.contains(document.elementFromPoint(x, scroll ? next.top + next.height / 2 : y))
      )
        results.push(b.dataset.go)
    }
    if (body) body.scrollTop = top
    return results
  })
}
export const sizes = [
  [1280, 800],
  [390, 844],
  [844, 390],
]
