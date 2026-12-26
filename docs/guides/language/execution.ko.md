# 서로 다른 주기로 전투와 화면 실행하기

전투에서는 물리가 120 Hz, 판정이 60 Hz, AI가 10 Hz로 움직입니다. 화면은 카메라가 요청할 때마다 그립니다. 10 ms에 공격하면 첫 물리는 이미 끝났고 두 번째 물리가 끝날 때 첫 판정이 공격을 읽습니다. 화면을 연결하지 않아도 이 순서는 같습니다.

## 같은 기록으로 비교하기

저장소 루트에서 Node.js 24로 실행합니다. [전투](../../../examples/rendering/execution/battle.ts), [표시 그룹](../../../examples/rendering/execution/sky.ts), [결과 대조](../../../examples/rendering/execution/compare.ts)는 공개 진입점만 사용합니다. 화면 명령은 기록 장치에 제출하므로 브라우저나 GPU가 필요하지 않습니다.

```sh
npm run build:core
npm run sample:execution
npm run sample:execution -- sky
npm run sample:execution -- pause
```

기본 명령은 모든 조건을 확인합니다. 한 조건만 고르면 헤드리스 실행을 먼저 기준으로 삼아 각 월드의 모든 확정 시각, 상태와 사건을 비교합니다.

| 인자 | 확인하는 항목 |
| --- | --- |
| `headless` | 시간 간격을 바꾼 100 ms, 조기 종료, 저장·복원과 화면 없는 전투 |
| `sky`, `single`, `reverse` | 동쪽 월드의 두 카메라, 한 카메라, 두 카메라의 역순. 서쪽은 한 카메라로 유지 |
| `24`, `60`, `144`, `gap` | 초당 표시 횟수 변경과 시작부터 500 ms까지 표시 생략 |
| `fallback`, `pause` | 컴퓨트 없는 기록 장치와 시뮬레이션만 1초간 정지한 표시 |

## 기한과 입력을 선언하기

`everlight-engine/execution`의 `compileExecution(document, registry)`에 그룹과 실행 단위를 담은 데이터, 작업의 입출력과 효과를 설명하는 등록표를 전달합니다. 반환값은 `Result`입니다. 성공한 계획을 여러 번 열어도 실행 위치는 각 세션에 따로 남습니다. 직접 실행할 때는 `plan.open(bindings)`에 권한 확인, 작업 준비, 한 시각의 결과를 확정하거나 폐기하는 함수를 등록합니다. 월드에서는 `everlight-engine/worlds`의 `openExecutionWorld`가 이 부분을 담당합니다.

[실제 선언](../../../examples/rendering/execution/battle.ts)에서 `frequency(120)`은 원점에서 첫 8,333 µs가 지났을 때 실행됩니다. 같은 시각에 할 일이 겹치면 의존 순서에 따라 처리합니다. 기한 외에도 사건 `event`, 새 판 `change`, 외부 요청 `request`를 선언할 수 있습니다.

| 읽기 | 전투에서의 의미 |
| --- | --- |
| `same` | 지금 물리가 준비한 위치를 판정이 읽습니다. |
| `before` | 직전 판정에서 확정한 속도를 물리가 읽습니다. 첫 실행에는 지정한 초기값이 필요합니다. |
| `windowOf` | 지난 판정 뒤부터 이번 판정까지 들어온 모든 접촉과 공격을 순서대로 읽습니다. |
| `hold` | 표시 요청 시점에 허용한 범위에서 가장 최근에 게시한 묶음을 읽습니다. |

`world.advance({clock, seq, through, inputs})`의 `through`는 정수 µs로 표시한 절대 목표입니다. `inputs`에 사건의 발생 시각과 판을 함께 보냅니다. 다른 시계에서 읽을 때는 선언한 `maps`에 따라 생산자의 확정 시각과 게시 판을 `cuts`로 전달합니다. `Stamp`가 가리키는 값과 외부 효과는 소유자가 관리합니다. `Report.notices`에서 실행 이유, 읽은 판, 승인·실패와 경고를 구별합니다. `waiting`과 `pending`은 완료된 작업 수에 더하지 않습니다.

같은 요청을 재전송할 때는 `seq`와 입력을 유지합니다. `maxTurns`로 멈춘 요청은 남은 기회를 추가로 줄 수 있습니다. 여러 월드를 함께 진행할 때는 새 가상·실시간 월드와 정해 둔 입력 기록으로 `createExecutionScheduler`를 열 수 있습니다. 이 경로에서는 한 월드에 주어진 기회마다 같은 시각의 작업 한 묶음을 처리합니다. 직접 진행과 스케줄러 진행 중 하나를 선택합니다. 기존 게임은 기존 `post`·`step`을 그대로 사용합니다.

## 월드에서 화면으로 게시하기

1. 월드별로 `bindWorldOperation`을 열고 `read(commit)`에 확정본을 넘깁니다. 같은 판의 조회는 결과를 재사용합니다. 변경 표를 직접 연결하면 해당 확정본과 일치하는 표의 판 번호도 제공해야 합니다.
2. `@everlight/rendering/integration`의 `linkRendering`에 작성 문서, 등록된 호출, 양끝의 포트, 장치 역량을 줍니다. `open`으로 각 월드의 공급자를 연결합니다. `binding.publish`로 초기값부터 한 묶음씩 게시합니다. 격자가 실패하면 이전 묶음의 바람과 격자가 함께 유지됩니다. 직접 연결하는 격자는 미터 단위의 등간격 x·z 전 영역, 선형 보간, 경계 고정, 단일 채널 `r32float`를 사용합니다.
3. `binding.modules`를 렌더러에 연결하고 첫 게시본을 `pin`하여 뷰를 엽니다. `openPresentation`으로 그룹을 만듭니다. 매 프레임 `render`에 뷰 목록, 표시 시각과 간격(초), 월드의 `committedThrough`(µs), `seq`와 공유 예산을 함께 보냅니다. 한 뷰가 준비되는 동안 새 판이 도착해도 현재 프레임은 기존 판을 유지합니다.
4. 최초의 8 Hz 하늘은 예산 0에서도 완성합니다. 이후에는 한 프레임에 한 부분씩 진행합니다. 예제에서 여섯 프레임의 마지막 완성 번호는 1·1·1·1·5·5입니다. 제출 성공은 GPU가 작업을 모두 끝냈다는 뜻이 아닙니다.
5. 완료된 프레임에 같은 번호와 같은 입력을 다시 주면 추가 제출 없이 이전 결과를 받습니다. 카메라나 뷰별 예산을 바꿨다면 새 번호를 사용합니다. 이미 완료한 번호를 그대로 쓰면 `render.frameIdentity`가 반환됩니다.

장면 편집에는 `@everlight/rendering`의 `createSourceEditor`와 `compileSource`를 사용합니다. 호출 이름과 옵션은 `rendering.source`에 보존합니다. 전개 결과만 있는 예전 장면에서는 원래 옵션을 복원할 수 없습니다.

## 정지와 복원

`setPaused(true)` 동안 표시 시계는 진행해도 시뮬레이션 목표에는 멈춘 시간을 더하지 않습니다. 다시 시작한 뒤 `nextDue('sim')`으로 다음 기한을 확인합니다. 10,000 µs에서 멈췄다면 다음 기한은 16,667 µs입니다.

`snapshot()`은 저장할 상태의 스키마를 등록하고 준비 중인 작업이 없는 경우에 사용합니다. 스키마가 확정값을 다시 읽어도 같은 값이 나와야 합니다. 예를 들어 읽을 때마다 점수에 1을 더하는 변환이 있으면 저장과 복원에서 `world.unsupported`를 받습니다. 같은 계획과 월드 ID, 더 큰 세대 번호로 `openExecutionWorld`의 세 번째 인자에 저장본을 넘깁니다. 외부 프로세서, 스케줄러의 순회 상태와 GPU 이력은 이 저장본에 들어가지 않습니다. 확정 구독을 해제하고 표시 그룹, 뷰와 렌더러, 공급자, 월드 순으로 닫습니다.

[공동 진행 기록](../../features/execution/progress.ko.md#ultra-03) · [실행 계약](../../features/execution/contract.ko.md) · [GPU 멈춤 기록](../../features/rendering/v1/progress.ko.md#gpu-멈춤)
