export const forms = {
  light: '<path d="m6 20 2-10h8l2 10M6 10h12M9 10V5h6v5M7 5l5-3 5 3M3 8h2m14 0h2M4 21h16M9 15h6"/>',
  silver:
    '<ellipse cx="11" cy="10" rx="8" ry="7"/><path d="M4 14v2c2 6 14 5 16 0v-6M8 10l3-3 3 3-3 3z"/>',
  bell: '<path d="M5 14V10C5 1 18 1 18 10V14L21 17H3L5 14ZM10 20Q12 23 14 20M12 2V4M8 13V10Q8 8 10 7" />',
  book: '<circle cx="12" cy="12" r="9"/><path d="M9.6 8.5C10 5.4 15 5.7 15 9S12 11 12 14M12 17v.2" />',
  mute: '<path d="M3 10h4l5-5v14l-5-5H3zM16 9l5 6m0-6-5 6"/>',
  sound: '<path d="M3 10h4l5-5v14l-5-5H3zM16 9a5 5 0 0 1 0 6M19 5a10 10 0 0 1 0 14"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  play: '<path d="M6 4 19 12 6 20Z" fill="currentColor"/>',
  save: '<path d="M5 3H16L21 8V21H3V3Z M8 3V10H16V3M8 21V15H16V21"/>',
  bolt: '<path d="M4 20 20 4M11 4H20V13M3 9C10 8 15 11 15 20M3 9L5 19L15 20" />',
  fire: '<path d="M11 21C4 21 2 14 7 8Q7 13 9 12Q13 10 10 2Q17 4 16 12L19 8C22 16 18 21 11 21ZM10 20Q7 17 13 13Q16 19 13 20"/>',
  lens: '<circle cx="12" cy="12" r="7"/><path d="M12 1V5M12 19V23M1 12H5M19 12H23M9 12L12 7L15 12L12 17Z"/>',
  arrow: '<path d="M2 12H21M14 5L21 12L14 19"/>',
  wave: '<path d="M2 13C8 18 9 4 16 5C21 5 22 12 16 12Q19 7 14 9Q10 14 15 17Q18 19 22 16M2 18Q5 20 9 17"/>',
  close: '<path d="M5 5 19 19M19 5 5 19"/>',
}
export type Glyph = keyof typeof forms
export const icon = (id: Glyph) =>
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  forms[id] +
  '</svg>'
