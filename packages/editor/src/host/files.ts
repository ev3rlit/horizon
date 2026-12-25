export function download(blob: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = name.replace(/[^\p{L}\p{N}._-]/gu, '-')
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}

export type SourceFile = { name: string; text: string }
export async function readFile(file: File): Promise<SourceFile> {
  if (file.size > 1024 * 1024) throw new Error('월드 문서는 1 MiB 이하여야 합니다.')
  return { name: file.name, text: await file.text() }
}
