const art = {
  chain: '<path d="M13 1 4 14h7L8 23 21 9h-8l6-8Z"/>',
  ice: '<path d="M12 1v22M2 6l20 12M2 18 22 6M8 3l4 4 4-4M8 21l4-4 4 4M2 10l5-1-1-5m12 16-1-5 5-1M2 14l5 1-1 5m12-16-1 5 5 1" fill="none" stroke="currentColor" stroke-width="2"/>',
  comet:
    '<path d="M5 10 16 1l-2 6 8-4-5 9 6-2-10 11a8 8 0 0 1-8-11"/><circle fill="white" cx="9" cy="16" r="4"/>',
  shell: '<path d="M12 1 3 5q-1 12 9 18 10-6 9-18z"/><path d="M12 5v14q6-4 6-12Z" fill="#34734e"/>',
  thorn: '<path d="m1 22 6-9-4-6 8 1L22 1l-6 11 2 8-6-4z"/>',
  heart:
    '<path fill="#ff6355" stroke="#621d29" stroke-width="1.6" d="M12 21C8 18 1 13 1 7.8 1 2 8 1 12 6c4-5 11-4 11 2 0 5-7 10-11 13Z"/><path stroke="#ffe9c4" fill="none" stroke-width="2" stroke-linecap="round" d="M5 8q0-2 2-2"/>',
  skull:
    '<path fill="currentColor" fill-rule="evenodd" d="M6 17C-2 15 0 2 12 2s14 13 6 15v4h-3v-3h-2v3h-2v-3H9v3H6zm-1-5a3 3 0 1 0 6 0 3 3 0 1 0-6 0m8 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0"/>',
  pause:
    '<rect x="5" y="4" rx="1" width="5" height="16"/><rect x="14" y="4" rx="1" width="5" height="16"/>',
  sound:
    '<path d="M2 9h4l6-5v16l-6-5H2z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M15 8q4 4 0 8m3-11q7 7 0 14"/>',
  mute: '<path d="M2 9h4l6-5v16l-6-5H2z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="m16 9 6 6m-6 0 6-6"/>',
  dash: '<path d="m1 9 14-5 8 8-10 8 3-7-9 3 4-5zm1 5 6-2-3 3H1zm2 4 8-2-3 3H3z"/>',
  bolt: '<path d="M22 2 9 6l4 1-8 9 9-6-1 4zm-9 14L1 22l6-6-5 1L16 6z"/><path fill="white" d="m16 2 1 3 4 1-4 1-1 4-1-4-4-1 4-1zM6 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>',
  wisp: '<path d="M11 1c2 8-6 7-5 13L3 11c-2 16 23 14 17-2l-2 3c0-5-3-9-7-11"/><path fill="white" d="M13 11c0 4-6 5-3 10 5 1 7-5 3-10"/>',
  nova: '<path d="M18 2C-1 5 6 25 22 15 13 32-5 16 5 6q4-5 13-4"/><path fill="white" d="m16 5 1 4 5 1-5 1-1 4-1-4-4-1 4-1z"/>',
  power:
    '<path d="m12 0 3 7 6-4-3 7 6 2-7 2 4 7-7-4-2 7-3-7-6 4 3-7-6-2 7-2-4-7 6 4z"/><circle cx="12" cy="12" r="4" fill="white"/>',
  haste: '<path d="M2 23 17 7 6 16C5 7 14 2 22 2l-2 7-6 2 4 1-4 5H9z"/>',
  magnet:
    '<path d="M12 1c-2 5-8 9-8 14a8 8 0 0 0 16 0c0-5-6-9-8-14"/><path stroke="white" stroke-width="2" fill="none" d="M8 14q-1 4 4 5"/>',
}
export const icon = (key: keyof typeof art) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">${art[key]}</svg>`
export const portrait = `<svg viewBox="0 0 90 90" aria-hidden="true">
 <path fill="#073f43" d="M18 77q25-26 54 0a43 43 0 0 1-54 0"/>
 <path fill="#18cab5" stroke="#103339" stroke-width="3" d="m26 54-10 8 25 17 30-17-10-12"/>
 <path stroke="#391e29" stroke-width="3" stroke-linejoin="round" fill="#fa7a24" d="M13 41 9 7l24 15 13-6-2 5 10-2 4 4L81 7l-4 34 7 14-11 3 3 3-29 11L16 61l3-4-12-2z"/>
 <path fill="#422038" d="m14 15 4 23 11-12zm62 0-4 23-11-12z"/>
 <path fill="#ffb68c" d="m17 21 2 13 7-7zm56 0-2 13-7-7z"/>
 <path fill="#fff2ce" d="M13 52q21-1 32 6 14-8 33-6l-11 5 4 3-25 10-24-10 3-3z"/>
 <path fill="#ffc05b" d="m38 31 7-5 7 4-7 16z"/>
 <g fill="#291e32"><ellipse cx="29" cy="47" rx="4" ry="5.5"/><ellipse cx="61" cy="47" rx="4" ry="5.5"/><path d="M40 55q5-3 10 0-5 9-10 0"/></g>
 <g fill="white"><circle cx="28" cy="45" r="1.5"/><circle cx="60" cy="45" r="1.5"/></g></svg>`
