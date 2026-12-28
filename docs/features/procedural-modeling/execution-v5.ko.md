# Procedural Modeling v5 · TALUS 선언 파일 편집과 03 통합 검증

2026-12-28 · `main` `9f386c7b`에서 분리한 `feat/procedural-modeling-v5` · [설계](architecture-v5.ko.md) · [공통 계약](contract-v5.ko.md) · [인수 시험](acceptance-v5.ko.md)

**차량의 제작 정보는 [프로젝트 원본](../../../examples/procedural-modeling/pickup/talus/project.yaml)과 13개 모듈에 있다.** [단일 전달본](../../../examples/procedural-modeling/pickup/talus.model.json)은 원문·경로·잠금표를 포함하는 289,610바이트의 JSON이다. 26개 그룹과 17개 치수, 프리셋 세 개를 함께 전달한다. 메시를 미리 구워 넣지 않는다. 동일한 선언에서 기존 형상을 재현하는 것이 이번 통합 목표다.

## 직접 확인하기

1. 저장소 루트에서 `npm run play:pickup` 후 [예제 앱](http://127.0.0.1:4178/)을 연다. 에디터는 `npm --prefix packages/editor run dev` 후 [프로젝트 목록](http://127.0.0.1:5743/?project=open)에서 **TALUS 픽업트럭**을 연다. 오프라인 실행은 `npm run pack:pickup`으로 만든 `artifacts/pickup/standalone/Pickup.html`을 사용한다.
2. **측면**에서 오른쪽 뒷바퀴의 고무를 선택한다. **적재함 길이**를 1,580 mm에서 2,080 mm로 끈다. 전륜은 고정되고 후륜이 뒤로 500 mm 이동한다. 놓은 뒤 한 번 되돌리면 시작 길이로 복귀한다.
3. 에디터에서 인스펙터의 파일명을 펼치면 출력 선언 `tyre.json`, 반복 키, 호출부 `project.yaml`, 휠 조립 함수 `runninggear.json`과 연동 치수를 볼 수 있다. 두 호스트에서 **원본 → 트레드 수**를 누르고 선택한 `56`을 `48`로 바꿔 **검사 후 적용**을 누른다. 한 바퀴의 블록은 7열 × 48구간으로 줄어든다. **실행 취소** 한 번에 모듈과 잠금표를 함께 복원한다.
4. **JSON 파일 저장**으로 새 파일을 받고 다른 호스트에서 **JSON 파일 열기**로 읽는다. **저장**은 현재 브라우저의 `everlight.pickup.project.1` 키에만 쓴다. 구형 `modeling.source@1`은 사용자가 `6493ad43` 대응 템플릿을 선택한 경우 17개 치수를 옮긴다. 옛 파일과 기존 키는 유지한다.

[![에디터에서 후륜의 원본 위치 추적](verification/v5/integration/to-editor-rear-tyre.png)](verification/v5/integration/to-editor-rear-tyre.png)

[트레드 소스 편집 화면](verification/v5/integration/to-app-source.png) · [적재함 1,580 mm](verification/v5/integration/editor-webgl2-before.png) · [2,080 mm](verification/v5/integration/editor-webgl2-after.png)

## 엔진에 연결한 경계

| 단계 | 구현 | 실행 경로 |
| --- | --- | --- |
| P0 | [원본과 패키지](../../../packages/engine/src/modeling/project-source.ts) · [스키마](../../../packages/engine/src/modeling/project-schema.ts) | `readModelProject`가 승인된 파일 집합의 UTF-8 크기, 경로, 잠금과 의존 그래프를 검사한다. `packModelProject`가 정렬한 단일 파일에서도 행·열을 보존한다. 기존 `modeling.source` 경로는 유지한다. |
| P1 | [치수·범위](../../../examples/procedural-modeling/pickup/talus/design.json) · [바닥](../../../examples/procedural-modeling/pickup/talus/project.yaml#L195) · [타이어](../../../examples/procedural-modeling/pickup/talus/tyre.json) | `compileModelProject`가 Operation과 Collection에 의존하는 치수·단면·반복을 연결한다. 바닥은 `workshop@4`의 기존 솔리드로 평가한다. |
| P2 | [조립 계획](../../../packages/engine/src/modeling/project-plan.ts) · [형상 출력](../../../packages/engine/src/modeling/project-output.ts) | 중첩 배치와 반사, 마감별 원형 공유, 표본 함수, 공용 CPU 분할과 병합, 삼각형별 출처를 유지한다. 마감·스튜디오·카메라는 기존 호스트가 담당한다. |
| P3 | [프로젝트 문서](../../../packages/engine/src/modeling/project-document.ts) · [공용 발행](../../../packages/engine/src/modeling/publication-channel.ts) | `openModelProject`가 Execution에서 후보 하나를 확정한다. 입력·모듈·조립·캐시·이력을 함께 전환한다. 표시 확인과 저장 영수증은 별도로 추적한다. |
| P4 | [에디터와 앱](../../../examples/procedural-modeling/pickup/project.tsx) · [CLI](../../../packages/cli/src/model-project.ts) · [이관](../../../examples/procedural-modeling/pickup/migration.ts) | 두 호스트가 같은 문서와 기본 패키지를 사용한다. CLI의 `inspect model`, `edit model`, `pack model`도 같은 연결기와 문서를 사용한다. |

### 함수 표현 범위

02의 단위가 있는 [수식](../../../packages/engine/src/modeling/project-formula.ts)과 [순서 있는 emit](../../../packages/engine/src/modeling/project-emit.ts)을 지원한다. TALUS의 제작 모듈에는 두 경로를 추가로 사용했다.

- `result.operation`은 [기존 Operation 문서](../../../packages/engine/src/modeling/project-operation.ts)다. `design.layout`과 `tyre.blocks`가 여기에 해당한다. 순수 연산과 선언된 입력만 허용하고 반복 크기를 검사한다.
- [`result.compose`](../../../packages/engine/src/modeling/project-functions.ts)는 함수 인자를 받는 곡면·단면을 표현하는 제한된 배열 문법이다. `$name`은 지역 값이나 모듈 함수다. `let`, `fn`, `call`은 어휘 범위와 호출을, `each`, `parts`, `make`는 출력 순서를 나타낸다. 위치 인자가 여럿이면 `parameters`에 순서를 명시한다. `inputs` 사전의 키 순서를 바꿔도 결과가 같다. 예를 들어 [공용 보간식](../../../examples/procedural-modeling/pickup/talus/common.json)의 본문은 `["+", "$x", ["*", ["-", "$y", "$x"], "$t"]]`이다.
- 이 배열 경로는 기존 수치·벡터 커널과 CPU 분할 함수를 미리 연결한다. 일반 Operation 문서로 변환되는 범위는 `operation`과 수식 경로다. 02에서 공개 모듈 함수로 계획했던 `pad`, `panel`, `spin`, `pads`는 이 경로에서 mm 기반 출력 어댑터로 구현했다. 일부 값·역할·비용 검사는 평가 때 수행한다. 편집기는 이 구문 전체에 대한 정적 타입 추론을 제공하지 않는다. 원본에서 JavaScript를 실행하거나 호스트 함수를 가져올 수 없다.

## 검증 기록

| 항목 | 기대값과 관찰 |
| --- | --- |
| 기준과 격리 | `6493ad43`의 코드와 `1f63d1ad`의 기준기를 별도 트리에서 실행했다. [고정 지문](verification/v5/baseline.json)과 일치한다. 후보 플레이어의 번들 입력에 `examples/` 또는 TALUS 파일이 없음을 검사했다. 단일 파일 재생이 끝난 뒤 원본 폴더를 추가한다. |
| 원본과 전달본 | 세 프리셋 × 두 품질 × 전체·앞문·와이퍼·휠의 지문 24개가 각각 일치했다. 39개 입력 × 두 품질의 78건에서 배치·마감·공유·표시 키와 속성·인덱스 순서 및 바이트가 일치했다. 법선·UV·인덱스를 따로 바꿔 지문 차이를 검출했다. |
| 조립 | 모든 기본 프리셋에서 26그룹, 107메시(공유 59), 198배치, 21마감. 고유/배치 삼각형은 미리보기 51,404/110,914, 상세 155,112/286,100이다. |
| [부분 재평가](../../../examples/procedural-modeling/pickup/project-cache.test.ts) | 기존 메시를 유지한 배치 수와 그중 이동한 수는 적재함 183/63, 림 146/0, 타이어 폭 127/0, 크라운 124/0이다. 빈 세션 결과와 일치했다. 마지막 그룹 오류와 바닥 검사 거절 후에도 리비전은 0 → 0 → 0이다. |
| [앞유리와 와이퍼](../../../examples/procedural-modeling/pickup/project-wipers.test.ts) | 앞유리 계수를 21 → 23 mm로 변경하고 다시 열었다. 시작점 Y는 2 mm 올라가고 뒷유리와 차대는 유지됐다. 기준과 편집본 각각 684단면에서 최대 오차는 0.427 mm와 0.434 mm였다. 양쪽 모두 외측이며 기준은 1.5 mm 미만이다. |
| [실제 편집](../../../examples/procedural-modeling/pickup/exercise.ts) | Apple M1 Max, Chrome 159.0.8154.113. 에디터와 예제 앱 각각 WebGL 2·WebGPU, 로컬 단일 HTML은 오프라인 WebGL 2로 확인했다. 17개 제어, 실제 드래그, 상세 복귀, 실행 취소·재실행, 1,820 mm 저장·재열기와 모바일 폭을 통과했다. |
| [양방향 교환](../../../examples/procedural-modeling/pickup/exchange.ts) | 에디터 → 앱 → CLI → 에디터와 에디터 → CLI → 앱 → 에디터를 실제 다운로드로 시험했다. CLI는 1,910 mm를 적용했다. 앱은 56 → 48, 에디터는 48 → 56을 적용하고 파일에서 공유 원형 1개, 배치 4곳, 블록 392 ↔ 336을 확인했다. |
| 빌드와 회귀 | Node 24.18.0에서 엔진·CLI·에디터·예제 타입 검사와 빌드, 단일 HTML 생성 및 관련 CPU 시험 348건이 통과했다. 엔진 함수 목록 생성 시 기존 `@everlight/compose#aggregation` 내보내기 경고가 남았다. |

### 무광과 기존 스튜디오

[전면](verification/v5/integration/views-head.png) · [전방 ¾](verification/v5/integration/views-front.png) · [측면](verification/v5/integration/views-side.png) · [후방 ¾](verification/v5/integration/views-rear.png) · [후면](verification/v5/integration/views-tail.png) · [휠](verification/v5/integration/views-wheel.png) · [필러](verification/v5/integration/views-pillar.png) · [적재함](verification/v5/integration/views-bed.png) · [위쪽](verification/v5/integration/views-box.png) · [와이퍼](verification/v5/integration/views-wiper.png) · [기존 마감](verification/v5/integration/views-rear-paint.png)

[실기 원자료](verification/v5/integration/reports.json)에 브라우저·장치·각 실행 시점의 HEAD·빌드 파일별 해시·출력 상태가 있다. UI 세 배포본은 `9a996f5e`에서 빌드했다. 검증 도중 추가한 시험과 문서 때문에 실행 HEAD는 달라진다. 동일 호스트의 빌드 해시는 서로 일치한다. 검토 장면은 1,440 × 810, 각 32표본이다. 종료 시 해당 장면에서 추적한 핸들과 살아 있는 할당은 0개였다.

장치 사전 확인에서 다른 GPU 작업을 감지해 브라우저를 열지 않았다. 사용자가 단독 실행 확인 후 재개를 선택한 뒤 잠금과 프로세스가 모두 비어 있을 때 진행했다. 별도로 중간 빌드의 단일 HTML에서 첫 화면 표시 후 테일게이트 선택에 실패했다. 그룹 경로의 첫 토큰을 해석하는 코드를 확인하고 [실제 표시 면 회귀](../../../examples/procedural-modeling/pickup/project-functions.test.ts)를 추가했다. 동일 판으로 세 배포본을 다시 만들고 위 다섯 조합에서 확인했다.

## 재현 방법

```sh
P=examples/procedural-modeling/pickup
V=docs/features/procedural-modeling/verification/v5
npm run build:core
npm --prefix packages/cli run build
npm --prefix packages/cli run check
npm --prefix packages/editor run check
node_modules/.bin/tsc --noEmit -p examples/procedural-modeling
npm run build:pickup
npm --prefix packages/editor run build
npm run pack:pickup
node artifacts/cli/dist/everlight.mjs inspect model --project "$PWD/$P" -f talus.model.json --part wheel_rubberRearR --json
REF=$(mktemp)
sh "$V/reference.sh" > "$REF"
sh "$V/offline.sh" "$(tail -1 "$REF")"
node --import tsx "$V/evidence.mts"
```

[회귀 명령과 장치 실행 순서](verification/v5/integration.ko.md)에 CPU 시험 범위와 브라우저별 인자를 기록했다.

## 검증 범위와 다음 단계

- 선택 폴더는 연결된 파일 집합을 읽는다. 현재 ProjectHost에는 여러 원본을 한 번에 교체하는 기능이 없어 편집 결과를 단일 전달본으로 저장한다. CLI는 같은 잠금 규약을 지키는 쓰기 사이에서 의존 파일 판을 확인한다. 임의의 외부 프로세스와 경합하는 다중 파일 트랜잭션은 보장하지 않는다.
- 개별 한도와 후보 거절·캐시 재사용을 시험했다. 모든 생성기에서 물리 할당이 발생하기 직전까지 계측한 것은 아니다. 실제 디스크 부족·전원 중단·물리 장치 소실을 강제로 일으킨 시험은 수행하지 않았다. 모든 CAD 간섭과 모든 모델 프로젝트 문법 조합에 대한 검증도 남아 있다.
- 03에서 실기 회귀를 확인한 범위는 이 픽업과 위 장치다. 광학 설정과 기존 조형은 유지했다. 이후 [04 실기 비교](performance-v5.ko.md)에서 48회 기준선과 변경안 3개의 실측, 자원 반납, 관찰자 평가를 기록했다. 최종 지연 기준은 19/24회 통과했다. 장시간 누적 검사와 05 별도 환경 검증은 미실행이다.
