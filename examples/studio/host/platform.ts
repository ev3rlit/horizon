import type { StartView } from '../../../packages/engine/src/runtime'

export type SourceFile = { name: string; text: string }
declare global {
  interface Window {
    everlight?: {
      platform: string
      versions: { electron: string; chrome: string }
      openWorld(): Promise<SourceFile | null>
      startupWorld(): Promise<SourceFile | null>
      saveWorld(name: string, source: string): Promise<boolean>
    }
  }
}
export const desktop = window.everlight
export const launch = new URLSearchParams(location.search)
export const shortcut = desktop?.platform === 'darwin' ? '⌘' : 'Ctrl+'
export function initialView(): StartView | undefined {
  const bookmark = launch.get('bookmark')
  if (bookmark !== null) return { bookmark }
  const frame = launch.get('frame')
  if (frame === null) return
  const index = Number(frame)
  if (!Number.isSafeInteger(index) || index < 0)
    throw new RangeError('프레임은 0 이상의 정수여야 합니다.')
  return { frame: index }
}
export async function readFile(file: File): Promise<SourceFile> {
  if (file.size > 1024 * 1024) throw new Error('월드 문서는 1 MiB 이하여야 합니다.')
  return { name: file.name, text: await file.text() }
}
