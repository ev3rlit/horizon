# Spatial Analysis · P0~P3 통합 개발 순서

[03 Ultra 한 번으로 실행할 요청](contract.ko.md#implementation) · [작업 현황](progress.ko.md) · [기능별 근거와 담당 시험](coverage.ko.md) · [검증 명령](acceptance.ko.md#commands)

03의 실행 단위는 피처 전체다. 순서는 **읽기와 의미 고정 → 두 도메인의 CPU 전체 대조 → 구조·스케일 → 분할·장치 → 시간·표현·사용 경로**다. 앞 단계의 시험이 통과하면 같은 작업에서 다음 구현을 시작한다. 사용자에게 페이즈별 승인을 요청하지 않는다.

## 1. 시작점과 작업 분리

1. [규칙](../../../AGENTS.md)과 [개발 모드](../../../rules/development-mode/README.md)를 확인한다. 작업본에서 사용자가 이미 변경한 파일과 생성물을 식별한다. [01 검산과 02 교차 대조](progress.ko.md#commands)를 먼저 다시 실행한다. 변경 전 결과·입력 판·장치·비용·실패를 보존한다. 입력이 바뀌었다면 기존 수치를 새 값으로 덮어쓰지 않는다.
2. 기존 API는 [공식 조회 절차](../../../rules/engine-usage/README.md)로 찾고 공개 진입점과 실제 공급자를 대조한다. 입력 목록과 대조 계산, 공통 계획, 도메인 공급자, 실행 장치와 UI는 소유 파일을 나눈다. 선언·에러·호환성 규약을 먼저 합의하고 서로 독립적인 구현·시험은 병렬로 진행한다. 같은 공개 파일의 내보내기와 버전 변경은 한 곳에서 합친다.
3. 파일을 옮길 때는 현재 함수의 특성 시험부터 작성한다. 같은 결과가 확인된 시점에만 기존 호출을 새 내부 구현으로 연결한다. 기존 경로의 결과형·계산순서·레거시 영점과 임계값은 보존한다. 엄격한 새 조건은 새 요청 경계에서 검사한다.
4. 각 단계에서 [대응표](coverage.ko.md)의 해당 이름을 시험 데이터와 연결한다. 성공·합성·별칭·지원 거부를 구별한다. 조사한 305개 이름을 일괄 내보내지 않는다. 새로운 코어 연산이 필요한 경우 [헌법](../../../rules/constitution/README.md) §15.1의 실패 입력과 §5.1의 판단 근거를 먼저 보존한다.

<a id="p0"></a>

## 2. P0 · 재생 가능한 2D 관측과 평가

**선행**은 PH04 매니페스트, 기존 절차적 IR, 지형 통제 입력, 현행 여섯 검산의 기준값이다. 파일 공급이 없어도 합성 격자로 독립 시험을 진행하되 A06과 A11의 실제 재질 필수 증거는 남겨 둔다.

| 순서 | 03에서 변경할 위치와 연결 | 인수와 실패 시 경계 |
| --- | --- | --- |
| 0.1 선언 | [기존 Operation](../../../packages/engine/src/operation/plan.ts#L39)의 입력·컴파일·실행에 `packages/engine/src/observation/analysis/{index,profile,compile}.ts`를 연결한다. [공개 표기 · 02 작업본](baseline.ko.md#L19) (`../../../rules/api-naming/README.md`)에 맞춰 [패키지 내보내기](../../../package.json) `./observation/analysis` → `./dist/core/observation/analysis/index.{js,d.ts}`, [소스 경로](../../../tsconfig.json#L27)와 API 검색을 함께 갱신한다 | A01. 소스와 빌드한 소비자가 같은 선언을 읽어야 한다. 전개한 행 표현을 대조 기준으로 두고 새 하위 경로와 기존 최상위 이름의 충돌을 검사한다 |
| 0.2 입력 | 같은 디렉터리의 `source.ts`에서 [요구 대조](../../../packages/engine/src/observation/match.ts#L54), [판 고정](../../../packages/engine/src/observation/index.ts#L44), [단위](../../../packages/engine/src/units/catalog.ts), [페이지 수명](../../../packages/engine/src/observation/pages.ts#L92)을 합친다. 좌표·채널·변환과 공급자별 읽기 표를 확인하고 요청한 창만 바인딩한다 | A02·A10. 결합 실패는 실행 전에 끝낸다. 권한 부족을 전체 복사로 우회하지 않는다 |
| 0.3 수학 | 아래 이전 순서대로 정규화·병합·상관·기울기·전력·기본 성분을 구현한다. `analysis/execute.ts`가 의존성을 잘라 내고 완전한 CPU 기준을 실행한다. 타일 소유 범위·쌍 수·영향 반경·전역 의존 표시는 처음부터 기록한다 | A03~05·09. 위상·동률·상수·마스크·물리 간격이 일치하지 않는 대체 실행은 끈다 |
| 0.4 첫 사용자 | [기존 표본화](../../../packages/rendering/src/features/material/research-samples.ts#L104)와 [절차적 래스터](../../../packages/rendering/src/features/material/runtime-raster.ts#L295)의 채널 공급자를 rendering 쪽에 둔다. [지형 표본](../../../packages/engine/src/analysis.ts#L25)은 기존 API에서 공급한다. 같은 D를 호출하고 [생성 포트 하나](contract.probe.mjs#L199)만 바꾼 영향을 기록한다 | A06·11. 참조의 색 전달 함수, 높이 영점, 법선 축, 면적을 입력으로 고정한다. 필수 맵을 잃은 경우 미측정으로 둔다 |
| 0.5 기록과 질의 | `analysis/{descriptor,compare,evaluate,store}.ts`에서 참조·목표·비용을 분리한다. 파일 I/O는 호스트 저장 포트가 맡는다. [측정식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`)과 [조회 권한 · 02 작업본](baseline.ko.md#L13) (`../../../packages/engine/src/metrics/measurement-access.ts#L96`)에 집계만 보낸다. CLI의 [스키마](../../../packages/cli/src/command-schema.ts)·[명령](../../../packages/cli/src/core-command.ts)·[조회](../../../packages/cli/src/inspection.ts)·[실행](../../../packages/cli/src/main.ts)을 [사용 예](contract.ko.md#record)까지 연결한다 | A07·08. 실행 세션이 없는 새 프로세스에서 조회한다. 파일 손상·쓰기 실패 시 이전 목록으로 복귀하고 무권한 상세 보기를 막는다 |

### 공통 수학을 옮길 순서

| 기존 경로 | 03의 공통 부분과 기존 호출자에 남기는 부분 | 동등성 검증 |
| --- | --- | --- |
| [재질 Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70), [공간 통계의 의존](../../../packages/rendering/src/representation/domains/spatial.ts#L2) | `packages/engine/src/observation/math/moments.ts`로 유효쌍·중심합을 추출한다. [렌더링 경계](../../../packages/rendering/src/engine.ts#L38)를 거쳐 기존 두 호출자가 사용한다. 기존 반환형의 상수 처리와 대역별 거리는 유지한다 | 잘린 변위·상수·한 쌍·마스크·음의 상관. 새 공간 통계에서 재질 연구 모듈을 가져오지 않는다 |
| [색 분포](../../../packages/rendering/src/features/material/research-metrics.ts#L26), [분위수](../../../packages/rendering/src/features/material/runtime-raster.ts#L281), [시계열](../../../packages/engine/src/metrics/query.ts#L29) | `math/distribution.ts`에 공통 구간과 순위 선택만 둔다. 메트릭의 시간 창·기존 분위수 정의, 감마와 알파·마스크는 각 호출자가 선택한다 | 마지막 경계, 짝수, 동률, 빈칸, 가중치, 과거 EMSS 값. 다른 순위 정의를 같은 기본값으로 바꾸지 않는다 |
| [수면 푸리에](../../../packages/rendering/src/features/water/fourier.ts#L14), [직접 변환](../../../packages/rendering/src/representation/domains/spatial.ts#L76) | `math/fourier.ts`에 CPU 복소 변환만 둔다. 기존 무정규화 역변환은 유지한다. 순변환은 입력 켤레 → 역변환 → 출력 켤레다. 수면용 WGSL과 불변 24대역 포장은 각 소유자에 둔다 | 임펄스·상수·단일 사인·이동·역변환, Parseval, 작은 직접합. 기존 64² 경로의 요약 유지 |
| [래스터 영향](../../../packages/rendering/src/features/field/raster.ts#L177), [라벨·필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L264), [3D 미분](../../../packages/engine/src/field/volume.ts#L328) | `math/neighborhood.ts`는 인덱스·반경·차분·인접만 공유한다. 생성의 편집 계보·클램프·레이아웃과 관측의 판·결측은 분리한다. 형식·경계가 다른 구현은 각자 유지한다 | 생성과 관측에서 동일 신호를 돌려 기존 맵·단위·편집 영향·경계가 같은지 본다. 성분별 정수 ID는 기존 Float32 출력과 지원 범위에서만 맞춘다 |

**P0 통과**는 A01~A11과 변경한 기존 경로의 회귀 통과다. 도메인별 숫자의 차이, 실제 표본 수, 추가 조회 0회와 격리 재생을 증명한다. 대규모 재현이나 04의 선호 평가는 수행하지 않는다.

<a id="p1"></a>

## 3. P1 · 구조, 점, 스케일과 점진 평가

**선행**은 P0의 표본 기하·유효성·전역 의존성·부족한 공급 표현이다. 실행에 필요한 알고리즘과 지표를 [상세 규약](coverage.ko.md#routes) 순서로 연결한다.

1. `observation/math/`에 형태 필터, 정수 라벨과 경계 그래프, 텐서·축 방향, 이웃과 피라미드의 공통 함수를 둔다. [연결 사례](analysis-evidence.ko.md#shape)를 기본 회귀로 유지하고 [오프라인 분기 계산](../procedural-material/catalog/improvement/structure.mjs#L43)은 대조에만 쓴다. A12를 실행한다.
2. `observation/analysis/`의 스케일 계획에 원래 측도·유효 대역·필터 오차와 보류 이유를 붙인다. [표현 선택기](../../../packages/rendering/src/representation/planner.ts#L113)는 요구를 만족할 다음 공급자를 고른다. 점수 하나로 해상도를 올리거나 버리지 않는다. A13에서 정밀 결과와 결정이 다르면 조기 판정부터 끈다.
3. 지형·식생은 기존 도메인이 공급하는 높이·점과 수관을 입력으로 사용하고, 재질은 같은 분석식에 물리적 균열·입경·채널 관계를 더한다. 각각 A14·15·16에서 방위, 누락 경계, 중복 개체와 원본 PBR 관계를 대조한다. 공통 모듈은 식생·머티리얼의 이름을 알 필요가 없다.

**P1 통과**는 A12~A16과 P0 재실행이다. 오판·보류·정밀 재요청 수를 분리한다. 증명되지 않은 보간이나 조기 판정을 중지해도 CPU 정밀 경로는 유지한다.

<a id="p2"></a>

## 4. P2 · 분할, 갱신, 장치와 추가 공급자

**선행**은 정확한 전체 CPU 경로와 특징별 영향·병합 규약이다. 분할 크기와 실행기 선택을 선언 내용과 분리한다.

1. [페이지](../../../packages/engine/src/observation/pages.ts#L92)와 [상주 관리](../../../packages/rendering/src/representation/residency.ts#L167)에 소유 구역과 이웃 대여를 연결한다. `analysis/`의 스트리밍 계획은 요청별 바이트 한도 안에서 소유권 표를 만든다. [복셀](../../../packages/rendering/src/representation/voxel.ts#L99)의 미상·미도착을 구별한다. A17과 A05를 다시 실행한다.
2. [기존 변경표](../../../packages/engine/src/composition/materialized.ts#L204), [래스터 편집](../../../packages/rendering/src/features/field/raster.ts#L250), [부분 통계](../../../packages/rendering/src/representation/statistics.ts#L240)를 입력 판별로 연결한다. [누적 전용 연산](../../../packages/engine/src/progressive/fold.ts#L7)에 교체 내역을 보내지 않는다. A18은 첫 결과·직계 변경·형제 판·이력 만료를 각각 전체 실행과 비교한다.
3. [실행 배치](../../../packages/engine/src/execution/batch-plan.ts#L115)에 취소 가능한 독립 후보와 읽기 수명을 연결한다. WebGPU는 [제출](../../../packages/rendering/src/device/webgpu/device.ts#L600)·[판독](../../../packages/rendering/src/device/webgpu/device.ts#L644)을 통해 부분합을 확인한다. WebGL 2 대체 경로도 실제 실행한다. A19~20과 [비용 측정](acceptance.ko.md#cost)을 완료한다. 오류가 난 가속 경로는 자동 선택에서 제외한다.
4. [기하](../../../packages/engine/src/operation/geometry.ts), [볼륨](../../../packages/engine/src/field/volume.ts#L406), [광학 구간](../../../packages/rendering/src/representation/statistics.ts#L203)과 [조명 계층](../../../packages/rendering/src/lighting/layers.ts#L358)을 해당 도메인에서 연결한다. 원래 기하·벡터·방향·노출의 손실을 표시한다. A21~23을 실행한다.

**P2 통과**는 A17~A23 및 P0~P1 회귀다. 실제 GPU 부분합과 작업자 실패 복구를 입증한다. 기록 장치나 CPU 대체 성공으로 실장치 경로를 통과시키지 않는다.

<a id="p3"></a>

## 5. P3 · 시간, 평가 근거, 표현과 편집기

**선행**은 확정 판과 시간, 추출 노드별 손실, 취소·조회 권한과 실장치 계측이다.

1. [월드 시계](../../../packages/engine/src/worlds/clock.ts#L32)와 [관측 보간](../../../packages/engine/src/observation/index.ts#L128)을 연결한다. 시간 창·사건·세대와 실제 확정 시각을 별도 키에 둔다. A24에서 입력의 시간축만 바꿔 비교한다.
2. 재질 도메인에 고정 특징과 [독립 판정](../../../packages/rendering/src/features/material/research-benchmark.ts#L193)을 연결한다. 평면 위상은 `observation/math/`에서 전경과 배경의 임계 단계별 병합을 추적한다. A25~26에서 화면에 보인 채널과 측정되지 않은 채널, 일반화할 수 없는 차원을 구별한다.
3. [표현 요구](../../../packages/rendering/src/representation/contract.ts#L16), [물리 제약](../../../packages/engine/src/constraints/index.ts#L258)과 실제 월드 질의에서 A27~28을 실행한다. [에디터 선택](../../../packages/editor/src/material-session.ts#L38)·[Projection](../../../packages/editor/src/live/projection.ts)에 같은 요청을 연결한다. A29에서 하나의 선택으로 세부 조회와 지도가 함께 바뀌는지 검사한다.
4. A30에서 별도 프로세스의 배포 진입점, CLI, 에디터, 저장소와 권한 철회를 통합한다. 공개 이름·예제·검색 결과·타입·문서 연결을 동기화하고 전체 A01~30과 변경 경로의 기존 회귀를 다시 실행한다.

<a id="resume"></a>

## 6. 통합, 복구와 다음 단계

```sh
npm run check
npm run build:core
node --input-type=module -e "import * as analysis from 'everlight-engine/observation/analysis'; console.log(Object.keys(analysis))"
node --import tsx packages/cli/src/main.ts find api profile --module everlight-engine/observation/analysis --limit 1
```

이 명령은 **03의 추가 검사**다. 소스·배포 하위 경로, API 조회와 명령 스키마가 일치해야 한다. [실제 기존 회귀 목록](progress.ko.md#commands)과 [신규 인수 명령](acceptance.ko.md#commands)을 모두 사용한다. 루트 타입 검사가 포함하지 않는 워크스페이스는 해당 패키지의 검사도 실행한다. 코어의 정적 의존 그래프가 rendering·재질 연구·CLI·에디터로 이어지지 않는지 재수출과 타입 참조까지 검사한다.

각 통과점에서 선언·구현·입력 판, 시작·종료 상태, 마지막 정상 근거, 실패 재현 명령과 영향받는 다음 시험을 [진행 기록](progress.ko.md)에 남긴다. 재개할 때는 달라진 입력과 코드에 의존하는 첫 시험부터 다시 시작한다. 저장 오류는 임시 조각만 폐기하고, 연산 오류는 해당 계획의 게시를 멈춘다. 사용자의 작업본을 되돌리지 않는다. 독립된 단계는 계속 진행하되 필수 실패를 건너뛴 채 피처를 완료하지 않는다.

03의 완료 조건은 위 통합과 회귀, 고정 실행 환경·지표·예산 원장 인계다. 이후 [04의 한도와 판정](acceptance.ko.md#pilot)을 적용하고 [05의 독립 재현](acceptance.ko.md#final)에서 최종 확정한다.
