import { copiesKit } from './copies.js'
import { user } from './user.js'

export const kit: string = copiesKit(user, 'copies-user', '실행 판본 차이')
