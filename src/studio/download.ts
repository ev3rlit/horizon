export function download(blob: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = name.replace(/[^a-zA-Z0-9._-]/g, '-')
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}
