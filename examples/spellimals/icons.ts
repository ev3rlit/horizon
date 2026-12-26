const paths={
  map:'M2 5l6-3 8 3 6-3v17l-6 3-8-3-6 3zM8 2v17m8-14v17',
  bell:'M4 17h16c-2-2-2-4-2-7a6 6 0 0 0-12 0c0 3 0 5-2 7Zm6 3q2 3 4 0M12 2v2',
  paw:'M6 17q0-2 4-6 2-2 4 0 4 4 4 6 0 4-6 2-6 2-6-2ZM5 9a1.6 2.1 0 1 0-3.2 0A1.6 2.1 0 1 0 5 9ZM11 5a1.8 2.4 0 1 0-3.6 0A1.8 2.4 0 1 0 11 5ZM17 5a1.8 2.4 0 1 0-3.6 0A1.8 2.4 0 1 0 17 5ZM22 9a1.6 2.1 0 1 0-3.2 0A1.6 2.1 0 1 0 22 9Z',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12Z M15.2 12a3.2 3.2 0 1 0-6.4 0 3.2 3.2 0 1 0 6.4 0Z',
  down:'M5 9l7 7 7-7',
  sun:'M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2 M12 6a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z',
  moon:'M20.4 15.1A9.2 9.2 0 0 1 8.9 3.6 9 9 0 1 0 20.4 15.1ZM17 2v6m-3-3h6',
  swords:'M3 3l4 1 12 13-2 2L4 7zM3 21l5-5m-4-2 6 6M21 3l-4 1-4 5m8-6-1 4-5 5m-6 3-2 2M21 21l-4-4m3-3-6 6',
  camera:'M3 6.5h4l1.7-3h6.6l1.7 3h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1ZM16 13a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z',
  settings:'M9.7 3l.6-1h3.4l.7 2.6 2.2.9 2.4-1.2 2.2 2.6-1.3 2.2.8 2 2.3 1v2.3l-2.5.9-1 2.1.8 2-2.3 1.9-2.4-.9-1.8.7-.6 1.4H10L9 20.3l-2-.9-2 .8L2.7 18l1.1-2.4-.8-2L1 13v-3l2.4-.6.9-2.1-1-2 2.4-2.1L8 4.4 9.7 3ZM16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z',
  book:'M12 6Q8 3 2 4v14q6-1 10 2 4-3 10-2V4q-6-1-10 2v14M5 8l4 1m-4 3 4 1m6-4 4-1m-4 5 4-1',
  play:'M6 3v18l14-9Z',
  pause:'M7 4h3v16H7zM14 4h3v16h-3z',
  sound:'M2 9h4l6-5v16l-6-5H2zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  mute:'M2 9h4l6-5v16l-6-5H2zM16 9l6 6m0-6-6 6',
  check:'M4 12l5 5L20 6',
  close:'M5 5l14 14M19 5 5 19',
  next:'M5 12h14m-6-6 6 6-6 6',
  refresh:'M3 4v6h6M3 10a9 9 0 1 1 1.2 7',
  save:'M12 2v13m-5-5 5 5 5-5M3 15v5h18v-5',
  open:'M12 15V2M7 7l5-5 5 5M3 15v5h18v-5',
  star:'M12 1l2.2 8.8L23 12l-8.8 2.2L12 23l-2.2-8.8L1 12l8.8-2.2z',
  dice:'M4 4h16v16H4zM8 8h.1M12 12h.1M16 16h.1',
  replay:'M3 11a9 9 0 1 1 1.6 6M3 5v6h6M11 9v6l5-3Z',
  users:'M5 11a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0ZM2 20q0-5 6-5t6 5M16 6q5 3 0 7m1 2q5 0 5 5',
}
export type Icon=keyof typeof paths
export function icon(name:Icon) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}
export function decorate(){
  for(const el of document.querySelectorAll<HTMLElement>('[data-icon]'))el.innerHTML=icon(el.dataset.icon as Icon)
}
