import type { IndexDiagnostic } from './schema.js'

export class IndexError extends Error {
  constructor(readonly diagnostics: readonly IndexDiagnostic[]) {
    super(diagnostics.map(({ subject, message }) => `${subject}: ${message}`).join('\n'))
  }
}

export function invalid(
  subject: string,
  message: string,
  code: IndexDiagnostic['code'] = 'entry',
): never {
  throw new IndexError([{ code, severity: 'error', subject, message }])
}
