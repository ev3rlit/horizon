# Graphics v2 · 01 Ultra 공용 렌더링 실행 전체 시스템 분석

2026-12-27 · **01 분석 완료** · [후속 02 통합 설계](execution-contract.ko.md) · [구현 범위](execution-proposal.ko.md) · [인수 시험 제안](execution-validation.ko.md) · [Graphics v2](README.md)

**가장 먼저 바로잡을 것은 이미 계산한 깊이와 월드 상태를 언제 믿을 수 있는가이다.** 기존 엔진에는 패스 재사용, 가림 판정, 부분 전송과 시간축 이력이 있다. 각각 판단하는 단위가 달라 한 객체의 변화가 전체 장면 검사로 번지고, 카메라용 작업을 줄여도 그림자나 체적광의 표본은 그대로 남는다. 기존 선언을 유지하고 **어느 입력이 바뀌었는지, 누가 어느 범위를 읽는지, 어떤 결과가 아직 유효한지**를 같은 실행 계획에서 다루는 방향이 적합하다.

FHD 1920×1080과 4K UHD 3840×2160 모두 **내부와 출력 1:1**을 전제로 분석했다. AA·기하 오차·재질·광원·효과·표본 품질을 고정한다. 여기까지는 구현에 앞선 소스 조사, 반례 재현, 저장 자료 재계산과 기록 장치 시험이다. 실행 방식과 수치 기준은 [02 판정표](execution-acceptance.ko.md)에 정리했다. 새 구현과 실제 장치의 화질·비용 판정은 남아 있다.

## 먼저 확인할 결과

| 확인한 사실 | 구현 방향에 미치는 영향 |
| --- | --- |
| [64개 합성 중 12개](execution-analysis-visibility.ko.md#depth)에서 앞 단계가 쓴 깊이를 뒤에서 다시 지우는 명령이 나왔다. 모든 조합이 `checkFrame`을 통과했다. | 가림 판정을 전 장면에 켜기 전에 실제 실행되는 첫 깊이 작성자와 후속 보존 규칙을 맞춘다. 실기에서 픽셀이 얼마나 손상되는지는 아직 모른다. |
| [1만 개 중 한 객체 이동](execution-analysis-runtime.ko.md#sync)에서 검증과 패킹이 인스턴스 배열을 각각 2만 회 읽었다. 인스턴스 전송 요청은 192 B 한 건이었다. 원본을 되감은 하위 API 조합에서는 다른 두 상태의 판본 합이 같아 이전 위치가 남았다. | 업로드 생략과 변경 발견을 분리한다. 원본과 게시 판을 추적하고 변경 이력이 끊기면 같은 시점의 전체 입력과 대조한다. |
| [주행 1,200프레임](execution-analysis-native.ko.md#road)에서 조합마다 기상 지도는 300장, 구름 그림자는 40장에서 실행됐다. 갤러리 D01의 기상 주기 옵션은 `main`에서 거부된다. | 기존 갱신 주기와 공간 캐시의 역할을 나눈다. 하늘 전체를 고정하면 바람과 그림자의 반응도 바뀐다. |
| [D08의 4K 저장소](execution-analysis-native.ko.md#scenes)는 기본 첫 장에서 1,388.17 MiB다. [기존 FHD 진단](execution-analysis-evidence.ko.md#gallery)의 평균 GPU 32.37ms와 이름별 구간 합 739.88ms는 서로 다른 값이다. | 캐시의 추가 메모리, 판정 비용과 실제 장치 구간을 함께 계산한다. 두 숫자는 서로 다른 실행에서 나왔으며 4K 성능 예측에 쓰지 않는다. |

<a id="trace"></a>
## 1. 열 가지 문제를 실제 실행 지점에 연결하기

번호와 기술 조합은 [제안서](execution-proposal.ko.md#problems)를 따른다. 행별 링크에 호출 코드, 재현 조건, 재사용 범위와 반례를 뒀다. 마지막 열은 구현 후 원래 결과와 비교할 조건이다.

| 문제 | 공용 기술 | 현재 비용이 생기는 지점 → 확장할 연산 | 놓치면 안 되는 결과 |
| --- | --- | --- | --- |
| [01 절차 재질](execution-analysis-surface.ko.md#surface) | T1 T2 T3 T4 T5 T7 | D08의 색만 다른 변형에도 같은 노이즈 호출이 남는다. 순수 격자·시드와 왜곡·보간·시선별 필터를 분리해 필요한 주소만 저장한다. | 같은 점에 접근할 때 주름과 반사 폭이 표본 폭에 맞게 달라진다. |
| [02 체적광과 그림자](execution-analysis-surface.ko.md#volume) | T1 T2 T3 T5 T7 | D01·04·19·20의 안개 적분 안에서 그림자를 조회한다. 매질 경계와 그림자 깊이 상한으로 기여가 확정된 구간만 생략한다. | 빈 구간 뒤의 표본 위치·가중치, 얇은 빛줄기, 역광·투과율이 같다. |
| [03 면광원](execution-analysis-surface.ko.md#light) | T1 T2 T4 T5 T7 | D05의 광원 목록에서 표면마다 반복되는 LTC 좌표 변환과 광원별 다각형 적분을 나눈다. | 세 광원과 평가 순서, 코트·투과층·반사 띠를 유지한다. |
| [04 월드 동기화](execution-analysis-runtime.ko.md#sync) | T1 T3 T6 T7 | D09·19·20의 배열 재생성부터 검증·슬롯·패킹까지 변경 ID와 역참조를 전달한다. | 정지 첫 장의 모션, 삭제 후 재사용, 잘못된 참조, 되감기에서 전체 재구축과 일치한다. |
| [05 캐시 정책](execution-analysis-runtime.ko.md#shared) | T1 T2 T3 T6 T7 | [기상장](execution-analysis-surface.ko.md#cloud)·반사·그림자의 공유 범위와 화면 이력을 나눈다. 보관된 값마다 입력 판·영역·생성 완료와 마지막 사용을 기록한다. | D04에서 A만 컷해도 B의 이력이 유지되고, D06의 문을 열면 반사가 바뀐다. |
| [06 해상도 비용](execution-analysis-native.ko.md#cost) | T2 T3 T4 T5 T7 | 원본 화면 크기를 유지한 채 작업별 타일·깊이 구간을 분류한다. 하늘에는 지면 재질을, 기여가 없는 광원에는 해당 적분을 배정하지 않는다. | D07 철망, 새로 드러난 배경과 수면 반사에 누락·잔상·확대가 없다. |
| [07 가시성과 LOD](execution-analysis-visibility.ko.md#demand) | T1 T2 T3 T5 T6 T7 | 일반 메시·지형·가상 페이지의 경계를 소비자별로 투영한다. 이전 깊이로 보류한 후보를 현재 깊이로 재검사한다. | 카메라 밖 그림자와 프로브에는 필요한 객체가 남고, 요청을 합쳐도 뷰별 선택 오차는 독립이다. |
| [08 전용 래스터](execution-analysis-visibility.ko.md#sparse) | T2 T3 T5 T7 | D01의 전 화면 초기화·복원과 유효 면적 간 차이를 줄인다. 활성 타일과 소유자 세대를 사용하고 밀집 시 전체 경로와 비교한다. | 근평면·동깊이·미분 이웃과 경로 전환에서 이전 소유자나 빈틈이 없다. |
| [09 Passage](execution-analysis-visibility.ko.md#passage) | T1 T2 T3 T4 T5 T6 T7 | 지형·돌문·바이크의 교차 후보와 스킨 형상의 표면을 공용 깊이·물성·이전 위치로 합성한다. | 반사 광선의 독립 구간, 여행자의 관절 모션과 셔터·노출 순서를 유지한다. |
| [10 관측](execution-analysis-runtime.ko.md#timing) | T1 T2 T3 T4 T5 T6 T7 | 제출·뷰·세대를 선언과 연결한다. 겹치는 장치 구간은 같은 시계에서 합집합으로 집계하고 누락률을 보인다. | D04 두 뷰, 지연 응답과 장치 교체에서 중복 귀속이 없고 HUD를 저장 표본으로 재계산할 수 있다. |

<a id="join"></a>
## 2. 기존 함수 합성으로 일곱 기술을 연결하는 방법

### 제작자가 쓰는 선언을 보존한다

현재 동작을 확인하기 좋은 예는 [Rally 07의 합성 시험](verification/composition.probe.mts#L28)이다. `render.define`으로 원래 문서에 주변광 가림과 반사 프로브를 더하고, `render.remove`로 기존 복원·톤 변환 작성자를 제거한 뒤 시간축 처리와 색 변환을 넣는다. 이렇게 얻은 문서는 다음 `define`의 입력이 된다. 교체 없이 작성자를 하나 더 붙이면 `render.ambiguousOrder`, 프로브 호스트가 빠지면 `render.missingInput`이 난다. 두 실행 경로에서 관련 시험 10건을 재현했다.

같은 원칙을 실행 최적화에도 적용한다. 입력 선언, 편집 가능한 출처, 장치별 계획, 프레임의 유효 상태를 따로 둔다. 광원과 표면을 교체한 뒤에도 실행 계획을 다시 유도할 수 있다. 제작자는 어느 데모에서 몇 번째 프레임마다 캐시를 지울지 지정할 필요가 없다.

- **선언 진입점** · 직렬화한 호출은 [expandSource](../../../../packages/rendering/src/ir/source.ts#L105)와 [compileSource](../../../../packages/rendering/src/ir/source.ts#L188)의 원본 경로·바인딩·계약을 유지한다. 함수로 합친 완전한 지연 렌더링 문서는 [checkFrame](../../../../packages/rendering/src/features/frame/check.ts#L145)을 거친다. 단독 재질이나 Passage의 독립 출력 문서에 완전한 지연 프레임을 강제하지 않는다.
- **공통 의미** · [재합성 가능한 Document](../../../../packages/rendering/src/ir/compose.ts#L130)의 읽기·쓰기·수명에 영역과 의존성을 결합한다. 제작자가 제공한 공간·단위·출력 의미와 컴파일러가 증명한 공유 가능 범위를 구분한다. 증명하지 못한 의존성은 전체 입력을 읽는 것으로 본다. 새 최적화가 사용자 선언의 자원 ID, 출력 작성자와 효과 순서를 바꾸지 않게 한다.
- **실행 경계** · 현재 [계획과 저장소 배치](../../../../packages/rendering/src/compile/plan.ts#L924), [스케줄](../../../../packages/rendering/src/compile/schedule.ts#L82), [뷰의 승인](../../../../packages/rendering/src/host/view.ts#L1016)을 이어 쓴다. 구조가 달라지면 계획을 다시 검토하고, 값이나 카메라만 변하면 그 계획에서 필요한 작업을 다시 고른다. 월드 셀의 [게임 스트리밍](../../../../packages/engine/src/streaming/index.ts#L22)과 화면 페이지의 퇴거는 수명과 효과가 다르다. 카메라에 안 보인다고 ECS 셀의 시계를 멈추지 않는다.

### 어떤 데이터가 다음 함수로 넘어가나

아래는 구현 후보를 비교하기 위한 데이터 흐름이다. 표의 연산명과 자료 구성은 공개 API가 아니다.

```mermaid
flowchart TD
  D["합성한 장면 문서"] --> F["T4 재질 식과 표본 의존성"]
  D --> G["T1 입력과 출력의 관계"]
  F --> G
  W["월드의 이전 판과 현재 판"] --> S["T6 바뀐 객체와 경계"]
  S --> G
  S --> V["T2 소비자별 가시 범위"]
  C["카메라 · 광원 · 반사"] --> V
  G -->|무효 범위| H["T3 필요한 결과 중 유효한 부분 확인"]
  V -->|읽을 범위| H
  H -->|계산할 영역과 재사용할 결과| Q["T5 장치별 실행 목록"]
  Q -->|조기 깊이로 보류 목록 재검사| V
  Q --> O["표면 · 조명 · 대기 · 원본 출력"]
  G -.-> P["T7 선언부터 제출과 장치 완료까지 추적"]
  H -.-> P
  Q -.-> P
  O -.-> P
```

| 기술 | 기존 출발점 | 합성 후 다음 단계에 넘길 값 | 사용할 수 없을 때 |
| --- | --- | --- | --- |
| **T1 의존 그래프와 증분 계산** | [계획의 읽기·쓰기 사실](../../../../packages/rendering/src/compile/facts.ts#L43), `frameDemand`, `onDemand` | 간선마다 변경을 출력으로 보내는 범위와 수요를 입력으로 돌리는 범위. 직접 변경·이웃 반경·판본·효과를 남긴다. | 부분 유효성을 가정하지 않고 전체 영향 범위를 전파한다. |
| **T2 통합 가시성** | [두 단계 가림](../../../../packages/rendering/src/features/geometry/occlusion.ts#L35), 지형 패치와 갤러리의 가상 계층 | 소비자별 물체·클러스터·화면 구간·필요 페이지 및 보류·재검사 사유. 깊이를 쓰기 전후로 판정을 나눈다. | 의심스러운 경계는 포함한다. 확인된 차폐만 제외한다. |
| **T3 공간·시간 캐시** | [필드 격자·경계·필터](../../../../packages/engine/src/field/index.ts#L62), [공유 범위](../../../../packages/rendering/src/host/shared.ts#L45), 이력과 상주 페이지 | 공간·연산·자산·입력 판 및 표본 조건이 같은 완료 영역, 누락 범위, 읽기 종료 전 보호할 저장소. | 첫 접근·퇴거·세대 변경 때 직접 평가한다. 미완성 페이지를 적중으로 세지 않는다. |
| **T4 재질 그래프 최적화** | [재질 식 생성과 중복 제거](../../../../packages/rendering/src/features/material/node.ts#L134), 법선·분산 필터 | 불변 격자, 같은 표본의 공통식, 픽셀별로 남겨 둘 식과 필요한 이웃. 동일한 물성 함수를 여러 실행 방식으로 전개한다. | 시점·분기·미분을 알 수 없는 사용자 함수는 원래 위치에서 평가한다. |
| **T5 GPU 작업 스케줄링** | [간접 실행](../../../../packages/rendering/src/ir/types.ts#L301), 기존 래스터 패스, 갤러리 GPU 순회 | 활성 목록·영역·경로와 읽기 순서. WebGPU의 압축 목록·간접 실행과 WebGL 2의 호스트 목록·래스터를 같은 수요에서 만든다. | 목록 초과·밀집·미지원 경로는 유효한 전체 작업으로 돌아간다. 결과를 보존할 수 없으면 미지원이다. |
| **T6 증분 장면 동기화** | [행 변경](../../../../packages/engine/src/composition/change-set.ts#L5), [장면 추출](../../../../packages/rendering/src/integration/presentation.ts#L19), `ScenePack` | 승인된 이전 판과 일치하는 변경 ID·이전/현재 경계·역참조·슬롯 세대·전송 구간. T1과 T2가 같이 읽는다. | 계보가 다르거나 변경을 유실하면 해당 시점의 전체 입력으로 재구축한다. 없으면 거부한다. |
| **T7 렌더링 관측** | [실행 보고서](../../../../packages/rendering/src/host/report.ts), [제출별 시간 대조](../../../../examples/rendering/execution/measure/timing.ts#L16) | 선언 출처 → 계획 → 월드 판 → 소비자·영역 → 실행·생략 사유 → 제출과 회수. HUD와 검산기가 같은 기록을 읽는다. | 응답 지연·중복·취소와 미지원은 분리한다. 결측을 0ms로 바꾸지 않는다. |

### 한 프레임 안에서의 순서와 순환 의존성

1. **준비** · T4가 제공한 식의 의존성과 T1의 그래프는 구조가 같으면 유지한다. T6가 같은 커밋의 변경을 검사하고 T1이 낡은 영역을 표시한다. 화면에 보이지 않는 타일도 이 표시를 유지한다.
2. **초기 수요** · 표시·반사·그림자와 외부 효과에서 역방향으로 필요한 입력을 구한다. T2가 보수적인 경계와 유효한 이전 깊이로 조기 후보를 만든다. 현재 깊이를 만들 작업을 아직 없는 현재 깊이로 제외할 수 없다.
3. **세부 수요** · T5가 조기 깊이를 작성한 뒤 T2가 보류 목록을 재검사한다. 최종 불투명 깊이가 정해지면 표면·광원·안개에 서로 다른 수요 범위를 준다. 투명체·반사·하늘·새로 드러난 픽셀은 각자 필요한 구간을 갖는다.
4. **저장과 실행** · 각 생산자에서 `필요한 영역 − 유효한 완료 영역`을 계산한다. T3가 결과를 공유하고 T5가 직접 계산·부분 실행·전체 실행을 고른다. 이 연산을 조기 깊이 생산자에도 적용한다. 해당 프레임의 입력으로 확정할 수 없는 지연 피드백은 이후 선택의 힌트로만 쓴다.
5. **공개** · 취소·거부된 결과는 설치하지 않는다. 이미 제출된 공유 작업과 개별 뷰를 구분해 이력 전환, 페이지 요청, 장치 결과 읽기와 외부 쓰기가 두 번 일어나지 않게 한다. T7은 모든 단계에서 선택 근거를 수집한다. GPU 완료와 계측 회수는 서로 다른 시점이다.

**합성의 작은 반례.** 128×128 월드 격자를 한 축 64칸인 페이지로 나누고, 수분은 한 칸 반경의 필터를 거친다고 가정한다. (63,63) 한 칸을 편집하면 출력 영향은 양 축 62–64의 9칸으로 네 페이지에 걸친다. 카메라 A가 왼쪽 위만 보고 반사 B가 오른쪽 위만 읽는다면 필요한 출력은 4+2칸이다. 페이지 전체가 계산 단위라면 두 페이지까지 넓히는 비용도 기록한다. 나머지 3칸은 무효로 남겨 뒤돌 때 먼저 채운다. 필터가 읽는 입력 이웃은 별도로 포함한다. 수분에 의존하지 않는 암석 시드는 네 페이지 모두 유지한다. 페이지 키에 월드 전체의 수정 번호만 넣거나 편집한 한 페이지만 지우면 각각 과잉 갱신과 경계 오류가 생긴다.

<a id="revisions"></a>
## 3. 통합할 소스 판과 실제 사용 범위

| 기준 | 확인 범위 | 통합 시 보존할 것 |
| --- | --- | --- |
| `main a5979b3c` | 현재 패키지, 주행 장면, 최신 Passage, 기존 Rally 07 설계와 시험. 제안 당시 `a8c5c8fb` 이후 해당 렌더링 소스 차이는 없다. | 공용 프레임과 독립 출력의 두 경로, 스킨 여행자, 기존 공개 호출과 오류 |
| `feat/graphics-v1-demos 44408579` | 공통 조상 `1c97eef3`. D01–D20 목록, HUD, 가상화 저장·선택·계층·피드백·전용 래스터와 기상 옵션이 이 판에 있다. | `packages/rendering/src/virtual`뿐 아니라 `host`·`scene`·`features/geometry`와 기상 스키마, 게임 쪽 적용 경로를 함께 확인한다. 이전 Passage로 최신 동작을 덮지 않는다. |
| `feat/graphics-v2-modeling-v4 99cdb8cd` | 공통 조상 `9c1b89ac`. `docs/features/graphics/v2/progress.ko.md`의 Rally 07 P0–P4 기록과 미완료 조건은 별도다. 이 비교에서 `packages/rendering/src`는 main과 차이가 없다. | [기존 광학·형상 계약](contract.ko.md)과 원래 촬영·예산을 지킨다. 동일한 형상·광학 판에서 공용 실행만 바꿔 대조한다. |

갤러리의 `studio/`는 장면 구성 파일 경로다. 공용 기능의 근거는 패키지 소스와 실제 소비자의 호출로 확인했다. 이 분석에서 브랜치를 병합하거나 장면의 실행 코드를 바꾸지 않았다.

```sh
git diff --name-status a5979b3c 44408579 -- packages/rendering/src examples/passage
git diff --stat a5979b3c 99cdb8cd -- packages/rendering/src
git show 44408579:examples/rendering/demos/player.ts
git show 99cdb8cd:docs/features/graphics/v2/progress.ko.md
```

## 4. 재현 결과와 02에서 결정할 사항

아래 기존 시험은 Node.js 24.18.0에서 **main 148건, 갤러리 6건 모두 통과**했다. 하위 문서에 나온 동일 시험을 포함한 수다. [조합 반례](execution-analysis-visibility.ko.md#reproduce), [원본 격자 실험](execution-analysis-native.ko.md#reproduce), [보관한 진단 표본 재계산](execution-analysis-evidence.ko.md)은 별도로 수행했다. 통과한 기존 시험에는 새로 드러난 깊이와 되감기 반례를 방지하는 보장이 없다.

```sh
node --import tsx --test --test-reporter=tap --test-concurrency=1 \
  packages/rendering/tests/{schedule,scene-pack,group,submission-timing,material,lighting,shadow-bounds,sky-lighting,cloud,frame-contract,graphics-final-frame-ground,geometry}.test.ts \
  examples/rendering/execution/measure/timing.test.ts docs/features/graphics/v2/verification/composition.probe.mts
(cd .worktrees/graphics-v1-demos && EVERLIGHT_RASTER_GPU=0 EVERLIGHT_HIERARCHY_GPU=0 node --import tsx --test --test-reporter=tap --test-concurrency=1 packages/rendering/tests/{gpu-hierarchy,virtual-raster}.test.ts)
```

[개발 모드](../../../../rules/development-mode/README.md)와 [통합 순서 E0–E4 및 완료·중단 조건](execution-validation.ko.md)을 유지한다. 02 Max에서 다음 선택을 하나의 계약으로 정리해야 한다.

1. **E0** — 기준 소스와 장치, 고정 시간표·촬영·입력, D04 두 뷰와 D13 화면비, 시간 구간의 결측 처리와 반복 편차를 확정한다. FHD·4K 각각 두 API에서 기준 장면 자체의 오류를 별도 기록한다.
2. **E1** — 깊이 보존을 단계 간 관계로 추론할지 명시할지, 월드 판의 계보와 단절을 어떤 자료로 전할지 정한다. 변경 기록이 있는 입력과 통째로 주어진 입력 모두 지원한다.
3. **E2** — 영역 선언과 자동 유도의 경계, 일치해야 하는 표본 조건, 캐시별 상주·퇴거 예산, 타일 목록의 손익 전환과 포화 대처를 정한다. 원본과 동등함이 입증되지 않은 보간·재투영은 분리한다.
4. **E3–E4** — 일반·가상 형상 및 혼합 표면을 합칠 때 읽기 전용 깊이 복사와 중간 적중 저장의 비용을 대조한다. 실루엣·반사·노출·가림 해제와 최악 프레임, 실제 수행량과 비용의 판정 기준을 후보를 보기 전에 정한다.

01의 결론은 열 가지 모두를 공용 엔진 범위에 유지하는 것이다. 장면 ID로 동작을 나누지 않고, 같은 선언에서 전체 평가와 선택 평가를 강제해 독립적으로 비교할 수 있어야 한다. 02 이후 한 번의 03 Ultra에서 E0–E4를 연결하고, 04와 05에서 실기 개선과 독립 판정을 진행한다.
