# 구현 순서와 인수 조건

[개요](README.md) · [실행한 예제](verification.ko.md) · [v1 진행표](../v1/progress.ko.md)

아래는 개발 재개 시의 작업 제안이다. 리뷰의 1~3은 문제의 분류다. 구현 순서는 먼저 현재 검증기의 오류를 고정하고, 한 기능을 끝까지 연결한 뒤 공유 대상을 넓히는 순서로 잡았다. 기존 P0–P4 일정과 구별한다.

## Execution과 함께 확인할 항목

[공동 개발 계획](../../execution/development.ko.md)의 E0–E4와 여기의 0–D를 대응시킨다. [렌더링 연결 제안](execution.ko.md)에 따라 0에서 기존 갱신 조건과 완료 프레임을 고정하고, A에서 프레임 요청을 작은 하늘 그래프에 연결한다. B에서 시계 대응과 다섯 갱신 조건을 검사한다. C에서 월드 두 개와 뷰 두 개로 게시·재계획·제출 실패를 검증한 뒤 D에서 도구로 확장한다.

## 0. 현재 동작을 고정하고 두 결함을 격리한다

| 위치 | 재현 | 기대 결과 |
| --- | --- | --- |
| [document.test.ts](../../../../packages/rendering/tests/document.test.ts) | `parseFeature(bloom())`를 `parseDocumentResult`에 넣는다. 원본과 복제본, 세 스키마의 모든 교차 순서를 비교한다. | 같은 스키마의 재검사만 성공한다. 다른 종류는 모두 `render.schema`로 거절한다. |
| [contract.test.ts](../../../../packages/rendering/tests/contract.test.ts) | 명시적으로 `needs: ['compute']`인 기능에 일반 이미지 패스만 넣고 `withParameters(definition, options)` 전후를 비교한다. | 변경 전후 모두 컴퓨트 없는 장치에서 `render.unsupported`가 난다. 인스턴스 변경과 정의 변경이 같다. |
| [compose.test.ts](../../../../packages/rendering/tests/compose.test.ts) | 공통 요구가 있는 기능에 `extend`로 대체 구현을 추가한다. 내부 패스를 `within`으로 교체한다. | 추가 구현도 공통 제약을 지킨다. 원본과 다른 구현의 개별 조건은 변하지 않는다. |

파서 캐시와 정의 보존 수정은 독립적으로 적용한다. 수정 전 실패와 수정 후 성공을 같은 테스트로 남긴다. 다른 구현에만 필요한 역량까지 공통 요구에 합치지 않는다.

<a id="A"></a>
## A. Bloom 호출 하나의 저장부터 실행 계획까지 연결한다

**변경 위치**는 `packages/rendering/src/ir/`의 작성 문서 스키마·전개 어댑터와 [기존 합성기](../../../../packages/rendering/src/ir/compose.ts)다. 먼저 [통합 실험](verification.ko.md)을 자동화한다.

- 기존 `library`에 예제 기본 장면과 Bloom을 등록하고 작성 문서에 `use/options`만 저장한다. 기존 저수준 `render.define`도 결과 비교용으로 유지한다.
- TypeScript 직접 선언, 저장한 JSON을 새 프로세스에서 읽은 결과, 같은 YAML에 대해 정규화한 IR과 동일 역량의 계획을 비교한다. 하드웨어가 다른 계획 사이에는 필수 출력과 의미를 비교한다.
- 강도 0.02 → 0.8, 단계 7 → 5를 따로 변경한다. 첫 편집은 유니폼과 품질 단계, 둘째 편집은 밉 개수와 생성된 패스 수를 확인한다. 위조한 전개 결과, 잘못된 버전, 해석할 수 없는 변경은 출처와 함께 거부한다.
- 두 비동기 편집이 역순으로 완료되는 경우와 새 파이프라인 준비 실패를 검사한다. 성공한 최신 개정판만 게시한다. 이전 화면과 새 입력을 섞지 않는다.

**완료 조건**은 첫 편집부터 재시작 뒤 편집까지 `WeakMap`의 원래 객체 없이 동작하는 것이다. 처음에는 예제 로더에서 명시적으로 작성 문서를 선택한다. 기존 전개 문서는 그대로 열 수 있어야 한다.

## B. 의미 검사를 입력·슬롯·자원에 적용한다

[계약 설계](contracts.ko.md)를 따라 `ir/schema.ts`, `compile/select.ts`, `compile/inputs.ts`, `features/common/environment.ts`와 Field 전개를 연결한다.

1. 온도 입력과 습도 슬롯부터 정의한다. 280 K 직결 실패, 명시적 변환 뒤 6.85 °C, 허용 범위 초과, 다른 공간, 시계 불일치, 축 누락과 순서 변경을 각각 독립적으로 검사한다.
2. 같은 ID·포맷의 자원에 서로 다른 의미를 넣는다. 선언 순서가 바뀌어도 거부해야 한다. 설명만 다르고 구조화한 의미가 같으면 성공한다. 컴퓨트 후보와 대체 후보의 필수 출력이 다르면 어느 쪽을 선택하든 진단한다.
3. 기존 켈빈 테스트는 호스트가 임의 단위를 읽는 사례와 섭씨 슬롯 연결 사례로 분리한다. 새 계약이 없는 v1 문서의 원래 실행과 v2의 거부를 둘 다 검증한다.
4. 잘못된 입력이 계획 캐시 적중으로 검사를 통과하지 못하도록 한다. `explain`이 생산자·소비자·변환·선택 결과를 보여 주고, 서로 다른 원문에서 같은 계획을 써도 각자의 진단 위치가 유지돼야 한다.

## C. 월드와 두 뷰에서 같은 입력을 소비한다

[월드 연결](integration.ko.md)의 제안 진입점과 `host/inputs.ts`, `host/view.ts`를 사용한다. 게임 규칙과 미술 설정은 예제에 둔다.

| 시험 | 독립적인 기준 | 합격선 |
| --- | --- | --- |
| 습도 격자 | 손으로 정한 네 꼭짓점·중심·범위 밖의 기댓값과 `FieldPlan.readMany` | 첫 2×2 예제에서 CPU 값 오차 ≤ 10⁻¹², full Raster의 CPU 샘플 오차 ≤ 10⁻⁶. 실제 GPU는 별도 측정 |
| 잘못된 격자 | 다른 축 간격, `reject` 경계, `monotone` 필터, 데이터 누락 | 직접 연결 거부. 명시적 변환이 없으면 의미를 바꾸지 않는다. |
| 두 월드 | 동일 계획을 서로 다른 바람·격자로 열고 한쪽만 수정 | 다른 월드와 저장본의 결과 불변. 복원 후 이전 세대의 완료 통지 무시 |
| 두 뷰 | 바람을 틱마다 바꾼 기록을 단일 뷰, A→B, B→A 순으로 재생 | 틱별 누적 이동량과 게시 판이 같다. 렌더 횟수에 따라 연산 세션 갱신 횟수가 늘지 않는다. |
| 실패와 해제 | 잘못된 입력, 중간 업로드 실패, 장치 손실, 뷰 해제 | 숫자와 격자가 같은 판을 유지한다. 재연결 시 마지막 판 복구, 종료 후 미해제 구독과 모의 장치 자원 0개 |
| 헤드리스 | 렌더링을 설치하지 않은 게임 실행과 같은 입력의 연결 실행 | 게임 스냅샷과 확정 이벤트가 일치한다. |

첫 단계는 고정 격자와 균일한 바람이다. 자료 변경 시 재컴파일이 문제가 되는지 측정한 뒤 [기존 읽기 포트](../../../../packages/engine/src/field/operations.ts)를 확장한다. 전체 계산과 증분 계산은 같은 입력 판에서 비교한다. 변경분만 있고 그 판의 전체 자료를 다시 얻을 수 없으면 조용히 전체 계산으로 바꾸지 않는다.

## D. 기존 절차적 Field와 제작 도구로 확대한다

- `features/field/declare.ts`와 `host.ts`에서 같은 FieldProgram을 사용한다. 선언 0.2 → 0.8 수정 후 `hostField.at`과 생성 모듈의 상수가 모두 0.8이어야 한다. 중첩 슬롯, 입력값 변경, 시간, 경계, 시드와 큰 좌표를 추가한다.
- 파도도 `parameters.declaration.value`를 별도로 파싱하는 [현재 경로](../../../../packages/rendering/src/features/water/host.ts#L22)를 점검한다. 작성 정보와 실행 자료를 분리하기 전에는 자동 변환 대상에서 제외한다.
- [도구](../../../../packages/rendering/tools/render.ts)의 오프라인 `inspect`와 `explain`에서 작성 문서와 전개 문서를 구별한다. 기존 CLI와 MCP가 같은 결과를 반환해야 한다. 한 예제는 내장 기능을 사용자 정의 호출로 교체하고 저장한 뒤 다시 불러온다.

## 검증 방법과 이번 기록

저장소 루트에서 아래 명령으로 기존 관련 테스트를 실행했다. `650648b0` 기준 **194개 통과, 실패·건너뜀 0개**다. [네 가지 별도 실험](verification.ko.md)은 이 수에 포함하지 않았다.

```sh
npm run build:core
node --import tsx --test tests/operation*.test.ts \
  tests/composition-{ports,semantics,signals}.test.ts \
  packages/rendering/tests/{compose,contract,document,field,plan,schedule,host,post}.test.ts
```

구현을 진행할 때는 단계별 새 회귀 검사와 함께 아래 검사도 수행한다. 루트 테스트에는 렌더링 패키지가 자동으로 포함되지 않는다.

```sh
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm test
```

**실제 GPU 합격 조건은 별도로 남긴다.** [GPU 멈춤 기록](../v1/progress.ko.md#gpu-멈춤)에 따라 원인 확인 전에는 밤 장면을 열지 않는다. 재개 시 한 번에 한 작업만 시간 제한을 두고 수행한다. 작은 단색 Field부터 시작해 정해진 좌표의 픽셀을 CPU 기준과 비교한다. 이후 같은 낮 장면, 입력 기록과 카메라 경로에서 WebGPU·WebGL 2 각각 정지 화면, 이동 중 흔들림, 프레임 시간 p50·p95·p99, 메모리, 업로드 양과 누락된 측정치를 기록한다. GPU를 실행하지 않은 결과로 화면 품질이나 프레임 비용을 판정하지 않는다.
