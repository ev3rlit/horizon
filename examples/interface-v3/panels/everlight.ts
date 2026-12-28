import { draftField, recordList, valueField } from '@everlight/foundation/tools'
import type { Visual } from './kit.js'

export const everlight: Visual = { value: valueField, draft: draftField, list: recordList }
