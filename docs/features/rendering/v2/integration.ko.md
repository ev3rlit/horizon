# 3. 게임과 렌더링이 같은 연산과 Field를 읽는 방법

[개요](README.md) · [의미 검사](contracts.ko.md) · [실행 예제](verification.ko.md)

## 책임과 의존성

게임이 습도를 이용해 미끄러짐을 판정하고 재질이 같은 습도에 따라 어두워지는 사례에서 출발한다. 게임은 카메라가 없어도 실행되고 렌더러는 재생 파일이나 도구가 제공하는 값으로도 실행돼야 한다.

| 책임 | 재사용할 코드 | 추가할 부분 |
| --- | --- | --- |
| 확정된 월드 자료 읽기 | [Operation 입력·포트](../../../../packages/engine/src/operation/plan.ts), [연산 세션](../../../../packages/engine/src/operation/session.ts) | 호스트가 등록한 출력 ID를 입력 스키마·포트·월드별 세션에 연결한다. |
| 단위와 시점 맞추기 | [units](../../../../packages/engine/src/units/index.ts), [signals](../../../../packages/engine/src/signals/schema.ts), [ports](../../../../packages/engine/src/composition/ports.ts) | 성분, 위치 도메인과 렌더 입력의 의미를 검사한다. |
| 지형 위의 값 | [FieldPlan](../../../../packages/engine/src/field/index.ts), [sampleField·surfacePort](../../../../packages/engine/src/field/operations.ts) | 공통 격자를 렌더용 Raster로 표현할 수 있는지 판정한다. |
| 그리기 | [RenderWorld](../../../../packages/rendering/src/scene/types.ts#L130), [HostModule](../../../../packages/rendering/src/host/types.ts#L60), [fieldHost](../../../../packages/rendering/src/features/field/host.ts#L39) | 한 판의 출력과 격자를 고정하고 입력 ID별로 읽게 한다. |
| 절차적 공간 계산 | [SpatialField](../../../../packages/rendering/src/features/field/node.ts), [CPU 평가](../../../../packages/rendering/src/features/field/evaluate.ts), [셰이더 출력](../../../../packages/rendering/src/features/field/declare.ts) | 같은 정규화 결과에서 두 실행 자료를 얻고 공유 가능한 연산을 제한한다. |

조합 코드는 제안 경로 `packages/rendering/src/integration/`에 독립 진입점으로 둔다. 이 진입점이 엔진의 공개 API와 렌더링 호스트를 함께 사용한다. `packages/engine`은 렌더링 패키지를 가져오지 않는다. 기존 [sceneHost](../../../../packages/rendering/src/host/scene.ts#L231)를 단독으로 사용하는 장면과 헤드리스 월드 모두 계속 실행할 수 있다.

## 연결 문서와 실행 인터페이스

[작성 문서](proposal.ko.md)의 `bindings`에 넣을 **제안 데이터**다. 아래 두 입력은 월드에서 각각 계산한 속도 벡터와 격자를 가리킨다.

```json
[
  { "source": "valley.wind", "target": "weather.wind", "kind": "input", "sample": "hold" },
  { "source": "valley.soil", "target": "soilMoisture", "kind": "raster", "sample": "hold" }
]
```

- 공급자는 `valley.wind`에 [출력 계약](contracts.ko.md), 기존 `operation.Document`와 입력 스키마·읽기 포트의 등록 키를 제공한다. `valley.soil`에는 계약과 검증할 `Field` 자료 또는 그 자료의 버전 참조를 제공한다. 자료의 실제 내용은 한 곳에만 저장한다. 연결에 같은 계산식이나 격자 배열을 다시 쓰지 않는다.
- 대상은 `weather.wind`를 읽는 기존 호스트와 `rasterFeature("soilMoisture", ...)`를 가진 장면이다. `sample: "hold"`는 프레임 시작 시점까지 확정된 가장 최근 완성본을 그 프레임 끝까지 읽는다는 뜻이다. 여러 뷰가 한 시각을 요청하면 같은 판을 고정한다.
- 호스트가 신뢰한 출력 목록에서만 참조를 해결한다. `operation.inputs`의 이름은 [한 개의 식별자](../../../../packages/engine/src/operation/plan.ts#L32)여야 하므로 `valley.wind` 전체를 입력 변수명으로 전달하지 않는다. 예를 들어 지역명 `wind`와 출력 ID를 명시적으로 연결한다. 임의의 점 치환은 이름 충돌을 일으킬 수 있다.

다음은 **제안 API의 경계**다. 기존 `Plan.open`, `refresh`, `dispose`와 렌더러의 `view.update`를 내부에서 조합한다.

```ts
linkRendering(source, library, outputs, capabilities): Result<LinkedRendering>
linked.open(worldContext): Result<WorldBinding>
binding.publish(committedSnapshot): Result<PublishedInputs>
binding.dispose(): void
```

`LinkedRendering`은 전개 결과, 기존 렌더 계획, 출력별 연산 계획과 출처를 담는다. `WorldBinding`은 특정 실행의 세션과 마지막 성공 판을 관리한다. `PublishedInputs`는 `worldId, epoch, tick, revision`과 값·래스터의 읽기 전용 참조를 담는다. 닫힌 세션의 함수나 GPU 핸들을 직렬화하지 않는다. 렌더러가 기존 `Document`를 받아 다시 계획을 조회할 때도 동일한 역량과 전개 결과를 사용한다.

### Execution과 연결할 때

월드 확정 통지를 받은 어댑터가 `binding.publish`를 판당 한 번 호출한다. 성공한 출력 묶음의 식별자만 Execution에 돌려준다. 두 뷰는 프레임 요청에서 고정한 묶음을 읽는다. [렌더 주기](execution.ko.md)가 새 완성본을 제출해도 월드가 다시 진행되거나 바람을 한 번 더 적분하지 않는다. 월드 입력의 게시와 화면 결과의 제출은 각각의 소유자가 성공 여부를 기록한다.

## 사례 A. 습도 한 장으로 미끄러짐과 재질 결정하기

[실행 가능한 비교](verification.ko.md)에서 사용한 격자는 `valley` 공간의 1 m 간격 2×2 자료다. x가 먼저 증가하고 다음 행은 z가 증가한다.

| z ＼ x | 0 m | 1 m |
| --- | ---: | ---: |
| 0 m | 0.2 | 0.4 |
| 1 m | 0.6 | 0.8 |

1. 원본은 `scalarField(lattice(...), 'normalized', values, { filter: 'linear', edge: 'clamp' })`다. `compileFieldResult`로 검증하고 저장본에서 선택한 판을 고정한다. 게임은 `sampleField(soil, { space, x, z })`에 `compare.atLeast(wet, 0.6)`를 합성한다. 순수 연산은 상태를 바꾸지 않는다. 실제 미끄러짐 효과는 게임 규칙이 결정한다.
2. 현재 `sampleField`는 Field를 식에 포함한다. 고정 자료는 원본에서 식을 만들고 자료가 교체되면 해당 식을 다시 컴파일한다. 큰 동적 자료를 매번 식에 넣지 않는다. [surfacePort와 readSurface](../../../../packages/engine/src/field/operations.ts#L20)가 이미 다루는 위치·노멀은 그대로 사용한다.
3. 동적 스칼라 조회가 필요한 경우만 `surfacePort`와 같은 형태로 `fieldPort`와 `readField`를 제안한다. `surfacePort`는 위치와 노멀을 돌려주므로 온도나 습도를 그대로 표현하지 못한다. 기존 `port('query', …)`가 세션의 공급자를 얻고 `FieldPlan.read`의 실패는 `EngineFault`로 유지한다. 월드별 자료를 공용 계획의 클로저에 담지 않는다. 기존 `op(name, x, z)`와 링크 체계를 써서 새 식 문법은 추가하지 않는다.
4. 렌더링은 같은 판의 값으로 `createRaster`를 만들고 `fieldHost({ rasters })`로 제공한다. `rasterFeature`가 갱신한 텍스처를 `fields.raster`가 읽고 `declareField`가 `environment.moisture`를 채운다. 렌더링 쪽 `fields`와 레코드 생성용 `operation.fields`는 예제에서 각각 `spatial`, `record`로 구분한다.
5. 중심에서는 0.5를 읽어 미끄러짐은 거짓, 어두워짐 계수는 0.25다. (1, 1)에서는 0.8, 참, 0.4다. **임계값 판정은 월드에서만 한다.** 화면까지 동일한 이진 판정이 필요하면 월드의 판정 결과를 전달한다. GPU의 반올림으로 게임 판단이 달라지지 않아야 한다.

### 직접 업로드를 허용하는 조건

[코어 격자](../../../../packages/engine/src/field/scalar.ts)와 [Raster](../../../../packages/rendering/src/features/field/raster.ts)는 표현력이 다르다. 첫 버전은 아래 조건을 모두 만족하는 입력만 직접 연결한다.

| 항목 | 검사와 처리 |
| --- | --- |
| 공간 | 원점과 축이 일치하는 미터 공간. 위치는 `[xMin, zMin]`에서 시작하고 `splitGrid`로 셀과 지역 위치를 계산한다. |
| 격자 | `dx = (xMax − xMin)/(nx − 1)`, `dz = (zMax − zMin)/(nz − 1)`. 두 간격이 같고 유한한 양수이며 패딩·부분 창이 없다. `values[j * nx + i]`가 (i, j)다. |
| 필터와 경계 | 우선 `linear + clamp`만 허용한다. `reject`를 경계 고정으로 바꾸거나 `monotone`을 `cubic`으로 바꾸지 않는다. 다른 입력은 명시적 재표본화와 오차 계약이 있을 때만 별도 파생 자료로 쓴다. |
| 정밀도 | 첫 비교는 `precision: 'full'`, 단일 채널 `r32float`로 고정한다. [기본값은 half](../../../../packages/rendering/src/features/field/declare.ts#L420)다. 장치가 필요한 읽기를 지원하지 않으면 진단한다. 자동 강등하지 않는다. |
| 수정 | 같은 격자·계보에서 변경 범위를 증명할 수 있으면 `editRaster → changedRegion`을 사용한다. 누락된 변경 이력, 크기·원점·계보 변경이나 장치 복구 시 전체를 갱신한다. |

공통 격자와 렌더링 전용 절차적 Field는 서로 다른 자료다. 3차원 구름 밀도를 2차원 격자로 강제하지 않는다. 게임에서 계산해야 하는 값은 먼저 공통 연산으로 표현하고, 물리적 의미가 같은 지점에서만 공유한다.

## 사례 B. 한번 계산한 바람을 화살·구름·파도가 공유하기

월드가 날씨 틱마다 `[east, up, north]`를 m/s로 공개한다고 하자. 게임은 `lookup`으로 필요한 축을 읽고 속도와 시간의 단위를 맞춰 이동량을 구한다. 렌더러에는 같은 판의 세 성분을 `weather.wind`로 전달한다. `[3, 0, 4]`라면 수평 풍속은 5 m/s이고 0.25초간 일정할 때 수평 이동량은 `[0.75, 1]` m다.

- [기존 환경 슬롯](../../../../packages/rendering/src/features/common/environment.ts)은 기본적으로 `weather.wind`를 읽는다. 별도의 공간 분포를 넣을 때는 위치별 바람과 대표 바람을 구분한다. 대표값의 채집 위치·평균 영역을 명시하지 않으면 한 점의 바람을 월드 전체에 적용하지 않는다.
- [cloudHost](../../../../packages/rendering/src/features/cloud/host.ts#L7)는 지금 뷰 시각으로 월드 누적 이동량을 갱신한다. 변하는 바람에서는 뷰 호출 순서가 누적값에 개입할 수 있다. 공유 모드에서는 이전 확정 틱부터 현재 틱까지 직전 풍속을 적분한 이동량을 월드 측에서 한 번 기록한다. `cloud.drift`는 그 결과의 xz를 읽는다. 정지·복원 시 틱과 이동량을 함께 복원한다.
- [hostWaves](../../../../packages/rendering/src/features/water/host.ts#L29)는 `windSea`가 입력을 지정한 경우 그 바람을 읽는다. 현재의 5% 재계산 기준은 파도 표현을 재사용하는 정책이다. 바람 자체는 매 판 최신값을 유지한다. 관측에는 `inputRevision`과 파도 계산이 실제로 참조한 `solvedRevision`을 구분한다. 게임이 파도 높이에 의존하면 호스트의 근사 결과를 복사하지 않고 월드에서 선택한 파도 계산과 갱신 정책을 명시한다.

## 사례 C. 절차적 Field의 CPU와 셰이더가 갈라지지 않도록 하기

현재 [declareField](../../../../packages/rendering/src/features/field/declare.ts#L151)는 CPU용 프로그램을 문자열 매개변수에, 셰이더에는 전개한 코드를 담는다. [hostField](../../../../packages/rendering/src/features/field/host.ts#L157)는 그 문자열을 다시 파싱한다. 리뷰에서는 원본 문자열만 편집하면 CPU가 0.8, 셰이더 모듈이 0.2를 읽었다.

1. 작성 문서에는 `SpatialField`의 연산 데이터와 계약만 두고 `lowerField`를 한 번 호출한다. `op`, 연산 버전, 폭, 인자 수, 위치 의존성, 값 범위와 참조 순환을 검사한다. 미등록 연산은 실패한다.
2. 그 결과인 동일한 `FieldProgram`에서 `runProgram`과 `fieldModule`을 만든다. CPU용 데이터는 컴파일 결과의 타입 있는 레코드로 전달한다. 기존 문자열은 v1 읽기에서만 해석하고 재검증한다. 선택한 구현의 슬롯만 조회한다.
3. 기존 [Operator.print와 run](../../../../packages/rendering/src/features/field/node.ts#L53)은 두 구현이므로 같은 입력만으로 동등성을 보장할 수 없다. 난수, 범위 제한, 나눗셈 오류, 단위 변환은 CPU 기준값과 차등 검사한다. 게임용 `math.divide`처럼 실패할 수 있는 계산은 실패 규칙까지 보존할 수 있을 때만 셰이더로 내린다. 그렇지 않으면 CPU에서 계산한 값을 보내거나 공유 요청을 거부한다.
4. 화면 전용 노이즈와 광학 연산은 기존 렌더링 연산으로 유지한다. [algebra](../../../../packages/engine/src/composition/algebra.ts)에 이미 있는 일반 수치 계산은 `math`와 `math.apply`로 조합한다. 같은 의미의 연산을 전역 등록소 두 곳에 다시 정의하지 않는다.

## 게시·실패·복원 규칙

1. **월드 확정.** 한 번의 커밋에서 얻은 불변 입력 묶음을 사용한다. `plan.open`은 첫 결과를 이미 계산하므로 첫 게시에서 중복 `refresh`하지 않는다. 이후 값·함수 입력은 새 판에 한 번 갱신한다. 변경 표는 [지원되는 경우](../../composable-operation/v1/README.md#갱신-방법)에만 증분 계산한다. 여러 표의 변경 이벤트를 임의로 섞지 않는다.
2. **게시.** 연관된 계산은 `operation.fields`로 묶는다. 여러 계획이 필요하면 모두 성공한 결과만 별도 버퍼에 모아 한 번에 교체한다. 개별 세션의 `subscribe` 알림에서 화면을 직접 바꾸지 않는다. 필수 자료가 실패하면 마지막 완성본을 유지하고 실패한 판과 원인을 보고한다. 화면 준비 실패가 이미 확정한 게임 상태를 취소하지 않는다.
3. **화면 소비.** 한 프레임의 입력은 시작할 때 고정한다. [HostModule.inputs](../../../../packages/rendering/src/host/inputs.ts#L41)로 명시적으로 등록하고 같은 ID의 월드 환경값과 중복되면 거부한다. 필수 바인딩이 없을 때 `environmentDefaults`로 감추지 않는다. 격자 업로드가 여러 프레임에 걸치면 새 저장소에 준비한 뒤 숫자와 격자를 함께 바꾼다. 갱신 중에는 완성본의 판과 지연을 표시한다.
4. **격리.** 상태 키는 월드 실행 ID와 복원 세대(`epoch`)를 포함한다. 현재 렌더러는 [world.id로 공유](../../../../packages/rendering/src/host/renderer.ts#L90)하므로 동시 실행과 복원은 서로 다른 렌더 월드 ID로 매핑한다. 같은 실행의 뷰는 게시본만 공유하고 카메라·이전 프레임은 독립적으로 둔다.
5. **수명.** 되감기·복원에서는 이전 세대의 대기 작업을 폐기하고 스냅샷에서 세션을 다시 연다. 장치 손실은 렌더링 자원만 복구하고 마지막 게시본을 재업로드한다. 월드 종료에서 구독과 세션을 한 번 해제한다. 뷰 하나가 닫혀도 다른 뷰의 월드 세션은 유지한다.
