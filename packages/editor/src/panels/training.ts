import { declarePanel, type Port } from './definition'
import type { Pair } from '../model/workspace'

function selection(id: 'run' | 'decision'): Port {
  return { id, type: 'reference', contract: `training-${id}-v1`, clock: 'selection' }
}

function panel(
  name: string,
  title: string,
  size: Pair,
  inputs: ('run' | 'decision')[],
  output?: 'run' | 'decision',
) {
  return declarePanel({
    id: 'rl-' + name,
    version: 1,
    title,
    size,
    renderer: 'training',
    inputs: inputs.map(selection),
    outputs: output ? [selection(output)] : [],
  })
}

// Only presentation and read-only selections live in the library. No source, token or command.
export const monitorPanels = [
  panel('session', '학습 세션', [1280, 152], [], 'run'),
  panel('environments', '병렬 환경', [320, 426], ['run'], 'decision'),
  panel('environment', '환경 관전', [636, 426], ['decision']),
  panel('returns', '보상 그래프', [432, 350], ['run']),
  panel('metrics', '학습 지표', [520, 316], ['run']),
  panel('checkpoints', '체크포인트', [400, 280], ['run']),
]
export const trainingPanels = [
  ...monitorPanels,
  panel('source', '실행과 기록', [830, 218], [], 'run'),
  panel('control', '학습 제어', [538, 218], ['run']),
  panel('decisions', '스텝 기록', [300, 620], ['run'], 'decision'),
  panel('hand', '손패와 선택', [536, 500], ['decision']),
  panel('replay', '전투 재생', [546, 500], ['decision']),
  panel('mask', '행동 마스크', [536, 364], ['decision']),
  panel('observation', '관측값', [536, 364], ['decision']),
  panel('seats', '에이전트별 행동', [536, 364], ['decision']),
  panel('fork', '한 선택 분기', [536, 430], ['decision']),
  panel('rewards', '스텝별 누적 보상', [546, 364], ['run', 'decision']),
  panel('trainer', '수집과 갱신', [546, 364], ['run', 'decision']),
  panel('compare', '정책 비교', [546, 364], ['run']),
  panel('evaluation', '점검 경기', [546, 364], ['run']),
  panel('checks', '검증 내역', [546, 364], ['run']),
]
