---
id: guides/virtualized-representation
kind: guide
parent: guides
title: Virtualized Representation으로 한 숲 관측하기
summary: 메시 교차, 점군 선택, 복셀 투과율과 통계 피복을 한 관측에 묶고 COPPERBEND에서 거리에 따른 형태 보존을 확인한다.
keywords: [Virtualized Representation, 표현 가상화, 가상화 표현, 관측 기반 선택, mesh, voxel, point cloud, statistical representation, sampleId, representation.compile, representation.stream, 원경 잔디, Copperbend, D23]
related: [patterns/distance-representation, patterns/stable-instance-slots, verification/vegetation-regression, verification/gpu-frames]
tests: [tests/everlight-skill-representation.test.mjs, packages/rendering/tests/representation-stream.test.ts, examples/rendering/copperbend/vegetation.test.ts]
---

먼저 소비자가 받아야 하는 값을 정한다. 잎을 클릭하면 원래 점의 ID가 필요하다. 먼 비탈을 그릴 때는 풀밭 경계와 피복을 요구할 수 있다. 카메라가 멀어져도 선택 도구의 요구는 바뀌지 않는다.

## GPU 없이 작은 숲에서 네 질문 비교하기

저장소 루트에서 [실행 예제](../../scripts/grove.mjs)를 실행한다. 두 광선의 시작점만 다르며, 같은 면적 표본을 쓴다.

```sh
node --import tsx skills/everlight/scripts/grove.mjs
node --import tsx --test tests/everlight-skill-representation.test.mjs
```

| 필요한 값 | 사용하는 연산 | 중심 x = 0 m | 옆 x = 3 m |
| --- | --- | ---: | ---: |
| 삼각형까지 거리 | `mesh.brick@1` → `mesh.intersect@1` | 4 m | `null` |
| 선택한 점의 ID | `points.select@1` | `leaf` | `null` |
| 두 복셀을 지나는 빛의 비율 | `voxel.integrate@1` | 약 0.25 | 1 |
| 위에서 본 수관 피복률 | `statistics.estimate@1` | 0.75 | 0.75 |

한 칸의 길이는 1 m이고 소광 계수는 각각 ln(2)라서 한 칸마다 빛이 절반으로 줄어든다. 위에서 잰 두 구역은 면적 비가 3 대 1이고 넓은 쪽만 덮여 있다. 광선을 옮겨도 이 두 구역의 면적은 그대로다. `observeGrove(0.3)`을 실행하면 바위와 안개에는 닿고 반지름 0.2 m인 잎 표본은 비껴간다.

## 다른 장면에 옮기기

1. `import * as representation from '@everlight/rendering/representation'`과 `import * as observation from 'everlight-engine/observation'`을 쓴다. 원본 필드마다 `provides`를 지정한다. 면적 표본은 측정 기준, 방향, 대역과 좌표계를 `conditions`에 남긴다.
2. `representation.compile(declaration, sources, representation.standard)`로 한 번 컴파일한다. `offers`의 `from`에는 필드와 선행 연산의 ID를 쓸 수 있다. 예를 들어 교차 검사는 메시를 공간별로 묶어 둔 `brick`과 `ray`를 함께 받는다. `demands`에는 `requires`와 필요한 조건을 적는다. 각 소비자의 `routes` 중 이 계약을 충족하는 경로만 선택할 수 있다.
3. `observation.authorize`로 허용 필드와 시간 구간을 한정하고 `observation.pin`으로 읽을 시점과 리비전을 고정한다. 구간의 끝은 제외한다. 작은 JSON 값은 바로 넣고, 형식이 지정된 배열이 있는 메시와 복셀은 `representation.archive.pack` 결과 중 `entry`만 고정한다. 예제의 메모리 읽기 함수를 실제 페이지 읽기로 바꿀 수 있다.
4. 모든 입력이 준비돼 있으면 `representation.query(program, read, consumers, budget)`를 호출한다. 페이지를 불러와야 하면 예제처럼 `representation.stream`을 열고 다음 순서로 진행한다.

```js
const first = stream.query(1, consumers, budget)
await stream.load(first.decision)
const next = stream.query(2, consumers, budget)
if (next.decision.current) {
  const leaf = next.value('pick')
  console.log(leaf?.id ?? null)
}
```

`load`가 끝나면 다음 순번에서 페이지가 반영된다. `waiting`이면 필요한 페이지를 확인하고, `unsatisfied`이면 채널과 조건, 예산을 확인한다. `searchLimit`이면 탐색 한도를 확인한다. 아직 답할 수 없는 상태와 교차 검사 결과가 `null`인 상황을 구분한다. 예제의 `deviceBytes: 0`은 CPU 관측에만 해당한다. 새 관측으로 `stream.replace`한 뒤 이전 결과를 재사용하지 않는다. 종료할 때 `finally`에서 `stream.close()`와 `read.release()`를 호출한다.

## COPPERBEND에서 화면으로 비교하기

`npm run build:copperbend`를 실행하고 Chrome에서 `artifacts/copperbend/index.html`을 연다. `8`을 누르고 `Space`로 출발한다. `V`를 누르면 시점과 시간이 고정된다. 다시 `V`를 눌러 같은 비탈에서 원경의 대표 포기와 지표 무늬가 빠진 자리를 확인한다. `I`에서 `farGrass`와 `grass`를 따로 바꾸면 원경 전환과 전체 식생 제거의 차이를 볼 수 있다.

- [수관 선택](../../../../examples/rendering/copperbend/forest.ts)에서 `eye`와 `projection`을 입력해 화면 크기에 맞는 표현을 고른다. `edgePx: 2`와 `estimated: true`는 이 데모가 허용한 추정 오차다. 충돌이나 개체 식별에 이 가정을 넘기지 않는다.
- [배치 선택](../../../../examples/rendering/copperbend/selection.ts)과 [제출](../../../../examples/rendering/copperbend/scene.ts)에서 `instancePage`와 `instanceBuffer`를 재사용하고 제출 후 캐시를 갱신하는 부분을 따라간다.
- [원경 풀](../../../../examples/rendering/copperbend/sward.ts)과 [검증 기록](../../../../docs/features/virtualized-representation/meadow.ko.md)에서 같은 군락의 경계가 유지되는지, 카메라를 움직일 때 무늬가 땅에 붙어 있는지 확인한다. [구현 범위](../../../../docs/features/virtualized-representation/implementation.ko.md)에서 지원하는 기능과 검증이 남은 항목을 구분한다.
