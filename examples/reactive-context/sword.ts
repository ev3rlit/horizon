// Original vector artwork. Only trusted, finite variant IDs reach this renderer.
export function swordImage(id: string) {
  const simple = id === 'simple'
  const sides =
    ({ 'ko-KR': 6, 'en-US': 8, 'ja-JP': 5, 'de-DE': 4, 'ar-EG': 10 } as Record<string, number>)[id] ?? 4
  const ring = (n: number, r: number, phase: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i * Math.PI * 2) / n + phase
      return (Math.sin(a) * r).toFixed(2) + ',' + (Math.cos(a) * r).toFixed(2)
    }).join(' ')
  const stars = Array.from({ length: 26 }, (_, i) => {
    const x = 12 + ((i * 137) % 332),
      y = 18 + ((i * 69) % 174)
    return (
      '<use href="#spark" transform="translate(' +
      x +
      ' ' +
      y +
      ') scale(' +
      (0.12 + (i % 5) / 13) +
      ')" opacity="' +
      (0.23 + (i % 3) * 0.18) +
      '"/>'
    )
  }).join('')
  const ticks = Array.from(
    { length: 48 },
    (_, i) => '<path transform="rotate(' + i * 7.5 + ')" d="M0 -94v' + (i % 6 ? 3 : 8) + '"/>',
  ).join('')
  const wrap = Array.from(
    { length: 7 },
    (_, i) =>
      '<path d="M-5.5 ' +
      (63 + i * 5) +
      'l11 5v3l-11-5Z" fill="url(#leather)" stroke="#352522" stroke-width=".7"/>',
  ).join('')
  const etch = Array.from(
    { length: 5 },
    (_, i) => '<path d="M-5 ' + (21 - i * 15) + 'l5-6 5 6-5-3Z"/>',
  ).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="420" viewBox="0 0 360 210">
  <defs>
    <linearGradient id="edge" x2="0.12" y2="1"><stop stop-color="#fffff1"/><stop offset=".24" stop-color="#a6bbc7"/><stop offset=".42" stop-color="#fafefb"/><stop offset=".78" stop-color="#90a9b7"/><stop offset="1" stop-color="#d9e6e9"/></linearGradient>
    <linearGradient id="steel" x2="0.15" y2="1"><stop stop-color="#a1ccdc"/><stop offset=".22" stop-color="#3c5b73"/><stop offset=".43" stop-color="#7193a5"/><stop offset=".65" stop-color="#354a62"/><stop offset="1" stop-color="#8cadb9"/></linearGradient>
    <linearGradient id="gold" x2=".8" y2=".6"><stop stop-color="#af7431"/><stop offset=".22" stop-color="#ffeea8"/><stop offset=".43" stop-color="#ba7937"/><stop offset=".7" stop-color="#f6cf79"/><stop offset=".9" stop-color="#8c5225"/><stop offset="1" stop-color="#e1b15e"/></linearGradient>
    <linearGradient id="leather"><stop stop-color="#553329"/><stop offset=".42" stop-color="#ae6850"/><stop offset="1" stop-color="#482b26"/></linearGradient>
    <linearGradient id="gem" x2=".2" y2="1"><stop stop-color="#8bffea"/><stop offset=".38" stop-color="#3fcbb9"/><stop offset="1" stop-color="#124643"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#89bda7" stop-opacity=".32"/><stop offset="1" stop-color="#89bda7" stop-opacity="0"/></radialGradient>
    <path id="spark" d="M0-10 1.6-2 8 0 1.6 1.4 0 10-1.6 1.4-8 0-1.6-2Z" fill="#f1c775"/>
    <g id="guard"><path d="M1 52Q14 47 23 39L42 34 35 45 22 48 11 59 0 61Z" fill="url(#gold)" stroke="#614521" stroke-width="1.4"/>
      <path d="M4 53 24 42 39 36 26 46 17 49 9 57Z" fill="#895529"/>
      <path d="M9 49 25 39 41 34 26 42Z" fill="#fff2bb"/>
      <path d="M15 47 20 37 29 30 24 40Z" fill="url(#gold)" stroke="#946739"/>
      <path d="M27 42 39 36 34 42Z" fill="#93e1ca"/></g>
    <g id="pommel"><path d="M-4 0 0-6 4 0 0 7Z" fill="url(#gem)" stroke="#ffde91"/><path d="M0-5 3 0 0 5Z" fill="#0c5d64"/></g>
  </defs>
  ${
    simple
      ? ''
      : `<circle cx="180" cy="105" r="105" fill="url(#glow)"/>
    <g transform="translate(180 105)" fill="none" stroke="#be9f64" stroke-width=".8">
      <circle r="88" opacity=".42"/><circle r="83" opacity=".22"/><circle r="66" opacity=".28"/>
      <polygon points="${ring(sides, 83, 0)}" opacity=".43"/><polygon points="${ring(sides, 83, Math.PI / sides)}" opacity=".29"/>
      <g opacity=".55">${ticks}</g>
      <path d="M-134 0H-73M134 0H73M-107 -5l-6 5 6 5 6-5Z M107 -5l6 5-6 5-6-5Z" opacity=".62"/>
    </g>${stars}`
  }
  <g transform="translate(180 107) rotate(44)" stroke-linejoin="round">
    <path d="M0-136 11.5-98 14 26 9 42 10 50H-10L-9 42-14 26-11.5-98Z" fill="#374555" stroke="#243641" stroke-width="2"/>
    <path d="M0-136 11.5-98 14 26 9 42 1 50H-9L-14 26-11.5-98Z" fill="url(#edge)" stroke="#d2e4e6" stroke-width=".8"/>
    <path d="M0-129 8.5-95 10 24 5 41 0 45Z" fill="url(#steel)"/>
    <path d="M0-132-8-94-10 25-5 40 0 45Z" fill="#e4f0ed" opacity=".4"/>
    <path d="M0-115 2-81 2 25 0 33-2 25-2-81Z" fill="#4b6c7b"/>
    <path d="M0-112V29" stroke="#dbfdff" stroke-width=".9"/>
    <path d="M-10-98-13 25-9 38-9 23-8-98 0-135Z" fill="#faffff"/>
    <path d="M10-90 13 24 9 40 10 21Z" fill="#9fb4bb"/>
    ${simple ? '' : '<g fill="#d5edf0">' + etch + '</g><path d="M-10-32L9-51V-43L-10-24ZM-10-16L10-36V-34L-10-13Z" fill="#fff" opacity=".4"/>'}
    <path d="M-14 25-2 40 14 25 9 46 0 57-9 46Z" fill="url(#gold)" stroke="#744f2b" stroke-width="1"/>
    <path d="M-9 34 0 42 9 34 5 46H-5Z" fill="#27505b"/>
    <path d="M-6 48H6V102H-6Z" fill="#5b3628" stroke="#2c201b" stroke-width="2"/>
    ${wrap}
    <use href="#guard"/><use href="#guard" transform="scale(-1 1)"/>
    <path d="M0 35 14 51 0 67-14 51Z" fill="url(#gold)" stroke="#8c5c2b"/>
    <path d="M0 41 9 51 0 62-9 51Z" fill="#473523"/>
    <use href="#pommel" transform="translate(0 51) scale(1.55)"/>
    <path d="M-8 61H8V66H-8ZM-8 96H8V101H-8Z" fill="url(#gold)" stroke="#735026"/>
    <path d="M-5 100H5L10 108 0 120-10 108Z" fill="url(#gold)" stroke="#614521" stroke-width="1.5"/>
    <use href="#pommel" transform="translate(0 108)"/>
    ${simple ? '' : '<use href="#spark" transform="translate(-11 -61) scale(1.4)"/><use href="#spark" transform="translate(35 37) scale(.8)"/>'}
  </g></svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
