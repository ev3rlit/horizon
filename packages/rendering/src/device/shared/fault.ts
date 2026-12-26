import { EngineFault, issue } from '../../engine'
import type { SourceLine } from '../../shader/types'

/** One compiler message, moved from the generated text to the module it came from. */
export type ProgramMessage = Readonly<{
  origin: string | null
  line: number
  column: number
  severity: 'error' | 'warning' | 'info'
  text: string
}>

type Context = Readonly<Record<string, unknown>>

// Fault contexts have to be JSON, and descriptions leave optional fields undefined.
const json = (value: unknown): never => JSON.parse(JSON.stringify(value ?? {})) as never

/** What a graphics device throws or rejects with. Its code is `render.<reason>`. */
export class DeviceFault extends EngineFault {
  constructor(
    reason: string,
    path: readonly (string | number)[],
    message: string,
    context: Context = {},
    kind: 'rejection' | 'failure' = 'rejection',
  ) {
    super(issue(`render.${reason}`, { kind, path: [...path], message, context: json(context) }))
    this.name = 'DeviceFault'
  }
}

/** Moves a line of generated shader text back to the module that wrote it. */
export function sourceOf(lines: readonly (SourceLine | null)[], line: number): SourceLine | null {
  return lines[line - 1] ?? null
}

/** Makes the fault of a program that did not compile. It points at the first error. */
export function programFault(
  program: Readonly<{ key: string; label: string }>,
  stage: string,
  messages: readonly ProgramMessage[],
): DeviceFault {
  const errors = messages.filter((item) => item.severity === 'error')
  const first = errors[0] ?? messages[0]
  const at = first?.origin ? [first.origin, first.line] : [program.label]
  return new DeviceFault(
    'program',
    at,
    first ? `${first.text}` : `The ${stage} program did not compile`,
    // The message budget of a fault is bounded; the first errors explain the rest.
    {
      program: program.label,
      key: program.key,
      stage,
      messages: (errors.length ? errors : messages).slice(0, 16),
    },
    'failure',
  )
}
