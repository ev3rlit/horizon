# Spatial Analysis 01 Ultra · 선언, 실행과 도메인 경계

[전체 결론](analysis.ko.md) · [기능 대응표](analysis-inventory.ko.md) · [선언형 IR 실험](analysis-ir.ko.md) · [근거와 명령](analysis-evidence.ko.md) · [첫 재질 시험](analysis-material.ko.md)

**같이 쓸 수 있는 부분은 무엇을 관측하고 어떻게 합칠지에 대한 규칙이다.** 예를 들어 한 필드의 상위 20%에서 다른 필드의 평균을 내는 규칙은 재질의 높이와 거칠기, 지형의 표고와 습도에 적용할 수 있다. 두 필드가 같은 위치와 시각을 나타내는지, 표본의 가중치가 면적인지 개체 수인지는 먼저 확인해야 한다.

<a id="ir"></a>

## 1. 현재 실행되는 세 경로

| 경로 | 선언부터 결과까지 | 실제 경계 |
| --- | --- | --- |
| 독립 계산 | [입력·포트·대수](../../../packages/engine/src/operation/plan.ts#L23) → [람다와 부분 적용](../../../packages/engine/src/operation/index.ts#L36) → [컬렉션](../../../packages/engine/src/operation/collection.ts#L25)·[필드 읽기](../../../packages/engine/src/field/operations.ts#L12) → 컴파일과 [세션](../../../packages/engine/src/operation/session.ts#L286) | 프로파일을 값으로 받아 재합성하고 저장한 문서를 다시 컴파일했다. 선언과 호스트가 넣는 스키마·포트 구현을 구분한다. 독립 세션에는 게임 월드의 조회 환경이 없다. |
| 월드 관측 | [선택한 행](analysis-ir.ko.md#transfer) → 같은 영역 람다 → [측정식 정의와 뷰 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) → [시계열 조회](../../../packages/engine/src/metrics/query.ts#L115) → 읽기 권한으로 고정한 값 | 이동에 따라 실제 값이 바뀌었다. 독립 컴파일에서 `queryRows`는 미등록이었다. 고정한 판은 새 측정과 구분되며 권한 철회 후 유효하지 않다. |
| 조밀한 데이터 | [공개 래스터](../../../packages/rendering/src/features/field/raster.ts#L85) → [필터 단계 배열](../../../packages/rendering/src/features/material/runtime-raster.ts#L264), [통계 패치](../../../packages/rendering/src/representation/domains/spatial.ts#L83), [PBR 비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) | 전용 선언과 CPU 함수가 실제 배열을 읽는다. 호스트가 버퍼를 준비하고 결과를 다시 행이나 수치로 넘겼다. 이 연결 전체를 일반 Operation 문서 하나로 저장한 적은 없다. |

[13가지 실행 검산](analysis-ir.ko.md#declaration)에서 4² 두 필드의 표본 위치를 선언으로 만들고 조건·지역·블록별 모멘트를 비교했다. 같은 프로파일의 출력에 새 투영과 무참조 목표를 적용했다. **재합성의 단위는 입력을 받는 분석식**이다. 레퍼런스가 포함된 한 실행 문서를 일반 프로파일로 재사용하면 데이터와 규칙이 섞인다.

### 실행과 저장에서 이어야 할 부분

아래는 02 Max에서 검토할 의존 관계다. 이름은 책임을 설명하며 새 패키지나 공개 API를 확정하지 않는다.

```text
도메인 공급자 ── 공간·시각·측도 확인 ── 읽기 가능한 표본 / 원본 판
                                            │
선언한 영역·조건·대역 ── 의존 계산 선택 ── 창 읽기 ── 이웃·변환·가중 집계
                                                          │
                 비교 / 조건 / 비용 ← 선택한 특징 ← Descriptor + 근거
                         │                          └─ 검색용 Fingerprint
                 수치 조회·상세 증거·편집기 투영
                         │
                 외부 AI 또는 사용자가 생성 IR을 변경
```

1. **도메인 입력.** 현재의 필드·행·메시·광학 구간·복셀을 각자 유지한다. [관측 요구와 공급 대조](../../../packages/engine/src/observation/match.ts#L54)로 필수 속성, 손실, 지연, 보장 범위를 검사한다. 이 함수는 스케줄이나 읽기 권한을 검증하지 않으므로 [판 고정과 유효성](../../../packages/engine/src/observation/index.ts#L44)을 따로 적용한다.
2. **공통 연산.** 스칼라·벡터 수식과 집계를 기존 Operation과 결합한다. 조밀한 창은 읽기 범위와 결과의 형태, 정밀도, 무효화 범위를 선언해 전용 커널에 전달하는 방안을 먼저 검토한다. 임의 콜백을 저장하지 않는다. [기존 내장 포트 예약](../../../packages/engine/src/operation/kernel-ids.ts#L1)과 [호스트 읽기 포트](../../../packages/engine/src/operation/plan.ts#L27)의 권한과 판을 구별한다.
3. **도메인 프로파일.** 의미를 해석하는 쪽에서 공통 분석식을 참조한다. [현재 공간 통계가 재질 연구 코드의 Pearson과 거리 함수를 가져오는 경로](../../../packages/rendering/src/representation/domains/spatial.ts#L2)는 공통화 전에 분리할 후보이다. 기존 결과를 양쪽 회귀 기준으로 고정한다. 공통 연산이 렌더러, AI, 월드, 머티리얼을 가져오지 않게 검사한다.
4. **결과 사용.** 추출과 평가, 평가와 최종 선택을 분리한다. 관측은 값·단위·오차·불능 사유를 반환한다. 가설 선택과 생성식 수정은 외부에서 한다. 생성 IR은 평가 참조 없이 별도로 재생할 수 있어야 한다.

<a id="semantics"></a>

## 2. 비교를 허용하는 조건

| 검사 | 실제 실패 또는 손실 | 설계에 필요한 최소 정보 |
| --- | --- | --- |
| 좌표와 표본 위치 | [격자 결합 실험](inventory.check.mjs)에서 같은 모양과 값이면 원점이 100 m 달라도 `mapRasters`로 차 0을 얻었다. 다른 공간의 `sampleField`는 [컴파일 실패](analysis-ir.ko.md#limits)했다 | 축·방향·기준면·변환, 절반 열린 영역과 끝점, 노드/셀 중심, 축별 간격. 같은 물리 위치에서 다시 읽거나 거부한다 |
| 값과 단위 | `compileField`에서 1 m, 연산식에서 1 m와 1 kg 모두 숫자 1이다. [높이 영점](analysis-material.ko.md#appearance)은 같은 m 안에서도 달라진다 | 물리량·기준점·스케일과 변환 출처. 색 전달 함수·법선 기준·거리 부호·측정/추정 여부는 도메인에서 확인한다 |
| 영역과 경계 | [clamp와 지형 외곽 미분](analysis-evidence.ko.md#domains)이 달랐다. 양끝의 점은 반복 여부로 연결성이 바뀐다 | 원본 외곽, 분석 구역 외곽, 실행 타일 경계를 구분한다. 이웃을 바깥에서 읽을지, 자를지, 감쌀지와 유효 쌍의 분모를 기록한다 |
| 유효성·측도 | 4상태 복셀에서 알려진 영역 점유율은 0.5다. 피복률을 타일 수로 나누면 공터 면적이 사라진다 | 유효 마스크, 누락·미상·미도착 사유, 면적·부피·개수·시간·투영 가중치, 전체와 관측 질량, 적용 가능한 상하한 |
| 시각과 출처 | [월드 시계](../../../packages/engine/src/worlds/clock.ts#L32)의 누적 허용 시각과 확정 시각이 다르다. [월드 차이](../../../packages/engine/src/worlds/diff.ts#L6)는 경로별 값의 차이다 | 월드·세대·원점 판·입력별 판·생산 시계·확정 시각·간격·노출 시간. 같은 틱 번호만으로 결합하지 않는다 |
| 정밀도와 표현 | 10⁶ m에서 Float32 변환으로 1 mm가 사라졌다. 64표본에서는 56과 8 주기/m를 구별할 수 없었다 | 저장·누산 정밀도, 오차 허용값, 관측 가능한 공통 대역, 축소 전 필터, 근사 방식과 손실. 필요한 정보가 없으면 더 정밀한 공급을 요구한다 |

비교는 **같은 물리 조건으로 정렬 가능**, **공통 범위만 비교 가능**, **근거 부족**, **의미 불일치**를 구분해야 한다. 예를 들어 색 분포만 비교하면 평행 이동을 허용하지만 같은 표면의 높이·거칠기를 묶을 때는 두 채널 사이의 위치 대응을 요구한다. 테두리 누락과 빈 유효 집합에는 0을 채우지 않는다. 순수한 평균은 분모가 양수일 때만 정의한다. 상수 필드의 Pearson, 비어 있는 방향 표본의 우세 방향, 참조가 0인 상대 오차에도 별도 사유가 필요하다.

<a id="math"></a>

## 3. 공통 분석을 어디까지 줄일 수 있는가

[함수별 분류](analysis-inventory.ko.md)는 표본을 준비할 수 있다는 조건으로 수학적인 합성 가능성을 구분한다. 아래는 실행 계획에서 별도로 알아야 할 성질이다. 새 연산의 필요성은 수식을 쓸 수 있는지와 반복 실행에 필요한 비용을 나눠 판단한다.

| 영역 | 최소 계산과 합성 | 공유 또는 분리가 필요한 조건 |
| --- | --- | --- |
| 통계 | 조건 선택, 구간별 가중 합, 순위, 중심 모멘트. 분산·공분산·조건부 분포를 재합성 | [재질 보간](../../../packages/rendering/src/features/material/research-samples.ts#L104), [시계열 올림 순위](../../../packages/engine/src/metrics/query.ts#L29), [래스터 반올림 순위](../../../packages/rendering/src/features/material/runtime-raster.ts#L281)를 구분한다. 구간 경계 규칙도 결과의 일부다 |
| 주파수 | 평균 제거와 창 → 복소 축 변환 → 절댓값 제곱 → 방향·반경 집계 | [수면 역변환](../../../packages/rendering/src/features/water/fourier.ts#L14), [고정 창 DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76), [블록 잔차](../../../packages/rendering/src/features/material/research-metrics.ts#L44)의 출력 의미가 다르다. 축·부호·배율·위상·주파수 간격을 명시한다 |
| 공간 상관 | 거리와 방향별 유효 쌍 → 교차 모멘트. 반분산은 같은 쌍에서 차의 제곱 평균을 절반으로 나눈다 | [패치 쌍](../../../packages/rendering/src/representation/domains/spatial.ts#L134)과 [채널 Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70)의 계산을 공유할 수 있다. 원형 경계와 유효 구간을 섞지 않는다 |
| 미분 | 축별 이웃과 간격 또는 필드의 해석적 미분 → gradient·Jacobian → 발산, 회전, 구조 텐서 | [3D 필드](../../../packages/engine/src/field/volume.ts#L406), [지형](../../../packages/engine/src/analysis.ts#L69), [래스터](../../../packages/rendering/src/features/material/runtime-raster.ts#L143)의 축·경계·보간·벡터 역할을 보존한다 |
| 밀도·이웃 | 유효 측도당 개수, 반경 안의 쌍, 자기 자신을 뺀 최소·상위 k거리 | [점 계층](../../../packages/rendering/src/representation/points.ts#L155)과 [표면 거리](../../../packages/engine/src/field/distance.ts#L88)는 참조 자산이다. 일반 점집합의 반경 검색은 준비된 색인과 전수 대조가 필요하다 |
| 연결과 위상 | 임계값·인접 규칙 → [성분 라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) → 크기·경계·그래프 | 구역 사이의 동치 관계와 반복 경계를 처리한다. 고차 구멍과 여과에 따른 생존 구간에는 추가 위상 연산이 필요하다 |
| 형태 | 영역 마스크, 이웃 최소·최대, 거리 변환 → 열기·닫기·경계·두께 | [기존 생성 필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132)를 공유한다. 임계값 동률·거리 단위·빈 목표의 처리를 고정한다 |
| 방향 | 기울기 벡터의 크기로 가중한 방향 구간, 구조 텐서 또는 원형 모멘트 | 무방향 축은 두 배 각으로 평균한다. 180° 반대인 바람 벡터에 같은 규칙을 적용하지 않는다 |
| 다중 스케일 | 간격별 저역 통과·축소·잔차·같은 프로파일 재적용 | [블록 집계 실행](analysis-ir.ko.md#declaration)은 정렬된 사각형만 검증했다. 최댓값·경계·연결성은 평균 축소로 사라질 수 있다 |
| 시공간 | 시각 정렬 후 가중 관측, 지연 쌍·차분·수명·궤적별 집계 | [인접 표본 보간](../../../packages/engine/src/observation/index.ts#L128)은 허가된 연속 수치와 호환되는 판에만 해당한다. 이벤트 수와 개체 동일성에는 별도 규칙이 필요하다 |
| 비교·거리 | 단위별 차, 공통 구간의 분포 차, 정렬된 값의 누적 차, 양방향 근접 거리, 목표 위반량 | 1차원 분포의 누적 거리와 다차원 수송, 각도와 선형 거리, 최악값과 평균값의 의미를 구별한다. 특징별 거리와 방향 있는 원값을 같이 남긴다 |

**병합 가능한 최소 상태.** 양의 가중치가 있는 서로 겹치지 않는 두 영역 A와 B의 질량을 a, b, 평균 차를 δ = μB − μA라 하자. 평균은 μA + δb/(a+b), 중심 제곱합은 M₂A + M₂B + δ²ab/(a+b)다. 두 채널의 교차항은 δxδy를 쓴다. 빈 영역은 병합 전 우회하고 모집단 분모와 표본 보정은 별도로 정한다. 같은 구간의 히스토그램은 원래 질량을 더한 뒤 정규화한다. [통계 타일의 가중 병합](../../../packages/rendering/src/representation/statistics.ts#L136)과 [변경 경로](../../../packages/rendering/src/representation/statistics.ts#L240)를 출발점으로 삼을 수 있다. 가중 분위수, 연결 성분 수, 전력과 정규화한 상관계수 자체는 이 방식으로 병합되지 않는다.

**고정 창의 한계.** [독립 대조](inventory.check.mjs)에서 64칸의 4주기와 5주기 코사인파는 같은 옥타브에 들어가 전력 오차가 2.22×10⁻¹⁶이었다. 8칸 상관 차 0.302836이 이를 구별했다. [변위가 같은 두 마스크](analysis-evidence.ko.md#shape)는 상관도 통과했다. 원본을 보존하지 않는 요약의 손실은 지표 추가로만 보완할 수 있는 경우가 있다. 이때 더 자세한 결과를 다시 요청할 수 있도록 출처와 읽기 범위를 남긴다.

<a id="execution"></a>

## 4. 실행 계획과 비용의 경계

| 전략 | 현재 활용 경로와 한계 | 02 Max의 시험 조건 |
| --- | --- | --- |
| 지연 평가 | [실행 반례](analysis-ir.ko.md#updates)에서 `choose(false, 잘못된 읽기, 0)`은 성공했다. `fields`로 모두 묶은 뒤 `lookup`으로 한 값만 꺼내면 다른 값의 읽기도 실패했다 | 특징 요청을 먼저 투영한다. 고비용 가지를 일부러 실패시키고 제외된 요청에서 호출 0회를 확인한다 |
| 중간값 공유 | [레코드 평가](../../../packages/engine/src/composition/record-plan.ts#L265) 공유를 켜면 최초 scanned가 315 → 187이었다. 2회 read는 그대로였고 refresh는 374까지 늘었다. 별도 DFT 두 호출에는 이 공유를 추론할 근거가 없다 | 같은 판·창·마스크·정밀도·변환만 한 번 계산하고 변경 후 의존 결과를 무효화한다 |
| 내용 기반 캐시 | [페이지 검증과 청크](../../../packages/rendering/src/representation/residency.ts#L167), [불변 출력 저장](../../../packages/rendering/src/offline/film/node.ts#L229), [재질 참조 로더](../procedural-material/catalog/improvement/reference.mjs#L34)를 재사용 후보로 둔다. 세션 read나 동일 래스터 객체 재사용은 별개다 | 동일 내용의 재로딩, 다른 판·원점·영점·마스크의 무효화, 권한 회수, 손상·부분 쓰기와 복구를 구별한다 |
| 점진 분석 | [표현 선택기의 비용과 요구](../../../packages/rendering/src/representation/planner.ts#L113)를 사용해 먼저 저렴한 관측을 고를 수 있다. [Progressive IR의 누적](../../../packages/engine/src/progressive/fold.ts#L7)은 기존 항목 수정이 포함된 배치를 `progressive.boundary`로 거부한다 | 낮은 해상도의 보장 구간 전체가 조건을 위반할 때만 확정 탈락시킨다. 나머지의 조기 중단은 예산상 미검증으로 기록한다 |
| 증분 분석 | [그룹 갱신과 이웃 누적](analysis-ir.ko.md#updates)은 8 → 9행과 8 → 16행으로 갈렸다. [래스터 영향 전파](../../../packages/rendering/src/features/field/raster.ts#L177)와 [편집 계보](../../../packages/rendering/src/features/field/raster.ts#L250)는 국소 필터에 유용하다 | 한 셀, 경계 모서리, 분기한 판, 만료 이력, 다중 입력을 전체 재계산과 대조한다. 합·개수는 이전 기여를 제거하고 이웃은 영향 반경을 합산한다. 전역 DFT·라벨은 정확한 변경 규칙이 없으면 창 전체를 재계산한다 |
| 배치와 Worker | [배치 연결](../../../packages/engine/src/execution/batch-plan.ts#L115)은 한 시계·동일 주기·CPU·일치하는 어댑터와 제한된 읽기를 요구한다. [Worker 어댑터](../../../packages/engine/src/execution/batch-worker.ts#L51)를 재사용할 수 있다 | 독립 후보에 같은 참조 판을 고정하고 순서 변경·실패·취소·재개를 대조한다. [소유권 이전](analysis-evidence.ko.md#cost)의 빠른 왕복만으로 전체 배치 가속을 주장하지 않는다 |
| SIMD / WASM | 조사한 engine·rendering·foundation 소스에서 이 분석식을 SIMD 또는 WASM으로 실행하는 전용 경로를 확인하지 못했다 | 연속 배열과 집계의 실제 병목을 확인한 뒤 변환·초기화까지 포함해 비교한다. 현재 성능 자료 없음 |
| GPU Compute | [장치 버퍼 쓰기](../../../packages/rendering/src/device/webgpu/device.ts#L835)·[디스패치](../../../packages/rendering/src/device/webgpu/device.ts#L600)·[읽기](../../../packages/rendering/src/device/webgpu/device.ts#L644), [수면 푸리에 패스](../../../packages/rendering/src/features/water/fourier.ts#L59)가 있다 | 원본 상주 여부, 셰이더 준비, 부분합, 판독 대기, 정밀도, 장치 손실을 포함한다. [독립 u32 장치 실험](analysis-evidence.ko.md#gpu)은 이 중 전송과 제출 경과 시간만 분리했다 |
| 희소 격자·청크·스트리밍 | [복셀의 네 상태](../../../packages/rendering/src/representation/voxel.ts#L99), [점 계층 절단](../../../packages/rendering/src/representation/points.ts#L189), [페이지 관리](../../../packages/rendering/src/representation/residency.ts#L90)가 있다. 복셀 블록 내부는 조밀하다 | 소유 구역은 한 번만 합하고 이웃용으로 겹친 구역은 분모에서 뺀다. 누락 페이지와 지연 도착 시 보장 범위·재시도와 예산을 명시한다 |

[측정 결과](analysis-evidence.ko.md#cost)에서 256² 객체 행으로 평균과 개수를 읽는 비용이 19.30 ms였고 준비는 별도로 1.78 ms였다. 1,024²나 4,096²로 시간을 외삽하지 않는다. 동일한 선형 집계라도 매 픽셀을 객체로 유지할 필요가 있는지 먼저 판단한다. 조건별 상세 표본은 필요한 구역만, 집계와 정렬은 요약 행을 우선하는 실행 경로가 첫 비교 대상이다.

### 저장 단위와 실패 처리

- **추출 결과**의 재사용 조건은 원본 내용·의존 자산 판, 좌표·시각·물리 범위, 채널 해석, 요청 영역과 이웃, 유효 마스크·가중치, 재표본화, 분석식과 연산 판, 정밀도다. 동등성이 입증되지 않은 백엔드는 구분한다. [버퍼 소유권](../../../packages/rendering/src/features/field/raster.ts#L85)과 변경 이력을 지키지 않으면 동일 참조 검사로 내용 변경을 감지할 수 없다.
- **비교 결과**는 입력 Descriptor들, 특징 선택, 기준 순서, 거리·정규화 판에 의존한다. **최종 평가**에만 사용한 가중치를 바꾸면 추출은 재사용한다. 요약 Fingerprint 충돌은 [실제로 재현](analysis-ir.ko.md#declaration)됐다. 원본 동일성 검사나 접근 권한으로 사용하면 안 된다.
- **지표 행**은 원값·단위, 후보−기준, 크기, 허용량, 상태, 이전 판 대비 변화와 상세 결과 참조를 갖는다. 하한·상한·구간 위반은 부호도 유지한다. 서로 다른 단위를 섞어 순위를 낼 때는 명시한 기준량으로 나눈다. 양수 기준이 없을 때 상대값을 0으로 만들지 않는다.
- **Metrics와 Query**는 작은 수치·시계열과 필터·정렬을 담당한다. [메트릭 뷰](../../../packages/engine/src/metrics/query.ts#L14)는 숫자 또는 null을 읽는다. 큰 배열·그래프·오차 지도는 별도 형식으로 두고 실행 판과 접근 범위가 같은 조회에서만 연결한다. 후보별 고유 ID를 장기 계측 라벨로 무제한 발행하지 않는다. 범용 분석 CLI와 Descriptor 저장소는 설계 대상이다.

<a id="domains"></a>

## 5. 도메인 피처와 엔진의 접점

[동일 IR의 실행 결과](analysis-evidence.ko.md#domains)는 각 행의 표본 또는 대리 입력에 한정된다. 다음은 실험보다 넓은 피처 경계다. 모든 공급자가 같은 격자에 맞춘다는 전제는 두지 않는다.

| 도메인 | 이미 사용할 수 있는 읽기 경로 | 도메인이 보장할 의미와 후속 검증 |
| --- | --- | --- |
| Image | [격자 보간](../../../packages/engine/src/field/grid.ts#L15), [래스터 재표본화](../../../packages/rendering/src/features/field/raster.ts#L367) | 전송 함수, 선형 색, 프리멀티플라이, 픽셀 중심과 리사이즈 필터. 색 분포와 윤곽 검산을 분리한다 |
| Texture & Material | [채널 표본](../../../packages/rendering/src/features/material/bake.ts#L184), [고정 프로파일](../../../packages/rendering/src/features/material/research-quality.ts#L148) | 실측·추정 채널, 법선 방향과 기준면, 주기, 조명과 변위가 보이는 시편. [실제 PBR 반례](analysis-material.ko.md#relationship)로 검증한다 |
| Terrain & Landscape | [지형 표본](../../../packages/engine/src/analysis.ts#L25), 필드와 경사 | 면적과 표면적, 고도 영점, 북쪽, 유역 외곽 유출. 국소 경사로 전역 배수 연결을 대신할 수 없다 |
| Vegetation | [배치 후보 조회](analysis-ir.ko.md#transfer), [투영 피복](../../../packages/rendering/src/representation/statistics.ts#L107) | 종·연령, 중복 수관 투영, 살아 있는 개체와 후보의 구분, 경계 편향을 보정한 군집 |
| Geometry | [면적·부피·교차](../../../packages/engine/src/operation/analysis.ts#L56), [표면 근접 거리](../../../packages/engine/src/field/distance.ts#L88) | 닫힘·권선·축척과 표면 측도. 정점 밀도 변화에 무관한 표본과 양방향 거리, 가려진 영역을 대조한다 |
| Volume & Field | [볼륨 미분](../../../packages/engine/src/field/volume.ts#L406), [복셀 적분](../../../packages/rendering/src/representation/voxel.ts#L124) | Virtualized Field가 실제로 제공한 창, 벡터 역할, 결측, 간격과 미분 유효 범위. 점유와 광학 소광을 분리한다 |
| Fluid & Particle | [속도장과 발산](../../../packages/engine/src/field/volume.ts#L406), [입자 프레임](../../../packages/engine/src/vfx/frame.ts#L178) | 순간 속도와 이동 궤적, 질량 보존, 생성·소멸과 표본 시간. 단일 프레임으로 난류나 지속성을 판정하지 않는다 |
| Radiance | [선형 조명 층](../../../packages/rendering/src/lighting/layers.ts#L358)과 [관측 신뢰 정보](../../../packages/rendering/src/lighting/layers.ts#L316) | Virtualized Radiance의 노출 전 선형 단위, 입체각·방향, 표면 마스크와 이력. 기존 경로의 직접광 잔차나 해당 프레임의 기여 행을 영속 광원 식별자로 쓰지 않는다 |
| Physics | [제약 잔차](../../../packages/engine/src/constraints/index.ts#L258) | 비활성·위반·허용 오차, 단위와 부호, 힘과 변형의 기준 좌표. 평균 0인 위반 쌍을 검출해야 한다 |
| Gameplay | [월드 조회와 관측](analysis-ir.ko.md#transfer) | 접근 가능한 면적, 등장 기회와 노출 시간, 개체 중복, 사건의 주체. 실제 플레이 결과 없이 재미를 판정하지 않는다 |

**표현을 바꿀 때** [Virtualized Representation의 공급자](../../../packages/rendering/src/representation/providers.ts#L86)는 피복 오차 등 일부 보장만 전달한다. 표본의 원본 ID·표면 교차를 잃은 요약에는 해당 속성이 필요한 요청을 보내지 않는다. 스크린 공간의 64² 한 창을 비교할 수 있어도 세계 공간의 실제 간격이 같다는 근거가 되지 않는다. 다른 표현의 차이를 평가할 때는 공통 관측량과 손실 한계를 정하고 [공급 대조](../../../packages/engine/src/observation/match.ts#L76)를 거쳐 같은 영역·시점의 대조군과 비교한다.

**월드와 시계를 넘을 때** [월드 상태](../../../packages/engine/src/worlds/manager.ts#L76), 확정 시각과 실행 세대, 공간 변환을 함께 고정한다. 서로 다른 속도의 신호는 공통 구간에서 비교한다. 연속량에는 적법한 보간이나 적분, 이산 사건에는 시간 창의 개수와 노출량을 사용한다. 누락된 틱을 무변화로 가정하지 않는다. [서로 독립적으로 변하는 두 표의 거부 사례](analysis-ir.ko.md#limits)는 원자적으로 고정한 공동 입력이 필요한 이유다.

**편집기에서** [재질 선택과 비교 상태](../../../packages/editor/src/material-session.ts#L38), [소유자·판·내용을 확인하는 투영](../../../packages/editor/src/live/projection.ts#L39), [컨텍스트 연결](../../../packages/engine/src/context/compile.ts#L77)을 우선 사용한다. 이후 선택에 영역·축·스케일·프로파일 판을 더하면 원본·후보·열지도·그래프가 동일한 관측을 공유할 수 있다. 전역 스펙트럼을 잘라 국소 스펙트럼으로 표시하지 않는다. 선택 변경 중 늦게 도착한 결과는 다른 판과 섞지 않는 검증이 필요하다. 이 편집기 연동은 설계 후보다.
