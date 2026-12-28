import { traceKit } from './trace.js'
import { user } from './user.js'

export const kit: string = traceKit(user, 'trace-user', '엔티티 변화 일지')
