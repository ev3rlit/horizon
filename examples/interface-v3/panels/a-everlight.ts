import { traceKit } from './trace.js'
import { everlight } from './everlight.js'

export const kit: string = traceKit(everlight, 'trace-everlight', '선택 엔티티 기록')
