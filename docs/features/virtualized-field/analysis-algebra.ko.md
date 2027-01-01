# Virtualized Field System의 수학적 의미와 연산

**01 Ultra · P0~P4**　[피처 안내](README.md) · [전체 분석](analysis.ko.md) · [제안서 §8](proposal.ko.md#s8) · [첨부 원문](original.ko.txt)

같은 위치의 두 수를 더할 수 있는지 결정하는 정보부터 공통화할 수 있다. 두 값이 같은 셀에서 읽은 모래 밀도라도 한쪽이 다른 쪽을 그리기 위한 복제본이면 더할 때 질량이 두 배가 된다. 반면 공간이 다른 두 격자도 같은 시각, 같은 물질의 서로 겹치지 않는 몫을 적분했다면 단위를 맞춰 합산할 수 있다. 아래에서는 **무엇에 대해, 어떤 양을, 어느 판에서, 어떤 측도로 읽었는가**를 먼저 따진다.

<a id="meaning"></a>

## 1. 무엇을 Field라고 부를 수 있는가

고정된 세계·세대·판 `r`에서 읽기는 부분함수 `Fᵣ : D ⇀ C`로 본다. `D`는 위치·시각·방향·파장·속도 등 질문에 필요한 축과 범위, `C`는 답이 속하는 타입과 단위·좌표 역할·허용 연산이다. 저장되지 않았거나 허가되지 않은 점은 0과 다르다. 품질·근거·유효 구간·실패는 값과 함께 전달해야 한다. [관측 허가](../../../packages/engine/src/observation/index.ts#L44)와 [근사 조건](../../../packages/engine/src/observation/match.ts#L54)은 이미 이 중 일부를 검사한다.

**상태** `Sᵣ`는 다음 변화와 약속한 관측을 재현하는 데 필요한 정보다. `Fᵣ(d) = read(Sᵣ,d)`여도 역함수는 보통 없다. 같은 온도장에 서로 다른 유속이 대응하면 다음 온도장이 다르다. 해석적 바람처럼 시각이 입력인 순수식은 이력을 저장할 필요가 없고, 소성 변형처럼 경로에 좌우되는 상태는 관측하지 않는 동안에도 이력과 변화 책임을 유지해야 한다. [월드의 변경 후보](../../../packages/engine/src/worlds/execution.ts#L20)와 [표시 시각 입력](../../../packages/rendering/src/features/field/fields.ts#L145)을 구분하는 이유다.

- **Entity**는 어떤 개체가 이어지는지, **Collection**은 어느 개체·행이 얼마씩 기여하는지, **Field**는 주어진 좌표나 조건에서 무엇을 읽는지에 답한다. 같은 모래알을 세 관점으로 기술할 수 있다. 개체를 질량 기여 행으로 옮길 때 ID를 유지할 수 있다. 셀 합으로 줄인 뒤에도 역추적하려면 별도 대응표가 필요하다. [행 읽기와 목록 구성](../../../packages/engine/src/operation/index.ts#L39), [집계](../../../packages/engine/src/operation/collection.ts#L289), [공간 읽기](../../../packages/engine/src/field/operations.ts#L12)가 이미 분리되어 있다.
- 이 세 관점은 서로 배타적이지 않다. 제약, 접촉 관계, 이벤트 순서, 쓰기 효과는 세 관점의 값 사이에 작용하는 규칙이다. 두 물체의 접촉 충격량을 위치별 벡터로만 남기면 반작용을 어느 상대에 적용할지 잃는다. 반대로 임의의 표를 ID에 대한 함수로 재해석해도 공간의 거리·미분·적분이 생기지 않는다.

| 수학적 대상 | 읽기와 합성의 조건 | 동치가 깨지는 예와 구현 단서 |
| --- | --- | --- |
| 스칼라·벡터·텐서 | `T(x)`, `u(x)`, `σᵢⱼ(x)`의 단위와 기저를 보존한다. `x′=Ax+b`에서 벡터는 `Au`, 스칼라의 기울기는 `A⁻ᵀ∇T`. 직교 기저 회전 `Q`에서 2차 응력은 `QσQᵀ`. | [역전치](../../../packages/engine/src/field/volume.ts#L323)와 [Flow 성분 일치](../../../packages/engine/src/field/volume.ts#L76)는 재사용한다. 폭 3이 점·속도·법선을 구별하지 못하고 [폭 4 제한](../../../packages/rendering/src/features/field/fields.ts#L354)은 일반 3×3 응력의 변환 법칙을 제공하지 않는다. |
| 연속·이산·해석적 장 | 정의역이 연속인지, 값이 연속인지, 닫힌 식으로 계산하는지는 별개다. 절댓값은 식과 연속성이 있어도 원점에서 미분 불가능하다. 격자점·셀평균·면유량도 다르다. | [삼선형 복원](../../../packages/engine/src/field/volume.ts#L56)은 구간별 미분을 준다. 복셀 [셀 중심 읽기](../../../packages/rendering/src/representation/voxel.ts#L77)는 셀 적분이 아니다. |
| 부호 거리장 | `±inf ‖x−y‖`에서 `y`는 표면 위다. 거리의 단위, 안팎 부호, 경계와 최근접점의 유일성을 명시한다. 정확한 유클리드 거리의 기울기 크기는 매끄럽고 미분 가능한 곳에서 1이다. | [구·폐곡면](../../../packages/engine/src/field/volume.ts#L224)을 쓸 수 있다. 비균일 확대 후 원래 거리만 역조회하면 길이가 틀린다. [변환된 메쉬로 다시 준비](../../../packages/engine/src/field/volume.ts#L264)하는 경로가 있다. |
| 의미장 | 재질 ID, 점유, 위험 등급에는 등가·우선순위·집합·판정처럼 의미에 맞는 연산만 허용한다. 확률 벡터로 바꾸려면 각 범주의 정의가 필요하다. | ID 2와 4 사이에 3번 재질이 생길 이유가 없다. [복셀의 미상·미가용](../../../packages/rendering/src/representation/voxel.ts#L9)과 [경계 판정 보류](../../../packages/engine/src/observation/match.ts#L100)를 0으로 치환하지 않는다. |
| 확률분포·확률장 | `Pₓ`는 한 점의 확률법칙, `X(x,ω)`는 같은 실현 `ω`에서 여러 점을 함께 읽는 확률장이다. 밀도는 기준 측도에 대해 비음수이며 적분이 1이다. 강도·질량은 정규화 전 총량도 필요하다. | 두 점이 각 ½ 확률로 1이어도 동일 동전이면 동시 1의 확률 ½, 독립이면 ¼이다. [시드 잡음](../../../packages/engine/src/field/volume.ts#L365)이 임의의 결합법칙을 보장하지 않는다. |
| 위상공간 분포 | 질량 기준 `f(x,v,t)`에서 `ρ=∫f dv`, `p=∫vf dv`, `K=½∫‖v‖²f dv`. 개수 기준이면 질량 가중이 필요하다. 입자는 유한 개의 점질량으로도 표현한다. | 총 1 kg이 정지했을 때와 0.5 kg씩 ±1 m/s로 갈 때 질량·평균속도는 같고 운동에너지는 0과 0.5 J다. [집계](../../../packages/engine/src/operation/collection.ts#L304) 후 평균속도만으로는 복원할 수 없다. |
| 방향·스펙트럼 장 | `Lλ(x,ω,t)`의 방향은 구면, 파장은 대역 폭을 가진다. 방향을 표면에서 광원 쪽으로 잡으면 복사조도(W/m²)는 입사 반구와 파장에 대해 `Lλ max(0,n·ω) dΩ dλ`를 적분한 값이다. [pbrt §4.1](https://pbr-book.org/4ed/Radiometry,_Spectra,_and_Color/Radiometry) 축을 주파수로 바꾸면 밀도에는 `abs(dλ/dν)`가 필요하다. [pbrt §2.4](https://pbr-book.org/4ed/Monte_Carlo_Integration/Transforming_between_Distributions) | 단순 RGB 합, [파도 스펙트럼](../../../packages/rendering/src/features/water/spectrum.ts#L233), [방향과 대역을 검사하는 타일](../../../packages/rendering/src/representation/statistics.ts#L19)은 서로 교환 불가다. 온도 변화에는 흡수율과 면적·시간도 필요하다. |

### 최소한의 공통 의미

1. **선언과 읽기** — 입력 축, 값의 역할·단위, 원본의 판과 유효 범위, 필요한 입력과 오류를 드러낸다. 좌표와 시각을 주면 값을 읽을 수 있어야 한다. 격자·입자·식은 가능한 공급 방식이다.
2. **순수 합성** — 값에 함수 적용, 같은 질문에서 답을 묶어 계산, 질문을 변환해 재조회하는 세 가지로 나눠 본다. `g(F(x))`, `h(F(x),G(x))`, `F(φ(x))`는 다시 장으로 읽힌다. 범위와 판의 교집합이 없으면 합성을 거절하거나 변환 근거를 요구한다.
3. **측도에 따른 축소** — `Σwᵢqᵢ`, `∫q dμ`에서 가중치가 질량·부피·면적·확률 중 무엇인지 명시한다. 단순 합과 정규화 평균을 구별한다. 빈 영역의 합 0과 정의되지 않은 평균을 구별해야 한다. [합·평균](../../../packages/engine/src/operation/collection.ts#L159)과 [관측 통계 병합](../../../packages/rendering/src/representation/statistics.ts#L136)이 출발점이다.
4. **변화와 결합** — `(Sᵣ,입력 구간) → (후보 상태,전달량,효과)`와 후보 확정을 분리한다. 읽기 횟수가 쓰기 횟수를 결정하면 캐시와 지연 실행이 물리를 바꾼다. [기존 준비·확정](../../../packages/engine/src/execution/lane.ts#L449)을 우선 검토한다.

이는 의미를 나눈 목록이다. 각 항목을 새 함수나 IR 명령으로 일대일 대응시킬 근거는 없다.

### 경계, 해상도와 보존

고정된 제어체적의 양 `Q=∫ρ dV`에 대해 `ΔQ=∫∫s dV dt − ∫∫J·n dA dt`다. 이웃 셀은 같은 면의 같은 시간 적분을 반대 부호로 쓴다. `J=ρu`이면 `∂ₜρ+u·∇ρ=−ρ∇·u+s`다. 역추적만으로 우변의 압축 항을 반영하거나 이산 합계를 보장할 수 없다. [기존 이류 반례](verification.ko.md#transport)에서 영역 이탈이 0이어도 1 kg이 0.5 kg으로 줄었다.

경계값 지정, 법선 유량 지정, 주기 연결, 개방 유출, 충돌 반사 중 어떤 경계를 적용할지 변화 법칙이 정한다. [조회 거부와 끝값 고정](../../../packages/engine/src/field/scalar.ts#L51)만으로 벽의 무유량이 보장되지 않는다. 침투·상변화는 성분별 원천과 도착량을 동시에 기록해야 한다. 질량이 맞아도 운동량 교환과 열·일·복사까지 포함한 에너지 수지는 별도다.

격자 간격, 차분 폭, 관측 영역의 크기, 물리 시간 간격, 화면 갱신 간격은 독립 변수다. 이동 거리 `‖u‖Δt`가 셀 폭을 넘으면 이웃 한 겹만으로 갱신하는 방식은 필요한 입력을 놓칠 수 있다. [구간 읽기](../../../packages/engine/src/execution/lane.ts#L248)에서는 순간 속도와 누적 충격량을 구분한다. 같은 충격량을 두 번 읽어 적용하는 실수는 보간으로 고칠 수 없다. 구체화는 정해진 질문에 답할 표현을 얻는 일이고, 집계는 정보를 버릴 수 있는 축소다. 표시를 위해 만든 표본을 다음 물리 단계의 원본으로 삼으려면 손실과 쓰기 권한을 따로 심사해야 한다.

<a id="inventory"></a>

## 2. §8의 70개 이름을 기존 연산과 대조

[기존 리뷰](review.ko.md#inventory)에 이어 원문·개정안에서 쉼표로 묶인 이름도 분리했다. ① 직접 사용, ② 합성, ③ 기존 기능 확장 필요, ④ 명시적 변환, ⑤ 새 기본 연산 검토 대상, ⑥ 현재 경로로 요구 충족 불가다. 한 행의 여러 번호는 적용 범위가 다르다. 마지막 열에는 현행 검사와 아직 추가로 요구해야 할 조건을 구분해 적었다. **거절해야 한다**는 분석상 요건이며 현행 런타임의 오류를 뜻하지 않는다.

공식 CLI로 `node --import tsx packages/cli/src/main.ts find guide 'field' --limit 3`, `get api --module everlight-engine/field`, `find api 'distribution' --limit 14`, `get api --module composition`을 확인하고 [Field 공개 진입점](../../../packages/engine/src/field/index.ts#L13), [Operation](../../../packages/engine/src/operation/index.ts#L10), [Rendering Field](../../../packages/rendering/src/features/field/index.ts#L13), [Representation](../../../packages/rendering/src/representation/index.ts#L2)의 내보내기와 본문을 대조했다. 표에서 `field`는 `everlight-engine/field`의 이름 있는 3D 객체, `field.scalarField`, `field.sampleField`, `field.elevationPatch`는 모듈 전체를 `import * as field`로 가져왔을 때의 표기다. `features`와 `representation`은 각각 `@everlight/rendering/features`와 `@everlight/rendering/representation`이다. `waveform`은 `everlight-engine/signals`의 이름 있는 객체다. `operation.math`와 `operation.collection`은 계산 선언을 만들며 `field`의 즉시 계산이나 렌더링 그래프와 서로 자동 연결되지 않는다.

[단위 연산](../../../packages/engine/src/units/index.ts#L95)은 XZ 표본에 단위를 붙여 `units.sum`·`units.difference`·`units.times`·`units.per`·`units.convert`·`units.remap`을 선언할 수 있다. [지원 단위와 조합](../../../packages/engine/src/units/catalog.ts#L6)에는 kg과 m/s, 온도와 온도차가 있지만 kg/m³나 1/m는 없다. XYZ의 `unit` 문자열이 이 목록에 자동 등록되지는 않는다. 예를 들어 `field.integrate`는 `kg/m^3*m^3`을 그대로 반환한다. [하구 사례](../../../examples/rendering/demos/coast.ts#L71)의 두 채널 유속과 지형 높이 기반 포말, [절차 모델링의 마모도 읽기](../../../examples/procedural-modeling/p2-probes.ts#L20)는 렌더링 합성의 실사용 범위다. 전자의 유속을 3차원 물질 수송에 쓰려면 빠진 축과 시각·경계를 결정해야 한다.

### 8.1 생성 및 정의

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `constant` | ① `field.constant` [volume L399](../../../packages/engine/src/field/volume.ts#L399), `features.fields.constant` [fields L140](../../../packages/rendering/src/features/field/fields.ts#L140) | 앞은 기존 격자와 메타데이터를 유지하고 뒤는 수·벡터를 노드로 만든다. 상수를 격자 전체에 써야 하는지는 소비자가 정한다. |
| `field` | ① XZ `field.scalarField` [scalar L67](../../../packages/engine/src/field/scalar.ts#L67), XYZ `field.scalar` [volume L29](../../../packages/engine/src/field/volume.ts#L29), ③ 의미 연결 | XZ는 카탈로그 단위와 필터를 가진 선언, XYZ는 양의 간격에 유한한 표본을 복사하는 객체다. `operation.field` [operation L39](../../../packages/engine/src/operation/index.ts#L39)는 행의 열 읽기다. |
| `fromFunction` | ② 좌표와 수식 [fields L147](../../../packages/rendering/src/features/field/fields.ts#L147), `operation.lambda` [functional L187](../../../packages/engine/src/composition/functional.ts#L187) | 선언 가능한 식은 그대로 합성한다. ⑥ 외부 상태를 캡처하는 임의 함수의 IR 직렬화·셰이더 실행을 가정할 수 없다. 새 렌더링 연산은 실행·출력 정의 [node L54](../../../packages/rendering/src/features/field/node.ts#L54)가 필요하다. |
| `fromCollection` | ② `operation.collection.groupBy` [collection L289](../../../packages/engine/src/operation/collection.ts#L289), ④ 셀 질량을 부피로 나눠 밀도화 | 점을 어느 셀에 넣는지, 셀 크기와 경계 포함 규칙, 비어 있는 셀과 미관측 셀, 중복 ID를 정해야 한다. 셀 평균을 꼭짓점 값으로 쓰지 않는다. |
| `fromGeometry` | ① `field.signedDistance` [volume L224](../../../packages/engine/src/field/volume.ts#L224), ④ 점유율·접촉 형상 | 구와 부호를 정한 닫힌 삼각형 표면을 지원한다. 열린 표면의 내부나 셀의 점유 비율은 거리만으로 정해지지 않는다. |
| `fromTexture` | ① 배치된 래스터를 `features.fields.raster` [fields L167](../../../packages/rendering/src/features/field/fields.ts#L167)로 읽음, ④ `features.placedTexture` [declare L455](../../../packages/rendering/src/features/field/declare.ts#L455) | 텍스처 좌표·축·필터·채널·색 변환과 물리 단위가 필요하다. 임의 RGB를 소광계수로 읽을 근거가 없다. |
| `fromDistribution` | ② 유한한 값과 가중치로 기대량 계산 [collection L159](../../../packages/engine/src/operation/collection.ts#L159), ④ 표본화 | 총량·측도·실현 키를 유지한다. `composition.weighted` [derived L139](../../../packages/engine/src/composition/derived.ts#L139)는 한 효과 선택이라 분포 조회와 교체할 수 없다. |
| `fromSamples` | ① 규칙적인 XZ·XYZ [scalar L51](../../../packages/engine/src/field/scalar.ts#L51) [volume L29](../../../packages/engine/src/field/volume.ts#L29), ③ 산재한 표본 | 빈 구간, 중복·충돌 표본, 보간 지지 범위와 외삽 근거가 필요하다. XYZ는 각 축 2개 이상, X 우선 순서를 요구한다. |
| `fromSpectrum` | ② 유한 파의 합 [fields L316](../../../packages/rendering/src/features/field/fields.ts#L316), ④ 물의 스펙트럼 계산 [spectrum L233](../../../packages/rendering/src/features/water/spectrum.ts#L233) | 전력만으로 실현의 위상은 정해지지 않는다. 파수·각주파수·방향과 복사 파장별 밀도 사이에는 공통 변환을 가정할 수 없다. |

### 8.2 합성 및 변환

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `compose` | ① `operation.lambda`·`operation.invoke`·`operation.partial`·`operation.curry` [operation L36](../../../packages/engine/src/operation/index.ts#L36), ② 공간 노드 중첩 [node L90](../../../packages/rendering/src/features/field/node.ts#L90) | 함수 적용, 같은 점에서 값 계산, 좌표를 바꾼 재조회를 구분한다. 이동 전후의 같은 부분식은 읽는 위치가 다르다. [node L137](../../../packages/rendering/src/features/field/node.ts#L137) |
| `combine` | ① `field.vector` [volume L76](../../../packages/engine/src/field/volume.ts#L76)와 `features.fields.join` [fields L354](../../../packages/rendering/src/features/field/fields.ts#L354) | 전자는 단위·판·시계·격자까지 일치하는 세 성분, 후자는 폭 1~4의 채널 연결이다. 연결만으로 좌표 역할은 정해지지 않는다. |
| `add` | ① `operation.math.add` [math L17](../../../packages/engine/src/operation/math.ts#L17), `features.fields.add` [fields L301](../../../packages/rendering/src/features/field/fields.ts#L301) | 동일한 양·단위·시각과 독립 기여인지 확인해야 한다. 원본과 표시용 복제를 더하면 두 번 센다. |
| `subtract` | ① `operation.math.subtract` [math L19](../../../packages/engine/src/operation/math.ts#L19), `features.fields.subtract` [fields L302](../../../packages/rendering/src/features/field/fields.ts#L302) | 점끼리 빼면 변위다. 판이 다른 두 값의 차를 시간 미분으로 쓰려면 경과 시간과 같은 위치를 확인한다. |
| `multiply` | ① `operation.math.multiply` [math L21](../../../packages/engine/src/operation/math.ts#L21), `features.fields.multiply` [fields L303](../../../packages/rendering/src/features/field/fields.ts#L303) | 성분곱과 내적 [fields L366](../../../packages/rendering/src/features/field/fields.ts#L366)을 구별한다. 일반 수의 곱에는 복합 단위가 추론되지 않는다. |
| `divide` | ① `operation.math.divide` [math L23](../../../packages/engine/src/operation/math.ts#L23), `features.fields.divide` [fields L304](../../../packages/rendering/src/features/field/fields.ts#L304) | 전자는 0으로 나누면 실패한다. 뒤의 노드 생성만으로 같은 실패를 보장할 수 없다. 빈 셀의 평균을 무조건 0으로 정하지 않는다. |
| `blend` | ① `field.blend` [volume L218](../../../packages/engine/src/field/volume.ts#L218), `operation.math.blend` [math L48](../../../packages/engine/src/operation/math.ts#L48) | 가중치 [0,1]과 격자의 경우 같은 정의역을 요구한다. 두 물질의 혼합비 기준이 질량인지 부피인지 정해야 한다. |
| `mask` | ① `field.mask` [volume L435](../../../packages/engine/src/field/volume.ts#L435) | 같은 격자의 `ratio` 또는 `1`, [0,1] 범위로 격자점에서 곱한다. 보간 후의 곱과 다르다. [직접 검산](#counterexamples) |
| `remap` | ① `features.fields.remap` [fields L332](../../../packages/rendering/src/features/field/fields.ts#L332), `operation.math.mapRange` [math L50](../../../packages/engine/src/operation/math.ts#L50) | 전자는 양 끝에 고정하고 단정밀도로 같은 두 끝을 거절한다. 후자는 범위 밖에서 실패한다. 단위 변환과 임의 범위 조정을 구별한다. |
| `transform` | ① `field.transform` [volume L237](../../../packages/engine/src/field/volume.ts#L237), ④ 밀도의 좌표 변환 | 이동·확대와 점·벡터·법선·기울기 규칙이 있다. 물질의 가역 선형 변형에서 질량을 유지하려면 새 밀도는 이전 밀도를 변형 행렬의 행렬식 절댓값으로 나눈 값이다. |
| `warp` | ① `field.warp` [volume L442](../../../packages/engine/src/field/volume.ts#L442), `features.fields.shift` [fields L242](../../../packages/rendering/src/features/field/fields.ts#L242) | 앞은 변위 또는 m 단위 Flow로 한 점을 읽고 뒤는 재조회 노드를 만든다. 접힘과 중첩이 있는 물질 이동은 이 조회로 계산할 수 없다. |
| `project` | ④ `features.fields.drape` [fields L249](../../../packages/rendering/src/features/field/fields.ts#L249)·`features.fields.component` [fields L359](../../../packages/rendering/src/features/field/fields.ts#L359) | 높이에서 단면을 읽는 것, 성분을 버리는 것, 기둥 전체를 적분하는 것은 결과와 단위가 다르다. 압력 투영도 별도 경계값 문제다. |
| `convolve` | ② 유한 커널 `Σwᵢ F(x−dᵢ)`를 이동·곱·합으로 구성 [fields L242](../../../packages/rendering/src/features/field/fields.ts#L242) [fields L301](../../../packages/rendering/src/features/field/fields.ts#L301) | 중심 정렬, 커널 뒤집기, 바깥값과 이웃 폭을 정한다. 상수 보존 커널은 합 1, 상수의 미분 커널은 합 0이 필요하다. |
| `filter` | ① `features.fields.component` [fields L359](../../../packages/rendering/src/features/field/fields.ts#L359), ② 주파수별 필터는 위 커널 합성 | `operation.collection.filter` [collection L25](../../../packages/engine/src/operation/collection.ts#L25)는 행 선택, `representation.statistics.filter` [statistics L175](../../../packages/rendering/src/representation/statistics.ts#L175)는 경사 통계로 반사 거칠기를 조정한다. |

### 8.3 공간 연산

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `sample` | ① XZ `field.sampleField` [operations L12](../../../packages/engine/src/field/operations.ts#L12), XYZ `field.sample` [volume L298](../../../packages/engine/src/field/volume.ts#L298), `features.evaluateField` [evaluate L70](../../../packages/rendering/src/features/field/evaluate.ts#L70) | 순서대로 계산 선언, 즉시 값, 평가 함수가 나온다. XYZ 시각 검사는 시각을 넘길 때만 실행된다 [volume L112](../../../packages/engine/src/field/volume.ts#L112). 시간·허가는 별도 검증해야 한다. |
| `gradient` | ① `field.gradient` [volume L323](../../../packages/engine/src/field/volume.ts#L323), `features.fields.gradient` [fields L252](../../../packages/rendering/src/features/field/fields.ts#L252), ④ 축 변환 | XYZ 삼선형 보간의 도함수와 XZ 중심차분은 차원·차분 폭·경계가 다르다. Y를 버려도 같은 값이라는 보장이 없다. |
| `divergence` | ① `field.divergence` [volume L406](../../../packages/engine/src/field/volume.ts#L406), ② 방향별 차분의 합 | 속도이면 단위는 1/s다. 비균일 셀의 질량 변화에는 면의 바깥 방향과 면적을 반영한 질량 유량이 필요하다. |
| `curl` | ① `field.curl` [volume L411](../../../packages/engine/src/field/volume.ts#L411)과 `features.fields.curl` [fields L275](../../../packages/rendering/src/features/field/fields.ts#L275) | 오른손 XYZ 회전과 벡터 퍼텐셜을 이동해 얻은 차분 결과를 비교하려면 축의 순서·좌표계 방향·차분 폭을 일치시킨다. |
| `laplacian` | ① XZ 등간격 `features.fields.curvature` [fields L263](../../../packages/rendering/src/features/field/fields.ts#L263), ② XYZ는 축별 둘째 차분 합 | 5점 식에 Y의 양쪽 이웃을 더하고 각 축의 간격 제곱으로 나눈다. 삼선형 복원의 각 셀 내부 순수 이차미분은 0이므로 별도 이산화가 필요하다. |
| `integrate` | ① `field.integrate` [volume L166](../../../packages/engine/src/field/volume.ts#L166) [volume L208](../../../packages/engine/src/field/volume.ts#L208) | 상자와 겹친 각 셀의 중점값×부피는 삼선형 함수에 정확하다. `roundoffEstimate`는 원래 연속장의 근사 상한이 아니다. Flow 경로 적분은 다른 결과다. |
| `interpolate` | ① XZ 필터 [scalar L51](../../../packages/engine/src/field/scalar.ts#L51), XYZ 삼선형 [volume L56](../../../packages/engine/src/field/volume.ts#L56), `operation.math.interpolate` [math L46](../../../packages/engine/src/operation/math.ts#L46) | 후자는 범위 밖에서 외삽한다. 결측 구간·방향·재질 ID·보존량의 보간 규칙을 따로 지정한다. |
| `distance` | ① `features.fields.distance` [fields L236](../../../packages/rendering/src/features/field/fields.ts#L236), `field.distance` [volume L101](../../../packages/engine/src/field/volume.ts#L101), `field.signedDistance` [volume L224](../../../packages/engine/src/field/volume.ts#L224) | XZ 지면과 XYZ 공통 프레임의 유클리드 거리, 표면까지의 거리, 부호 있는 거리를 구분한다. 곡면 위 최단 경로는 별도 문제다. |
| `falloff` | ① `field.falloff` [volume L430](../../../packages/engine/src/field/volume.ts#L430) | 양의 반지름, 유한 거리에서 안쪽 1, 바깥쪽 0의 선형 감쇠다. 투과율이나 역제곱 법칙과 교체하지 않는다. |
| `restrict` | ① `field.elevationPatch` [elevation L34](../../../packages/engine/src/field/elevation.ts#L34), ② 읽는 영역 제한 | 고도 패치는 한 겹을 더 보존한다. 단면 선택과 다중 격자에서의 보존형 축소는 필요한 측도가 다르다. |
| `extend` | ① 끝값 연장 [scalar L51](../../../packages/engine/src/field/scalar.ts#L51), ③ 새 영역의 상태 생성 | 끝값 고정이나 래스터 반복 [raster L173](../../../packages/rendering/src/features/field/raster.ts#L173)으로 새 물질의 생성량을 정할 수 없다. 외삽 반경과 경계의 출입을 명시한다. |

### 8.4 확률 및 통계 연산

각 행에서 확률값 계산, 난수 실현, 추정 통계를 구별한다. 분포를 이루는 매개변수나 관측치를 계산할 수 있어도 그 분포에 맞는 독립·상관 표본의 생성은 별도 검증이 필요하다.

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `uniform` | ② `operation.math.keyedRandom` [math L52](../../../packages/engine/src/operation/math.ts#L52)로 `a+(b−a)u`, ① 규칙의 `composition.randomBetween` [dsl L329](../../../packages/engine/src/composition/dsl.ts#L329) | 정수 키와 시드에 속한 [0,1) 값과 실행 순서에 따른 추첨을 구분한다. 같은 키를 독립 표본으로 세지 않는다. |
| `gaussian` | ② `operation.math.exp` [math L77](../../../packages/engine/src/operation/math.ts#L77)로 `exp(−(x−μ)²/(2σ²))/(σ√(2π))` | `σ>0`인 일변량 밀도다. 샘플링에는 별도 난수와 변환이 필요하며 두 균등 변수를 쓸 때 로그 입력이 0인 경우를 제외해야 한다. |
| `poisson` | ② `p₀=exp(−λ)`, `pₖ₊₁=pₖ λ/(k+1)`를 유한 범위에서 `operation.collection.reduce` [collection L224](../../../packages/engine/src/operation/collection.ts#L224)로 계산 | `λ≥0`는 관측 영역·시간의 기대 개수다. 꼬리 절단 오차와 큰 λ의 언더플로를 검사한다. 포아송 방정식, 최소 간격 점 배치와 다른 문제다. |
| `weighted` | ① 효과 추첨 `composition.weighted` [derived L139](../../../packages/engine/src/composition/derived.ts#L139), ② 분포는 `wᵢ/Σw` [collection L159](../../../packages/engine/src/operation/collection.ts#L159) | 음수·총량 0의 처리를 명시한다. `features.fields.weights` [fields L346](../../../packages/rendering/src/features/field/fields.ts#L346)는 작은 분모를 제한해 합 1을 보장하지 않는다. |
| `mixture` | ② `Σαᵢpᵢ`를 `operation.collection.map` [collection L30](../../../packages/engine/src/operation/collection.ts#L30)과 합으로 계산 | 측도와 대상이 같은 성분에 비음수·합 1인 혼합비를 쓴다. 밀도 혼합과 매개변수 평균으로 만든 단일 분포는 다르다. |
| `condition` | ② 유한 사건으로 `operation.collection.filter` [collection L25](../../../packages/engine/src/operation/collection.ts#L25) 후 재정규화 | 조건 사건 확률 0은 이 방식으로 정의되지 않는다. 연속값의 정확한 일치는 표본 집합에서 근방 선택과 다르다. |
| `correlate` | ② 독립·단위 분산 X,Y로 `rX+√(1−r²)Y` [math L42](../../../packages/engine/src/operation/math.ts#L42), ③ 일반 확률장 | `−1≤r≤1`에서 X와의 상관을 정한다. 여러 점은 공분산 행렬이 양의 준정부호여야 한다. 공간 잡음의 시드 공유만으로는 충분하지 않다. |
| `expectation` | ① 동등 가중 `operation.collection.avg` [collection L164](../../../packages/engine/src/operation/collection.ts#L164), ② 가중합을 총가중치로 나눔 | 관측 개수와 기여량이 다르면 단순 평균은 편향될 수 있다. 빈 집합의 `null`을 물리값 0으로 변환하지 않는다. |
| `variance` | ② `Σw(x−μ)²/Σw` [collection L159](../../../packages/engine/src/operation/collection.ts#L159), ① 경사 모멘트 [statistics L107](../../../packages/rendering/src/representation/statistics.ts#L107) | 모집단 분산을 계산한 식이다. 표본 추정에는 가중의 의미와 자유도가 필요하다. 집단별 분산의 평균은 집단 간 평균 차이를 잃는다. |
| `covariance` | ② `Σw(x−μₓ)(y−μᵧ)/Σw` [collection L224](../../../packages/engine/src/operation/collection.ts#L224), ① 타일의 경사 통계 [statistics L159](../../../packages/rendering/src/representation/statistics.ts#L159) | 같은 대상·시각에 대응하는 표본이 필요하다. 두 주변 히스토그램만 있으면 짝을 복원할 수 없다. |
| `histogram` | ① `metrics.histogram` [schema L39](../../../packages/engine/src/metrics/schema.ts#L39), ② 행의 구간 키와 `operation.collection.groupBy` [collection L289](../../../packages/engine/src/operation/collection.ts#L289) | 계측용 버킷과 질량 가중 경험분포를 구별한다. 끝점 포함 여부, 구간 밖의 양, 폭이 다른 구간의 밀도 보정을 명시한다. |
| `resample` | ① 공간 `features.resampleRaster` [raster L367](../../../packages/rendering/src/features/field/raster.ts#L367), ② 유한 분포의 누적 가중치에서 재추첨 [collection L224](../../../packages/engine/src/operation/collection.ts#L224), ④ 물질 재배치 | 공간 보간은 보존형 재배치가 아니다. 복원추출은 한 ID를 여러 번 뽑을 수 있어 원본의 쓰기 권한까지 복제할 수 없다. |
| `estimate` | ① `representation.statistics.estimate` [statistics L107](../../../packages/rendering/src/representation/statistics.ts#L107), ③ 다른 추정 대상 | 면적·피복·선형 색·경사의 가용성을 보존한다. 보장 상한이 필요한 판정에는 표본 기반 추정값을 쓰지 않는다 [match L54](../../../packages/engine/src/observation/match.ts#L54). |

### 8.5 시간 및 변화 연산

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `evolve` | ② 순수한 다음 상태 계산과 기존 월드 실행 [execution L28](../../../packages/engine/src/worlds/execution.ts#L28), ③ 수치법 | 초기조건·시간 단위·읽을 판과 확정 책임이 필요하다. `features.fields.time` [fields L145](../../../packages/rendering/src/features/field/fields.ts#L145)은 화면의 경과 시각이다. |
| `advect` | ① `field.advect` [volume L130](../../../packages/engine/src/field/volume.ts#L130) | m/s로 점을 이동하거나 같은 격자의 표본을 역추적한다. 밀도 변화에 필요한 압축·경계 유량은 보장하지 않는다. |
| `diffuse` | ② 상수 확산계수 `κ`라면 `c+κΔt ∇²c` [fields L263](../../../packages/rendering/src/features/field/fields.ts#L263), ③ 물리 갱신 | 등간격 h, d차원 표준 중심차분의 중심 가중치 `1−2dκΔt/h²`가 음수면 고립된 양수 표본이 음수가 된다. 가변 κ는 면의 유량을 맞춰야 한다. |
| `transport` | ② 같은 소유자 아래 면별 순전달량 합 [collection L289](../../../packages/engine/src/operation/collection.ts#L289), ③ 도메인별 수송, ⑤ 서로 다른 소유권 전환 심사 [lane L469](../../../packages/engine/src/execution/lane.ts#L469) | 총량만 검사하면 원천이 바뀌어도 통과한다. [§4의 반례](#primitive)로 별도 코어 명령의 필요성까지 검토한다. |
| `accumulate` | ① `operation.collection.reduce` [collection L224](../../../packages/engine/src/operation/collection.ts#L224), `waveform.integrate`의 시간 사다리꼴 적분 [waveform L104](../../../packages/engine/src/signals/waveform.ts#L104), ② 구간 자료 합 [lane L248](../../../packages/engine/src/execution/lane.ts#L248) | 속도·유량에는 시간 가중, 이미 적분된 양에는 중복 방지가 필요하다. 재처리한 구간을 다시 합산하지 않는다. |
| `decay` | ② `q exp(−kΔt)` [math L77](../../../packages/engine/src/operation/math.ts#L77) | 일정한 선형 감쇠율 k, 비음수 경과 시간이 전제다. 소멸한 질량·에너지에 보존 의무가 있으면 도착 상태를 함께 갱신한다. |
| `react` | ② 반응 진행량에 성분별 계수를 곱해 합산 [math L21](../../../packages/engine/src/operation/math.ts#L21), ③ 반응 모델과 적분기 [execution L28](../../../packages/engine/src/worlds/execution.ts#L28) | 한 반응물이 두 반응에 동시에 쓰이면 음수가 될 수 있다. 가용량·열·원소 수지와 시간 간격을 공동 검사한다. |
| `source` | ② 생성률×구간을 합산해 다음 판에 반영 [math L17](../../../packages/engine/src/operation/math.ts#L17) [execution L28](../../../packages/engine/src/worlds/execution.ts#L28) | 유입인지 내부 변환인지 구별한다. 표본 조회나 화면 재생성 때마다 생성하면 안 된다. |
| `sink` | ② 같은 판의 가용량과 유출 요청을 대조해 차감 [math L19](../../../packages/engine/src/operation/math.ts#L19) [execution L28](../../../packages/engine/src/worlds/execution.ts#L28) | 단순히 잔량을 0으로 고정하면 초과 요청을 숨긴다. 실제로 빠진 양만 수신자에게 전달한다. |
| `relax` | ① `waveform.lowPass` [waveform L25](../../../packages/engine/src/signals/waveform.ts#L25), ② `operation.math.blend` [math L48](../../../packages/engine/src/operation/math.ts#L48)에 `1−exp(−Δt/τ)` 사용 | `τ>0`, 한 구간 동안 고정된 목표일 때의 해다. 구속조건의 동시 충족이나 전역 수렴은 별도 검증한다. |
| `oscillate` | ① `operation.math.sin` [math L61](../../../packages/engine/src/operation/math.ts#L61)와 `features.fields.sine` [fields L316](../../../packages/rendering/src/features/field/fields.ts#L316) | `waveform.sine` [waveform L13](../../../packages/engine/src/signals/waveform.ts#L13)은 Hz와 초를 받는다. 주파수 f에서 앞의 두 함수에 넣을 값은 각각 `2πft` 라디안과 `ft` 회전이다. 초기 위상과 시계를 맞춘다. |
| `propagate` | ② 일정 속도의 평면파를 위상으로 합성 [fields L316](../../../packages/rendering/src/features/field/fields.ts#L316), ③ 경계가 있는 파동 전파 [spectrum L105](../../../packages/rendering/src/features/water/spectrum.ts#L105) | 분산·반사·매질 변화와 시간 이력에는 별도 해법이 필요하다. `features.propagate` [raster L177](../../../packages/rendering/src/features/field/raster.ts#L177)는 래스터 변경 영역을 전파한다. |

### 8.6 가상화 연산

| 후보 | 범위와 근거 | 한계와 검사 |
| --- | --- | --- |
| `materialize` | ① `features.rasterizeField` [evaluate L96](../../../packages/rendering/src/features/field/evaluate.ts#L96), ④ `representation.voxel.sample` [voxel L77](../../../packages/rendering/src/representation/voxel.ts#L77), ③ 시뮬레이션 활성화 | 소광계수 단위를 확인한 셀 중심 표본은 관측값이다. 원천 차감과 다음 판의 쓰기를 허가하지 않는다. |
| `aggregate` | ① `operation.collection.summarize` [collection L304](../../../packages/engine/src/operation/collection.ts#L304), `representation.statistics.combine` [statistics L136](../../../packages/rendering/src/representation/statistics.ts#L136), ④ 관측 통계와 물질량 | 영역·방향·대역·시기의 호환과 중복 기여를 확인한다. 면적 가중치를 kg으로 해석할 수 없다. |
| `reconstruct` | ② 보간 [volume L56](../../../packages/engine/src/field/volume.ts#L56) 또는 보존한 통계로 대체 표본 생성 [statistics L159](../../../packages/rendering/src/representation/statistics.ts#L159), ⑥ 소실된 ID·이력의 완전 복구 | [평균속도 반례](#meaning)처럼 여러 원본이 같은 요약을 낳는다. 저장한 예외·시드·모델의 정보 범위만 복구 가능하다. |
| `refine` | ① 더 촘촘한 `features.resampleRaster` [raster L367](../../../packages/rendering/src/features/field/raster.ts#L367), ③ 물리 상태 분할 | 표본 수 증가가 새로운 고주파 정보의 근거가 되지 않는다. 물리 분할은 자식 합계와 부모의 잔량을 검증한다. |
| `coarsen` | ① `representation.statistics.combine` [statistics L136](../../../packages/rendering/src/representation/statistics.ts#L136), ④ 보존량별 축소 | 자식 평균을 그대로 평균하지 않는다. 질량·운동량을 합한 뒤 속도를 복원하고 손실한 내부 운동의 처리 가능성을 확인한다. |
| `partition` | ② 셀 키별 `operation.collection.groupBy` [collection L289](../../../packages/engine/src/operation/collection.ts#L289) | `operation.collection.partition` [collection L87](../../../packages/engine/src/operation/collection.ts#L87)은 조건 분리다. 이웃 복사본에는 쓰기 소유권을 주지 않고 경계에 놓인 점의 유일한 귀속을 정한다. |
| `stream` | ① `representation.stream` [stream L54](../../../packages/rendering/src/representation/stream.ts#L54), ③ 변경 가능한 원본 | 계획이 선택한 관측 페이지를 호스트에 준비한다. 장치 업로드·월드 영속화·미확정 변경의 복구는 별도다. |
| `cache` | ① `features.planReuse` [raster L216](../../../packages/rendering/src/features/field/raster.ts#L216)와 `representation.createResidency` [residency L90](../../../packages/rendering/src/representation/residency.ts#L90) | 동일 판·입력·영역·정밀도를 확인한다. 퇴출 가능한 복제와 재구성 불가능한 원본을 분리한다. |
| `invalidate` | ① `features.changedRegion` [raster L250](../../../packages/rendering/src/features/field/raster.ts#L250)·`features.propagate` [raster L177](../../../packages/rendering/src/features/field/raster.ts#L177), ③ 도메인 간 의존성 | 이웃 폭·반복 경계를 포함한다. 영향을 모르면 좁은 영역만 갱신할 근거가 없다. 판·좌표 변환 변경도 확인한다. |
| `quantize` | ① `features.bakeField`의 byte·half·full 형식 [declare L229](../../../packages/rendering/src/features/field/declare.ts#L229), ④ 물리량→저장 범위 | [0,1] 균등 256단계에서 가장 가까운 값으로 반올림할 때 절대오차는 최대 `1/510`이다. 포화·변환·누적 오차에는 이 상한을 적용하지 않는다. |
| `observe` | ① `observation.pin` [observation L44](../../../packages/engine/src/observation/index.ts#L44)·`observation.match` [match L54](../../../packages/engine/src/observation/match.ts#L54), ② `representation.plan` [planner L215](../../../packages/rendering/src/representation/planner.ts#L215) | 허가된 범위·세대·확정 시각과 요구한 양·조건·오차·지연을 모두 확인한다. 요구를 만족하지 못하면 더 정밀한 경로나 보류가 필요하다. |

<a id="counterexamples"></a>

## 3. 직접 실행한 반례 네 가지

저장소 루트에서 다음 명령으로 CPU 공개 API를 검산했다. [기존 선형장 실험](verification.ko.md#meaning)과 달리 비선형 결합, 셀 경계, 부피 변화, 영가중치를 택했다. 셰이더 결과나 성능에 대한 시험은 포함하지 않았다.

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { field } from 'everlight-engine/field'
import * as features from '@everlight/rendering/features'

const row = (values, unit = 'ratio') => field.scalar({
  space: 'room', origin: [0,0,0], step: [1,1,1], size: [3,2,2],
  unit, values: Array(4).fill(values).flat(),
})
const a = row([0,1,0]), p = [0.5,0.5,0.5]
const rho = row([0,1,0], 'kg/m^3')
const x = features.fields.coordinate('x')
const q = features.fields.multiply(x, x)
const read = f => features.evaluateField(f)(1,0.5,0.5)
const got = [
  field.sample(field.mask(a,a), p), field.sample(a,p) ** 2,
  field.gradient(row([0,1,4]), [1,0.5,0.5]), read(features.fields.gradient(q,0.25)),
  field.integrate(rho).value, field.integrate(field.transform(rho,[0,0,0],[2,1,1])).value,
  read(features.fields.weights(0,0)),
]
console.log(JSON.stringify(got))
assert.deepEqual(got, [0.5,0.25,[3,0,0],[2,0],1,2,[0,0]])
JS
```

| 실제 출력 순서 | 이유 | 02에서 보존해야 할 차이 |
| --- | --- | --- |
| `0.5`와 `0.25` | [마스크](../../../packages/engine/src/field/volume.ts#L435)를 먼저 곱하면 0²과 1²의 중간, 보간 후 곱하면 0.5²이다. | 곱과 복원 순서를 바꾸는 최적화는 일반적으로 허용할 수 없다. |
| `[3,0,0]`과 `[2,0]` | [격자 읽기](../../../packages/engine/src/field/volume.ts#L63)는 x=1에서 오른쪽 셀 기울기 4−1을 택한다. 원래 식 x²의 [중심차분](../../../packages/rendering/src/features/field/fields.ts#L252)은 2다. | 축을 맞춰도 표본의 복원 방법과 미분 대상이 달라진다. |
| `1`과 `2` | [격자 확대](../../../packages/engine/src/field/volume.ts#L247)는 간격을 두 배로 바꾸고 밀도는 유지한다. | 길이 단위가 같은 물리적 팽창에서 1 kg을 보존하려면 밀도에 ½를 곱하거나 물질 수송으로 계산해야 한다. |
| `[0,0]` | [표시용 가중치](../../../packages/rendering/src/features/field/fields.ts#L346)는 0을 양의 최소 분모로 나눈다. | 영가중치에서 확률분포를 요구하면 거절하거나 사전분포 등 명시된 대안을 적용해야 한다. |

<a id="primitive"></a>

## 4. 기존 합성으로 빠지는 의미와 새 기본 연산의 반증

[헌법 §15.1](../../../rules/constitution/README.md#L841)에 따라 **서로 다른 소유자가 같은 원천의 일부를 넘겨받아 다음 판에 쓸 수 있는가**만 ⑤로 검토한다. 미커밋 자료 `docs/features/virtualized-multi-scale-matter/contract.ko.md` 39~45, 71~82, 92~99행에서도 원천별 귀속과 확정의 분리를 요구한다. 이는 도메인 설계 근거다.

1. **입력·출력과 효과** — 동일 시각과 세대의 모래 A와 B가 각 0.5 kg이다. 각 모래를 한 번씩 넘겨주는 경우 A→P, B→Q와, A를 두 번 배정하고 B를 빠뜨린 경우 A→P, A→Q를 비교한다. 양쪽 모두 출발 합과 도착 합이 1 kg이고 목적지는 P와 Q다. 두 원천의 위치와 속도까지 같으면 그 모멘트도 같다. 올바른 경우에만 이전 권한이 끝나고 새 소유자가 쓸 수 있어야 한다.
2. **합성 시도와 한계** — [전체 합계](../../../packages/engine/src/operation/collection.ts#L304)와 [읽기 허가](../../../packages/engine/src/observation/index.ts#L44)만 전달한 뒤에는 두 경우의 입력이 같아 어떤 순수 합성도 구별할 수 없다. 도착 합계와 유일한 목적지 키, 같은 revision, 같은 시간 구간을 확인해도 실패한다. [구간 읽기](../../../packages/engine/src/execution/lane.ts#L248)는 양의 귀속을 기록하지 않는다.
3. **반박을 위한 더 강한 합성** — 원천과 목적지, 양, 요청 식별자를 행에 남기고 [원천별 합계](../../../packages/engine/src/operation/collection.ts#L289)를 원래 목록에 대조하면 잘못된 배정은 A=1, B=0으로 드러난다. 없는 그룹도 0으로 대조해야 한다. 소유자 하나가 양쪽 상태와 사용된 요청을 함께 [다음 상태로 반환](../../../packages/engine/src/worlds/execution.ts#L28)하면 중복도 검사할 수 있다. 이 경우 **코어 연산을 추가할 필요가 없다**.
4. **남은 반례** — 독립적인 두 쓰기 주체가 같은 판에서 A의 0.5 kg을 읽고 각자 0.4 kg을 승인하면 각각의 검사에는 통과해도 합은 0.8 kg이다. 읽기와 행 계산만으로 다른 소유자의 확정을 막을 수 없다. [기존 실행의 확정 위임](../../../packages/engine/src/execution/lane.ts#L469)이 두 쓰기를 함께 검증해 모두 게시하거나 모두 폐기할 수 있는지 먼저 따져야 한다. [동일 판 저장](../../../packages/engine/src/execution/bundle.ts#L51)과 [복원 후보](../../../packages/engine/src/execution/bundle.ts#L82)만으로 서로 다른 실시간 쓰기의 동시 확정이 입증되지는 않는다.

[헌법 §5.1](../../../rules/constitution/README.md#L307)의 심사 대상은 **검증한 몫의 쓰기 권한을 한 경계에서 넘긴다는 효과**다. 개별 수송법, 메모리 복사, 렌더링, 시계와 재시도 정책을 한 연산에 넣지 않는다.

| 기준 | 성립 조건과 반대 근거 |
| --- | --- |
| 원자성 | 변경 대상 전부가 같은 판에 반영되거나 전부 유지되는 하나의 효과로 한정한다. 보간·수치해법까지 포함하면 탈락이다. |
| 독립성 | 입자·격자·장치 대신 원천별 몫과 유효 기간으로 설명할 수 있어야 한다. 모래 이동에만 쓸 수 있다면 Matter에 남긴다. |
| 합성 가능성 | 앞에서 면별 수송량을 합산하고 뒤에서 확정된 차이만 읽어 광학 밀도를 만든다. 수증기→액적의 수분 이동에도 같은 검증이 가능한지 본다. 열수지는 별도 규칙으로 합성한다. |
| 직교성 | 관측 허가·계산·조회 캐시·스케줄링과 쓰기 허가를 구분한다. 캐시 삭제가 쓰기 권한을 바꾼다면 부적합하다. |
| 비중복성 | 현재 미입증이다. 원천별 행과 기존 월드의 공동 확정으로 처리할 수 있으면 도메인 선언과 검증만 보완한다. |
| 예측 가능성 | 같은 요청의 재시도, 잘못된 판, 잔량 부족, 일부 실패 시의 결과와 남는 쓰기 권한이 명확해야 한다. `transport`라는 이름만으로는 이 뜻이 드러나지 않는다. |
| 분석 가능성 | 읽은 판·쓰는 채널과 범위·입출량·선행 효과·충돌·실패 결과가 선언에 드러나야 한다. 임의 콜백 안의 외부 변경으로만 표현하면 검사할 수 없다. |

### 4.1 원천별 분리의 공개 IR 검산

아래 명령으로 [그룹 집계](../../../packages/engine/src/operation/collection.ts#L289)를 [컴파일](../../../packages/engine/src/operation/compile.ts#L9)하고 공개 문서를 JSON으로 왕복한 뒤 다시 컴파일해 [실행](../../../packages/engine/src/operation/plan.ts#L293)했다. 두 실행에서 합계 1 kg은 같았다. 원천별로는 각각 `A=0.5, B=0.5`와 `A=1`을 얻었다. 두 번째 결과에서 B 행 자체가 없다는 점까지 검증했다. 원천 누락을 검출할 자료가 남는다는 증거이며, 여러 소유자 사이의 동시 확정은 이 시험 범위에 들지 않는다.

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
const requireValue = r => {
  assert.equal(r.ok, true)
  return r.value
}
const inputs = { moves: z.array(z.object({ src: z.string(), dst: z.string(), kg: z.number().positive() })) }
const { moves } = operation.inputs(inputs)
const sums = { kg: group => operation.collection.sum(group, operation.field('kg')) }
const byOrigin = operation.collection.groupBy(moves, { src: operation.field('src') }, sums)
const all = operation.collection.summarize(moves, sums)
const first = requireValue(operation.compile(operation.fields({ all, byOrigin }), { inputs }))
const restored = requireValue(operation.compile(JSON.parse(JSON.stringify(first.document)), { inputs }))
for (const src of ['B','A']) {
  const moves = [{src:'A', dst:'P', kg:0.5}, {src, dst:'Q', kg:0.5}]
  const result = requireValue(operation.execute(restored,{inputs:{moves}}))
  console.log(JSON.stringify(result))
  assert.equal(result.all.kg,1)
  assert.deepEqual(result.byOrigin, src === 'B' ? [{src:'A',kg:0.5},{src:'B',kg:0.5}] : [{src:'A',kg:1}])
}
JS
```

기존 [삼선형 미분 검사](../../../tests/motion-composition.test.ts#L100), [세 번째 가중치를 0.3으로 둔 렌더링 검사](../../../packages/rendering/tests/field.test.ts#L127), [행 연산과 그룹 집계의 문서 동등성](../../../tests/operation-v3-baseline.test.ts#L29)도 아래 명령으로 세 건 모두 통과했다. 두 번째 검사는 양의 총가중치를 확보하므로 §3의 영가중치 반례와 양립한다.

```bash
node --import tsx --test --test-name-pattern='analytic trilinear derivatives|Weights of layers add up to one|row steps and collection expressions' tests/motion-composition.test.ts tests/operation-v3-baseline.test.ts packages/rendering/tests/field.test.ts
```

**01 판정** — §8 전체를 새 공개 함수 묶음으로 올릴 근거가 없다. 02에서 먼저 동일 소유자, 독립된 소유자, 확정 직전 취소와 복구, 중복 전달을 같은 입력으로 비교한다. 기존 실행의 한 경계 안에서 이를 모두 표현할 수 있으면 ⑤는 ②·③으로 환원된다. 두 도메인에서 동일한 필수 효과가 남고 기존 실행 확장으로도 표현할 수 없을 때만 그 효과에 한해 기본 연산을 다시 심사한다.
