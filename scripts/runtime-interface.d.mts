import type { z } from 'zod'
import type { InterfaceCall, InterfaceReply } from 'everlight-engine/interface'
export const interfaceOperations: readonly {
  kind: 'interface' | 'interface-request' | 'interface-event'
  verb: 'get' | 'run' | 'confirm'
  op: Exclude<InterfaceCall['op'], 'list'>
  shape: Record<string, z.ZodType>
  summary: string
}[]
export function exchangeInterface(
  op: InterfaceCall['op'],
  args: Record<string, unknown>,
  readOnly: boolean,
): Promise<InterfaceReply>
