# Spatial Analysis 01 Ultra · 실행 근거와 반례

2027-01-01 · [결론](analysis.ko.md) · [대응표](analysis-inventory.ko.md) · [아키텍처](analysis-architecture.ko.md) · [재현](#replay)

**관측값이 같아도 모양이 다를 수 있고, 점수가 올라도 화면은 그대로일 수 있다.** 아래는 이 두 가지를 구분하는 작은 실험이다. 공개 엔진 실행, 비교용 수학식, 기존 오프라인 도구, 독립 장치 실험을 분리했다. 시간은 이 작업본에서 측정한 표본이다. 결과 판정에는 시간 임계값을 사용하지 않았다.

<a id="controls"></a>

## 1. 지표가 무엇에 반응하는가

[controls.probe.mjs](controls.probe.mjs)는 한 변이 1 m인 64² 무채색 격자에 `0.5 + 0.25 cos(2π·8x/64)`를 기록한다. x는 0부터 시작하는 열 번호다. 기준과 한 조건만 바꾼 후보를 같은 Float32로 저장했다.

- [색 분포](../../../packages/rendering/src/features/material/research-metrics.ts#L25)는 8³ RGB 구간을, [휘도 에너지](../../../packages/rendering/src/features/material/research-metrics.ts#L42)는 2×2 블록 잔차의 스케일별 **비중**을 비교한다. TV는 정규화한 두 분포의 절대 차이 합의 절반이다. 합성 입력은 법선과 높이가 빠져 `material.compareMaterial`의 상태가 `incomplete`임을 단언했다. 진단값만 사용했다.
- [공개 공간 비교](../../../packages/rendering/src/representation/domains/spatial.ts#L75)는 평균 제거 후 두 축의 직접 DFT로 6옥타브 × 4방향의 **절대 전력**을 얻는다. 각 실험에서 대역 합과 모집단 분산 차이가 10⁻⁹ 미만이었다. 전력 오차는 대역별 절대 차이 합을 기준 총전력으로 나눈 값이다. x·y축 1, 2, 4, 8칸의 유효 쌍에서 상관계수 차이의 최댓값도 잰다. [현행 판정](../../../packages/rendering/src/representation/domains/spatial.ts#L180)의 한도는 차례로 0.1과 0.05다. 이 창을 위한 기준이며 물질 유사도 합격선으로 쓰지 않는다.

| 기준에서 바꾼 것 | 색 TV | 휘도 에너지 TV | 전력 오차 | 상관 최대차 | 해석 |
| --- | ---: | ---: | ---: | ---: | --- |
| 동일 입력 | 0 | 0 | 0 | 0 | 자기 대조 통과 |
| 전 채널 +0.125 | 0.625 | <10⁻¹⁵ | 0 | <10⁻¹⁵ | 평균을 제거한 경로는 색 이동을 놓친다 |
| 반복 경계, 반경 2, σ=1 흐림 | 0.125 | 8.31×10⁻⁹ | 0.440537 | <10⁻⁹ | 분산 0.031250 → 0.017483. 정규화로 진폭 손실이 사라진다 |
| 8 → 4 주기/m | 0.125 | 0.69029 | 2 | 2 | 총전력은 유지되나 대역이 바뀐다. 이 표본에서는 색 구간 점유도 바뀐다 |
| x 대신 y로 90° 전환 | 0 | 0 | 2 | 2 | 방향이 없는 요약은 회전을 놓친다 |
| 주기 이동 x+2칸 | 0 | 0.603553 | <10⁻²⁹ | 0.033549 | 블록 시작점은 이동에 민감하다. 비순환 상관은 끝점 쌍도 바뀐다 |

색 구간의 영향을 분리한 [두 값 줄무늬 대조](../composable-learning/texture-analysis/proposal.ko.md#probe)도 다시 실행했다. 2 m 정사각형 32²·64²·128²·256²에서 색 분포를 유지한 채 우세 주파수가 2 → 1 주기/m, 0.5 m 상관이 +1 → −1이었다. 주파수의 축과 크기가 중요하면 영상 축과 실제 길이를 함께 보존한다.

| 추가 대조 | 실제 관측 | 놓치기 쉬운 조건 |
| --- | --- | --- |
| 시드 7·17·29·47·71, 각 칸에 ±1/16 잡음 | 반경 주파수 16 이상 대역 합이 약 3.53×10⁻¹⁷에서 0.003088~0.003156으로 모두 증가 | 시드 간 값이 같다거나 잡음이 곧 올바른 디테일이라는 증거는 없다 |
| 1 m 구간에서 8과 56 주기/m를 점 표본화 | 64개 표본의 최대 차이 0, 128개에서 0.461940 | 64개에서 두 코사인은 겹친다. 공통 대역 제한과 저역 통과 후 축소가 필요하다 |
| 같은 16점을 16칸 간격에서 2칸으로 군집화 | 모든 셀에서 최근접 점까지의 평균 거리 0.095922 → 0.495763 m | 점 사이의 평균 최근접 거리와는 측도가 다르다. 점의 총개수만 보면 변화가 없다 |
| 가로 25칸 막대 → 25칸 T | 8방향 성분은 모두 1개, [오프라인 분기 계수](../procedural-material/catalog/improvement/structure.mjs#L43)는 0 → 1 | 성분 수만으로 분기를 설명할 수 없다 |
| 좌우 끝에 한 점씩 | 4방향 성분 수가 clamp 2, repeat 1 | 연결성은 경계 조건을 포함한다 |
| 행마다 밝기가 다른 판에서 첫 열만 +0.25 | 양 끝 열의 평균 절대차 0 → 0.25, 전력 오차 0.06152, 상관 최대차 0.11594 | 전력 단독 기준은 통과한다. 실제 타일은 내부 이웃 대비 경계 값과 기울기도 필요하다 |
| x=27에서 창을 두 패치로 분할 | 전력 배열 동일, 한 칸 수평 쌍 4,032개. 한 열 누락과 겹침 모두 거부 | [처리 경로](../../../packages/rendering/src/representation/domains/spatial.ts#L118)는 완전한 창을 복원한다. 타일별 전력 합으로 대체하지 않는다 |
| 10⁶ m와 그보다 1 mm 높은 좌표 | 두 실수가 Float32에서 같은 값으로 반올림 | 원점 분리나 차분은 정밀도 손실 전에 해야 한다 |

<a id="shape"></a>

### 모든 변위 쌍까지 같은데 연결성이 다른 경우

아래는 64² 이진 창에서 점유 부분만 잘라 각각 왼쪽 위로 옮겨 표시한 것이다. `#`은 1, `.`은 0이다.

```text
A+B       A−B
......#   ....#..
...#.#.   ....#.#
...###.   .###...
####...   .####..
..##...   ##.....
```

[구성 코드](controls.probe.mjs)는 세 점 집합 A와 네 점 집합 B의 모든 합과 차를 만든다. 두 결과 모두 중복 없는 12개 점이다. 두 집합에서 각각 순서 있는 변위 벡터 144개를 중복도까지 정렬해 정확히 대조했다. 같은 변위별 쌍 수를 푸리에 변환하면 같은 전력 스펙트럼이 나온다. 대역을 더 잘게 쪼개도 이 차이는 복구되지 않는다.

| 공간 비교 | 현행 결과 |
| --- | --- |
| 이진 히스토그램 | 두 창 모두 1이 12개, 0이 4,084개 |
| 전력 오차 / 상관 최대차 | 1.30×10⁻¹⁶ / 4.44×10⁻¹⁶, 통과 |
| [기존 래스터 연결 성분](../../../packages/rendering/src/features/material/runtime-raster.ts#L293) | 4방향 2개 대 3개, 8방향 1개 대 2개 |

균열·수로·도로의 연결을 보존하려면 임계값과 인접 규칙을 고정한 뒤 성분 크기·분기·경로를 독립적으로 비교해야 한다. 반대로 무작위 재질에 정확한 위치 일치를 강제할 이유도 없다.

<a id="domains"></a>

## 2. 한 선언을 서로 다른 표본에 적용했다

[domains.probe.mjs](domains.probe.mjs)는 1,277바이트의 연산 문서를 JSON으로 왕복하고 다시 컴파일한 **같은 계획**에 각 도메인의 행을 넣는다. 유효하고 양의 가중치를 가진 행 수, Σw, Σwv/Σw를 계산하고 유효 질량 0이면 평균을 null로 둔다. 수치 대조 허용 절대차는 10⁻¹²다. 표본 추출과 단위 해석은 각 어댑터가 맡는다. 도메인 간 평균을 서로 비교하지 않는다.

| 입력 경로와 조건 | 유효 수 / Σw | 결과 | 검증한 경계 |
| --- | ---: | --- | --- |
| 이미지 단일 채널 4², 간격 0.5 m, x방향 램프 | 16 / 4 m² | 평균 미분 0.75/m | [clamp 중앙차분](../../../packages/rendering/src/features/material/runtime-raster.ts#L140)은 가장자리 0.5, 안쪽 1 |
| 지형, 위와 값이 같은 높이 격자 | 16 / 4 m² | 평균 경사 45° | [지형 분석](../../../packages/engine/src/analysis.ts#L69)은 가장자리에서도 기울기 1. 각도 변환만으로 앞 필터와 같아지지 않는다 |
| [머티리얼 표본](../../../packages/rendering/src/features/material/bake.ts#L184) 4² | 16 / 4 m² | 높이 0.5 m | 별도 [경사면 교차 검산](verification.ko.md#plane)에서 양쪽 표본과 지역 평균도 대조 |
| 식생의 가상 투영 피복, 1 m² 전부와 3 m² 공터 | 2 / 4 m² | 피복 0.25 | [타일 병합](../../../packages/rendering/src/representation/statistics.ts#L136)과 같다. 식생 분류는 수행하지 않았다 |
| [상자 부피](../../../packages/engine/src/operation/analysis.ts#L56), 한 변 1·2 m | 2 / 2개 | 평균 약 4.5 m³ | 실제 4.499999999999999. 객체 가중과 표면적 가중 구별 |
| [복셀](../../../packages/rendering/src/representation/voxel.ts#L99), 한 변 0.5 m, 네 상태 각 1개 | 2 / 0.25 m³ | 알려진 영역 점유율 0.5 | 미상·미도착을 빈칸에 넣으면 0.25가 된다. 전체에 대한 보장 구간은 [0.25, 0.75] |
| [속도장](../../../packages/engine/src/field/volume.ts#L406) (−y,x,z) | 2 / 2점 | 발산 1/s | 두 지점에서 회전 벡터 (0,0,2)/s도 대조 |
| [VFX 입자 표본](../../../packages/engine/src/vfx/frame.ts#L178) 시드 42, 0.15초 | 8 / 8개 | 평균 y 2.114008 m | 해당 시각의 위치를 직접 더한 값과 대조. 궤적 안정성은 별도 |
| [두 광학 구간](../../../packages/rendering/src/representation/statistics.ts#L203)의 순서 두 가지 | 2 / 2경로 | 선형 신호 3.625 | 투과율은 같아도 앞뒤 순서에 따라 신호가 3, 4.25다. 실제 광원 측정은 제외 |
| [거리 제약](../../../packages/engine/src/constraints/index.ts#L258) [0,1] m, 입력 −0.25·1.25 m | 2 / 2개 | 부호 있는 평균 0 m | 둘 다 위반이며 각각 크기 0.25 m. 집계 전에 위반율과 크기를 보존한다 |
| 게임 월드의 두 구역, 각 2 m²로 가정 | 2 / 4 m² | 개체 0.75개/m² | 실제 query와 측정 프로세서가 준 1·2개를 사용. 면적은 시나리오 입력이다 |

[선언형 IR 실험](analysis-ir.ko.md#declaration)은 집계 외에 필드 읽기·조건·지역·다중 스케일·결합·비교·무참조 목표를 검사한다. 높이와 수분의 평균이 각각 0.5로 같은 두 입력에서 공분산은 +0.25 → −0.25 m였다. [같은 영역 함수](analysis-ir.ko.md#transfer)는 식생 후보 16개 중 4개를, 실제 게임 월드에서는 이동 전후 1개와 2개를 셌다. [실패 대조](analysis-ir.ko.md#limits)와 [실행량](analysis-ir.ko.md#updates)도 함께 기록했다.

<a id="materials"></a>

## 3. 실제 머티리얼에서 읽을 수 있는 변화

[원자료와 절차적 IR](analysis-material.ko.md#source) · [채널 위치](analysis-material.ko.md#relationship) · [세 시드](analysis-material.ko.md#seeds) · [조명 영상](analysis-material.ko.md#appearance)

Poly Haven 개발 자료 3종의 원본 맵 12개를 바이트 단위로 확인하고 기존 128² 평가 표본과 현재 절차적 그래프를 비교했다. 참조는 평가에서만 읽었다. 다음 결과는 `concrete_debris`의 통제 실험이다.

1. 거칠기만 1 m 순환 이동하면 높이·거칠기 각각의 분위수 오차는 0이다. 상하위 높이 20%의 거칠기 차는 −0.004961 → +0.000950으로 부호가 바뀐다. 채널별 목표를 전부 만족해도 결합 조건이 깨질 수 있다.
2. 생성 그래프 입력 하나를 바꾸면 세 시드에서 높이별 휘도차 오차가 줄고 법선 에너지 거리는 늘었다. 평면 EMSS가 상승한 시드는 하나였다. 어떤 크기의 입자에서 무엇이 바뀌었는지는 대역별 잔차를 추가로 요청할 사안이다.
3. 높이 기준면만 옮긴 별도 대조에서 높이 오차 1.444636 → 0.3151353 mm, EMSS 95.06192 → 95.53165였다. 변위를 적용하지 않는 평면·구 각각 세 광원의 CPU 영상에서 유효 픽셀 84,840개 중 RGB 변화는 0개였다. 저지대 연결 성분 수는 원본 212개, 후보와 보정 후 모두 47개였다.

이 결과는 관측 가설을 세울 수 있다는 근거다. 블라인드 지각 평가, 변위 렌더, 반복 최적화와 A/B/C 비용 절감은 이번 시험 범위에서 제외했다.

<a id="cost"></a>

## 4. CPU·메모리·데이터 이동

[cost.probe.mjs](cost.probe.mjs) · [개별 시간 원자료](cost-results.json)

Apple M1 Max arm64, Darwin 25.2.0, Node v22.16.0과 tsx에서 실행했다. 각 항목을 4회 예열한 뒤 21회 관측했다. 표는 밀리초 **중앙값 / p95**이며 각각 오름차순 11·20번째다. 짧은 호출은 원자료의 `batch`만큼 반복 후 나눈 값이다. GC를 강제하지 않았고 프로세스 부하와 실행 순서를 통제하지 않았다. 아래의 서로 다른 작업을 더해 종단 시간으로 쓰지 않는다.

| 작업 | 64² | 256² |
| --- | ---: | ---: |
| 비교용 JS Float32 순회, 평균과 0.5 초과 개수 | 0.00384 / 0.00434 | 0.08087 / 0.08341 |
| Float32를 객체 행으로 변환 | 0.10467 / 0.15988 | 1.77792 / 3.67667 |
| 준비된 행에 같은 두 결과를 구하는 `operation.execute` | 0.89800 / 1.30804 | 19.29508 / 20.63367 |
| 행 배열 JSON 직렬화 | 0.35104 / 0.37413 | 6.40583 / 6.69813 |
| Float32 평면 `slice` | 0.00184 / 0.00211 | 0.02373 / 0.03035 |
| 연속된 원소 바이트의 SHA-256 | 0.00828 / 0.00922 | 0.11023 / 0.11323 |
| 반경 2 흐림과 x 미분 전체 처리 | 2.01175 / 2.03317 | 35.20033 / 35.94567 |
| 중심 한 칸 편집과 국소 재평가 | 0.13917 / 0.18296 | 1.45683 / 1.83146 |
| 동일 객체의 직전 출력 반환 | 0.000046 / 0.000049 | 0.000044 / 0.000096 |

**무엇을 쟀는가.** 값은 `(i mod 128)/128`로 고정했다. 연산 문서 530바이트의 컴파일 시간은 제외했다. 두 집계 결과를 동일한 닫힌 식으로 검증했다. 직접 루프는 작은 검산 기준으로 입력 검증, 세션, 결과 계약의 비용을 재현하지 않는다. 행 경로 측정만으로 비용이 특정 단계에서 발생했다고 단정할 수 없다. 해시도 원시 바이트만 잰 것으로 내용 기반 캐시의 적중 시간이 아니다.

**할당과 재계산.** 한 평면은 각각 16,384 / 262,144바이트, 행 배열 JSON은 61,441 / 983,041바이트였다. 힙 객체의 크기와 구분한다. [편집](../../../packages/rendering/src/features/field/raster.ts#L136)은 버퍼를 복사하고 [필터 단계](../../../packages/rendering/src/features/material/runtime-raster.ts#L181)는 전체 크기의 출력을 할당한다. [국소 경로](../../../packages/rendering/src/features/material/runtime-raster.ts#L324)는 영향 반경 3으로 마지막 7², 직전 흐림 출력 9²칸만 다시 계산했다. 반경 공식과 입력 위치에서 구한 범위다. 중심 편집 1회, 두 필터 출력, 결과 편집 1회를 합하면 256²에서 새 Float32 배열의 데이터만 1 MiB다. 입력·출력의 유한성 검사도 전체를 순회한다. 이 수치는 누적 할당 하한이며 동시 상주량이나 최대 RSS를 측정한 값이 아니다. 직계 변경의 마지막 결과와 전체 재계산의 모든 셀이 일치했다. 형제 판으로 갈아타거나 연결 성분을 계산하면 새 계보로 전체 실행했다.

**공유와 직렬화.** 64² 창 하나에서 전력과 상관을 함께 읽으면 3.07254 / 3.55408 ms, 같은 입력에 공개 함수를 두 번 따로 부르면 6.05542 / 6.64633 ms였다. [직접 DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L75)의 두 안쪽 합은 64³ + 64×(64²−1) = 524,224항이다. 신호·실수·허수 Float64 배열과 삼각함수 표만 합쳐 99,328바이트다. 패치 소유권, 기타 JS 객체는 제외했다. [통계 타일](../../../packages/rendering/src/representation/statistics.ts#L264)의 이 입력에 대한 인코딩은 1,948바이트, 0.08600 / 0.10163 ms, 디코딩은 0.04733 / 0.07017 ms였다. 왕복 일치를 확인했다. 이 형식에는 원시 신호 전체가 없으므로 임의의 다른 분석식을 나중에 적용할 수 없다.

**Worker.** 이미 시작한 단일 Node Worker와 4 MiB Float32 버퍼를 왕복했다. 구조화 복제 0.75063 / 1.40596 ms, 양방향 소유권 이전 0.01896 / 0.02417 ms였다. 표식 값과 보낸 버퍼의 분리를 확인했다. 원본을 소유자가 계속 읽어야 한다면 이전 전에 복사 비용이 다시 발생한다. 실제 [배치 실행](../../../packages/engine/src/execution/batch-plan.ts#L115)의 권한·스냅숏·계산·작업자 시작 비용은 이 대조에서 빠졌다.

<a id="gpu"></a>

## 5. 브라우저의 독립 WebGPU 대조

[transfer.probe.mjs](transfer.probe.mjs) · [개별 시간 원자료](transfer-results.json)

헤드리스 Chrome 159.0.8154.113, Apple metal-3, fallback=false였다. Playwright로 로컬 빈 페이지 요청에 직접 응답했다. 0과 1인 u32 마스크의 첫 비트를 번갈아 바꾸고 256개씩 작업 그룹으로 더했다. 매번 부분합과 원본의 읽기 결과를 CPU 기대 개수와 대조했다. 유효성 오류가 없었다. 파이프라인 생성과 버퍼 할당 후 3회 예열했고 15회 중앙값을 기록했다.

| 격자 | 입력 → 부분합 바이트 | 쓰기+대기 | 계산 제출+대기 | 부분합 복사·매핑·슬라이스 | 원본 복사·매핑·슬라이스 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 256² | 262,144 → 1,024 | 0.2 ms | 0.4 ms | 0.3 ms | 0.3 ms |
| 1024² | 4,194,304 → 16,384 | 0.4 ms | 0.9 ms | 0.3 ms | 0.9 ms |

고정 순서로 매 단계 동기화한 브라우저 경과 시간이다. CPU 합산은 읽기 시간에서 제외했다. 작은 입력에서는 전송량이 1/256이어도 같은 중앙값이 나왔다. 명령 제출·동기화·매핑과 타이머 해상도를 포함하므로 장치 처리 시간이나 물리 버스 대역폭으로 환산하지 않는다. [엔진 제출](../../../packages/rendering/src/device/webgpu/device.ts#L600)과 [읽기 경로](../../../packages/rendering/src/device/webgpu/device.ts#L644)는 소스 대조만 했다. 엔진의 공간 분석 GPU 구현, CPU 대비 가속률, 부동소수점 일치 여부는 미검증이다.

<a id="replay"></a>

## 6. 재현 절차와 실행 범위

저장소 루트에서 의존성이 설치된 작업본을 사용한다. 기준 HEAD는 `24a12e1f`였으며 커밋 외 변경이 있는 작업본이다. 명령은 이 작업본의 소스와 패키지 진입점을 tsx로 읽는다. 배포 번들의 동일성은 시험하지 않았다.

```sh
set -e
node --import tsx docs/features/composable-learning/texture-analysis/probe.mjs
for f in probe ir.probe domains.probe controls.probe material.probe; do
  node --import tsx "docs/features/spatial-analysis/$f.mjs"
done
node --import tsx docs/features/spatial-analysis/inventory.check.mjs
node --import tsx docs/features/spatial-analysis/cost.probe.mjs
node docs/features/spatial-analysis/transfer.probe.mjs
```

`material.probe.mjs`에는 [PH04 로컬 원본과 평가 표본](analysis-material.ko.md#replay)이 필요하다. 해당 입력이 없다면 그 명령을 제외하고 실제 재질 검증을 미실행으로 구분한다. 장치 대조는 로컬 Chrome과 WebGPU가 필요하다. 숫자 대조는 스크립트의 단언을 우선하며 비용은 매 실행에서 달라진다.

아래 명령은 zsh 또는 bash에서 실행한다. **기존 시험 225건 통과, 실패·취소·건너뜀·보류 각각 0건**이었다. 이 한 실행으로 집계했다. 검산 스크립트와 개별 재실행을 더하지 않았다.

```sh
node --import tsx --test --test-concurrency=3 \
  tests/{operation-execution,operation-multi,operation-multi-edits,operation-domains,multi-world-clock,multi-world-manager,progressive,metrics-query,metrics-window,analysis,operation-analysis,operation-analysis-geometry,composition-field-batch,composition-field-surface,modeling-distance-volume,modeling-surface-volume,metric-expression-projection,metric-expression-publication,composition-observation-rate,composition-streaming,composition-projection,progressive-material,metrics-worlds,context-observation}.test.ts \
  tests/execution-batch.test.mjs packages/editor/tests/material.test.ts \
  packages/rendering/tests/{virtualized-gi/p3,material-displacement,procedural-research-quality,procedural-research-evidence,procedural-research-benchmark,representation-domains-spatial,representation-domains-statistics,representation-domains-points,representation-domains-voxel,representation-stream,representation-planner,procedural-runtime-fields,lighting,device-recording,representation-device}.test.ts \
  docs/features/procedural-material/catalog/improvement/measurement.test.mjs
```

[실제 배치 시험](../../../tests/execution-batch.test.mjs), [에디터 세션](../../../packages/editor/tests/material.test.ts), [다중 월드 시계](../../../tests/multi-world-clock.test.ts), [기록 장치 기반 조명 시험](../../../packages/rendering/tests/virtualized-gi/p3.test.ts) 등 선택한 경로에 한정한다. 전체 엔진 회귀, 프로덕션 빌드, 원본 재디코딩, 엔진 GPU 분석, 원격 대규모 배치, SIMD/WASM 성능과 사용자 지각 평가는 확인하지 않았다.
