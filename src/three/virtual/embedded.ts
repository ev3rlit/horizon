// Electron's file: documents cannot issue HTTP Range requests. Vite emits
// this module as a lazy local chunk so web clients never fetch its copy.
import data from '../../../examples/studio/assets/alpine/crags.vg.bin?url&inline'
export const packed = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0))
