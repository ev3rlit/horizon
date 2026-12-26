# 실행 예산이 부족한 두 월드의 기준 실험

[Execution v2 계획](development.ko.md) · [기존 05 측정](../measurements/verification.ko.md) · [새 3D 레벨의 인수 조건](integration.ko.md)

## 관측한 동작

2026-12-26, `91235e0b`의 엔진과 예제, Node 24.18.0에서 재현했다. [기존 실행 예제](../../../../examples/rendering/execution/battle.ts)의 두 월드를 같은 시드 17과 입력 시각 10,000 µs로 시작한다. 한 월드의 120·60·10 Hz 작업은 같은 시각에 함께 확정되므로 1초에 120번의 기회가 필요하다. 두 월드의 합은 표시 요청당 평균 4회다.

| 공유 `maxSteps` | 입력 순서 | 1초 시점 east / west 확정 수 | 미처리 시간 µs | 양쪽 `deferred` | 추가 시간 없이 처리한 수 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 4 | 두 순서 모두 | 120 / 120 | 0 / 0 | 0 / 0 | 0 |
| 3 | east, west | 120 / 60 | 0 / 500,000 | 0 / 0 | 60 |
| 3 | west, east | 120 / 60 | 0 / 500,000 | 0 / 0 | 60 |

[순회 코드](../../../../packages/engine/src/worlds/scheduler.ts)는 한 번도 실행하지 못한 작업의 `deferred`를 늘린다. 두 월드 모두 한 번 이상 처리되면 다음 호출에도 동률이어서 ID 순서로 마지막 한 자리를 다시 받는다. 밀린 시간을 모두 처리한 뒤 각 월드의 확정 목록은 직접 진행한 결과와 같았다. **진행 중의 편중과 최종 결과의 보존은 별개로 검사해야 한다.**

## 재현

루트에서 의존성을 준비하고 `npm run build:core`를 실행한 뒤 아래 블록을 실행한다. `realtime` 시계에 반올림한 60개의 시간 차이를 직접 공급한다. 실제 브라우저의 프레임 시간이나 성능을 측정하지 않는다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {createExecutionScheduler} from 'everlight-engine/worlds'
import {battle,take,advance} from './examples/rendering/execution/battle.ts'
for (const cap of [4,3]) for (const ids of [['east','west'],['west','east']]) {
  const worlds = ids.map(id => battle(id))
  const commits = worlds.map(w => {const list=[]; w.subscribe(c=>list.push(c)); return list})
  const s = take(createExecutionScheduler(worlds.map(world=>({
    world, clock:'sim', time:{source:'realtime'},
    inputs:[{scope:world.read().scope,source:['attack'],clock:'sim',at:10000,revision:1}]
  }))))
  let last = 0
  for (let i=1;i<=60;i++) {
    const us = Math.round(i*1e6/60)
    const r = take(s.advance((us-last)/1e6,'realtime',{maxSteps:cap}))
    assert.deepEqual(r.failures,[])
    assert(r.notices.length<=cap)
    last = us
  }
  const before = ids.map(id => take(s.inspect(id)))
  const flushed = take(s.advance(0,'realtime'))
  assert.deepEqual(flushed.failures,[])
  for (const [i,w] of worlds.entries()) {
    const ref=battle(ids[i]), expected=[]
    ref.subscribe(c=>expected.push(c))
    advance(ref,1,0,1000000)
    assert.equal(expected.length,120)
    assert.deepEqual(commits[i],expected)
    ref.dispose()
    w.dispose()
  }
  console.log({cap,ids,before,flushed:flushed.notices.length})
}
JS
```

## 개선을 판정하는 방법

- 과거 관측값은 기존 정책의 기준으로 보존한다. v2에서 정책 선택이 필요하면 명시적으로 새 정책을 켠 비교군을 추가한다. [기존 예산 1 검사](../../../../tests/multi-world-execution-scheduler.test.ts)도 유지한다.
- 동등한 두 월드가 계속 실행 가능하고 실패가 없으면 예산 3에서 총 180회, 양쪽 90회씩, 미처리 시간 250,000 µs씩을 목표로 한다. 모든 프레임의 누적 횟수 차이가 1 이하여야 한다. `advance(0)` 후 추가 60회가 끝나고 한 번 더 호출하면 0회다.
- 등록 순서, 이름, 한쪽의 우선순위·가시성, 정지와 복귀를 한 번에 한 조건씩 바꾼다. 의도한 차등 정책과 동률 해소를 구분한다. 서로 다른 주기에는 단순 횟수 동률을 요구하지 않는다.
- 두 월드가 같은 구현 결함을 공유할 수 있다. 각 월드의 n번째 물리 시각 `floor((25000n + 1) / 3)` µs와 판정·AI 누계 `floor(n / 2)`, `floor(n / 12)`를 별도로 계산한다. 입력 누락, 회전 위치 초기화, 같은 시각의 부분 확정을 하나씩 주입해 비교기가 검출하는지 확인한다.

## 후속 개발 전 확인한 범위

`f3e3d7e7`에서 [실행 03](prompt.ko.md)의 집중 검사 64개, [렌더링 03](../../rendering/v3/prompt.ko.md)의 지형·대기·구름·카메라를 포함한 집중 검사 162개와 `npm run sample:execution`의 10개 조건이 통과했다. [렌더링 01](../../rendering/v3/prompt.ko.md)의 `record`, `cells`, `mock base 1`도 기록 장치에서 실행했다. 이 결과는 기존 구현의 비교 기준이다. 새 정책, 새 3D 게임의 조작·화면과 실제 GPU 성능은 후속 단계에서 검증한다.
