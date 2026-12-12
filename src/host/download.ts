export function download(blob: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = name.replace(/[^\p{L}\p{N}._-]/gu, '-')
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}
