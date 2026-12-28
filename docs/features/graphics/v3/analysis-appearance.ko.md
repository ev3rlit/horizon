# Graphics v3 01 Ultra · 원경의 점유율과 반사 분포

[전체 시스템 분석](analysis.ko.md) · [제안 5~7](proposal.ko.md#g5) · [미세 디테일 원문](sources/fine-detail.ko.txt) · [기술 83종 원본](sources/technologies.ko.md) · [채택 조건과 연구 자료](technology-map.ko.md#area-1) · [화질 평가](evaluation.ko.md#quality)

**먼저 보존할 값은 잎이 가린 면적과 표면이 돌려보내는 빛이다.** 같은 30% 마스크도 평균 알파를 잘못 해석하면 잎 전체가 사라진다. 같은 평균 법선을 가진 두 표면도 결 방향에 따라 하이라이트가 달라진다. 아래 [CPU 반례](#probe)는 현행 밉 생성기에서 두 손실이 언제 발생하는지 보여준다. 이 정보를 버린 뒤에는 좋은 난수열이나 긴 시간 누적으로 복원할 수 없다.

이 문서는 원본 목록 1~3분야 27종을 분석한다. 표의 **현행**은 해당 연산을 소스에서 확인했다는 뜻이다. **부분**은 연결할 기존 연산과 남은 차이를 함께 표시한다. **신규**와 **대안**은 명시한 경로에서 추가 연구·개발이 필요한 항목이다. P0·P1은 원본의 도입 우선순위다. 검증 열은 이후 구현에서 수행할 시험이다.

## 어떤 값을 어느 단계까지 보존해야 하는가

| 단계 | 현행 경계 | 합성에 필요한 정보와 책임 |
| --- | --- | --- |
| 원본 선언 | [glTF MASK와 cutoff](../../../../packages/rendering/src/scene/gltf.ts#L779) → [장면 표](../../../../packages/rendering/src/scene/pack.ts#L318), [재질 그래프](../../../../packages/rendering/src/features/material/define.ts#L17) → [표면 연산](../../../../packages/rendering/src/features/material/surface.ts#L348) | 불투명, 임계값 마스크, 면적률, 유리 투과를 구분한다. 색의 알파 채널만 보고 의미를 추측할 수 없다. 같은 이미지를 쓰는 두 재질도 cutoff와 인스턴스 색 계수가 다를 수 있다. |
| 불변 자료 생성 | [장면 텍스처 적재](../../../../packages/rendering/src/scene/pack.ts#L628) → [색·데이터 밉](../../../../packages/rendering/src/scene/images.ts#L12), [부분식 추출](../../../../packages/rendering/src/features/material/node.ts#L115) | 원본 판, 사용 채널과 색 공간, 마스크 규칙, 접선 좌표계, 굽기 범위·해상도, 분포 형식과 생성 연산 판을 캐시 키에 넣는다. 인스턴스별 차이가 좌표 변환뿐이라면 원본 통계를 공유한다. |
| 대표 선택 | [최소 픽셀 판정](../../../../packages/rendering/src/features/geometry/lod.ts#L77), [임포스터 표시](../../../../packages/rendering/src/features/geometry/impostors.ts#L440) | 대표가 해당 픽셀에 도달해야 표면 연산이 실행된다. 개별 삼각형이 사라지기 전에 집합·복셀·방향 영상으로 면적, 방향별 깊이와 재질 기여량을 넘긴다. 표현마다 선택된 원본 범위를 기록한다. |
| 화면 평가 | [표면 입력과 G-buffer 인코딩](../../../../packages/rendering/src/features/material/contract.ts#L148) → [직사광·환경광](../../../../packages/rendering/src/features/lighting/shade.ts#L11) → [시간축 복원](../../../../packages/rendering/src/features/temporal/resolve.ts#L153) | 실제 투영 범위로 외관 단계를 고르고 점유율을 판정한다. 통계를 현재 광원·시점·그림자에 평가한다. 대표 변경, 식생 변형, 원본 편집, 과거 표본 유효성을 복원에 전달한다. |

작품에서 별도 모듈을 쓰는 사례도 있다. [스캔 재질](../../../../examples/rendering/demos/scanned.ts#L223)은 공용 `surface_toksvig`를 직접 호출한다. [물거품 묘사](../../../../examples/rendering/demos/expedition/index.ts#L140)는 형상을 배치한다. 스캔 재질에 새 분산 보정을 더할 때 기존 연산과의 중복을 검사한다. 물거품의 `glints`라는 변수명은 입자 반사를 계산한다는 증거로 쓸 수 없다. 수기 셰이더는 선언한 입출력과 지원하는 외관 분해 방법까지만 최적화한다.

<a id="area-1"></a>
## 1. 확률적 렌더링 및 샘플링 · 8종

| 번호 | 기술 | 현재 근거와 한계 | 도입할 합성 | 최소 검증 |
| --- | --- | --- | --- | --- |
| 1.01 | Blue Noise Sampling | P0 · 신규. [배치](../../../../packages/rendering/src/features/scatter.ts#L116)는 셀 지터, [LOD 디더](../../../../packages/rendering/src/features/common/culling.ts#L109)는 화면 좌표 기반 패턴이다. 둘 다 특정 청색 잡음 분포를 보장하지 않는다. | 검증한 순위 타일에 크기·판·축·용도를 선언한다. 배치는 월드 셀에서, 화면 적분은 출력 픽셀에서 별도 차원을 읽는다. | 같은 표본 수·점유율에서 백색 잡음, 기존 디더와 저주파 오차 전력·타일 주기 피크를 비교한다. |
| 1.02 | Spatiotemporal Blue Noise (STBN) | P1 · 신규. [시간 위상](../../../../packages/rendering/src/features/common/temporal.ts#L6)과 [프레임 공급](../../../../packages/rendering/src/features/temporal/resolve.ts#L153)은 이미 있다. | 시간 차원을 가진 순위열을 적분용으로 공급한다. 누적이 없는 뷰는 공간 표본을 선택하고, 이력이 무효인 픽셀은 현재값에서 시작한다. | 고정 픽셀의 시간 스펙트럼과 움직이는 표면의 재투영 오차를 분리한다. 주기 경계·카메라 컷도 포함한다. |
| 1.03 | Stochastic Rendering | 부분. [기존 디더](../../../../packages/rendering/src/features/common/culling.ts#L109)는 짝이 되는 LOD를 나누는 국소 연산이다. | 표본의 정의역, 차원, 시드, 선택 대상, 추정할 기여량을 선언한다. 같은 LOD 쌍은 같은 표본을 공유하고 점유 판정과 조명 표본은 분리한다. | 배치 순서·버퍼 압축을 바꿔도 같은 ID의 결과가 재현되는지, 전환 양쪽이 동시에 결손되는지 확인한다. |
| 1.04 | Stochastic Shading | P1 · 신규. [직사광과 환경광](../../../../packages/rendering/src/features/lighting/shade.ts#L11)의 기여도 계산은 재사용할 수 있다. | 비싼 재질 성분 또는 광원 중 한 항을 선택한다. 원래 가중 기여량과 선택 확률을 한 연산으로 반환하고 분산이 큰 항은 전수 계산한다. | 강도가 크게 다른 두 광원을 전수 합과 비교한다. 평균 HDR, 상위 밝기, 분산, 선택·복원 포함 총비용을 잰다. |
| 1.05 | Hashed Alpha Testing | P0 · 신규. [표준 마스크](../../../../packages/rendering/src/features/material/contract.ts#L210)는 cutoff를 0.5에 맞춘다. | 실제 점유율과 안정된 로컬 좌표·투영 폭에서 얻은 문턱을 한 번 비교한다. 원점 이동에 영향받는 절대 부동소수 좌표는 시드에서 제외한다. | 카메라 왕복·강풍·원점 재배치에서 투영 면적, 잎 사이 틈, 표면을 따라간 문턱의 변화를 측정한다. |
| 1.06 | Stochastic Alpha Testing | 대안. [고정 판정](../../../../packages/rendering/src/features/geometry/draw.ts#L162)과 [시계열 복원](../../../../packages/rendering/src/features/temporal/resolve.ts#L242)이 비교 기준이다. | 픽셀·표본별 문턱을 바꾸는 정책을 1.05와 교체한다. 같은 프레임의 깊이와 색은 판정을 공유한다. | 0·0.3·1 점유율, 배경이 빠르게 바뀌는 앞뒤 잎에서 평균과 프레임 간 분산, 잔상을 비교한다. |
| 1.07 | Stochastic Texture Sampling | 부분. [확률 매핑](../../../../packages/rendering/src/features/material/surface.ts#L125)은 [인접 패치들을 혼합](../../../../packages/rendering/src/features/material/shaders/mapping.ts#L85)한다. | 반복 완화와 필터 적분을 별도 선택지로 둔다. 패치 기여량에 따라 표본을 뽑고 동일한 위치·기울기로 관련 채널을 읽는다. | 등색 입력의 불변성, 이음새, 비스듬한 투영, 법선 정규화 후의 편향, 실제 텍스처 읽기 비용을 비교한다. |
| 1.08 | Importance Sampling | 현행 일부. [GGX 방향 추출](../../../../packages/rendering/src/features/lighting/brdf.ts#L86)과 [환경광 사전 필터](../../../../packages/rendering/src/features/lighting/sphere.ts#L74)가 있다. | 이산 선택 확률과 연속 방향 밀도를 구분한다. NDF를 교체할 때 방향 변환의 밀도와 적분 가중치도 함께 고른다. | 균일한 환경과 작은 고휘도 광원에서 기준 적분과 대조한다. 기여가 양수인데 선택 확률이 0인 경우를 거절한다. |

### 같은 표본을 써야 하는 곳과 나눠야 하는 곳

[제안의 `far.sampling`](proposal.ko.md#compose)을 해석할 때 아래 세 종류의 입력을 분리한다. `far.*`는 제안 기호다.

1. **자산에 고정된 표본**은 안정 ID, 자산 로컬 좌표 또는 전역 정수 셀과 그 안의 좌표, 시드, 용도에서 결정한다. 나뭇잎이 휘면 변형 전 좌표가 필요하다. 배치 버퍼의 순번, 카메라 상대 위치, 프레임과 뷰는 키에 넣지 않는다. CPU가 만든 순위 자료와 셰이더는 같은 버전의 정수 좌표 변환, 래핑, 채널 순서, 경계 비교를 쓴다.
2. **상호 배타적인 전환**에서 같은 표면 범위를 덮는 원본과 대표는 동일한 문턱 `u`로 `u < t`와 `u ≥ t`를 나눈다. 잎의 점유율 `q`에는 독립 차원을 쓴다. 동일한 `u`에 `u < t`와 `u < q`를 연속 적용하면 기대 점유율은 `min(t,q)`가 된다. 독립이라면 `t·q`다. `t=q=0.5`일 때 이 차이는 0.5와 0.25다. 투영 면적 자체가 다르면 전환 마스크만으로 공백을 막을 수 없어 대표의 보존 범위도 비교해야 한다.
3. **시간에 따라 진행하는 적분**은 뷰, 렌더된 표본 번호, 픽셀, 용도와 차원을 쓴다. 제출을 생략한 프레임과 다시 그린 프레임을 구별하고, 보조 뷰 호출 순서로 주 뷰의 시퀀스를 바꾸지 않는다. 이산 항 `Σ wᵢLᵢ` 중 하나를 확률 `pᵢ`로 선택하면 추정량은 `wᵢLᵢ/pᵢ`다. 마스크의 이진 통과 자체로 `qL`을 근사하는 경우에는 통과 후 다시 `q`를 곱하거나 나누지 않는다.

정확한 일치가 필요한 값은 정수 ID·타일 주소·순위·고정 입력의 판정이다. 미분·필터 결과가 다른 두 GPU에서는 같은 입력의 실제 투영 폭과 선택된 밉을 먼저 기록하고, 경계 근처는 분포·에너지 오차로 비교한다. 정수 순위 `r∈[0,N)`라면 문턱을 `(r+0.5)/N`으로 정의해 양 끝점의 이탈을 피할 수 있다. 해시 격자 축척을 바꿀 때 균등 난수 둘을 선형 보간하면 중간값이 많아진다. 축척별 문턱 분포를 다시 균등하게 만들거나 독립 표본으로 한 축척을 선택한 뒤 히스토그램을 확인한다.

<a id="area-2"></a>
## 2. 미세 표면 및 재질 표현 · 9종

| 번호 | 기술 | 현재 근거와 한계 | 도입할 합성 | 최소 검증 |
| --- | --- | --- | --- | --- |
| 2.01 | Specular Glint Rendering | P1 · 신규. [광원 각반경과 반사 폭](../../../../packages/rendering/src/features/lighting/brdf.ts#L276)은 처리한다. 개별 결정의 수와 방향은 입력에 없다. | 입자 밀도·방향 분포·노출 면적에서 유효한 결정 수를 구한다. 희소한 반사와 조밀한 평균 반사 사이에서 같은 반사 에너지를 배분한다. | 광원 크기와 시선을 따로 바꾸고 각도별 점멸 빈도, 상위 밝기와 영역 적분을 기록한다. 구름 그림자에서 해당 직사 성분이 약해져야 한다. |
| 2.02 | Microfacet BRDF | 현행. [분포·마스킹·프레넬·확산 슬롯](../../../../packages/rendering/src/features/lighting/brdf.ts#L119)이 있다. | 현재 경로를 조밀한 한계의 기준으로 쓴다. 직사광, [면광원](../../../../packages/rendering/src/features/lighting/area.ts#L111), [환경광](../../../../packages/rendering/src/features/lighting/environment.ts#L163) 각각 어떤 근사를 쓰는지 선언한다. | 균일 환경에서 반구 적분과 거칠기 변화 곡선을 대조한다. 다중 성분을 켤 때 반사가 중복되는지 확인한다. |
| 2.03 | Procedural Microgeometry | P1 · 부분. [정점 이동과 이전 시각](../../../../packages/rendering/src/features/material/contract.ts#L185), [산포 배치](../../../../packages/rendering/src/features/scatter.ts#L116)는 가능하다. | 같은 길이 단위의 높이장·입자 분포에서 근경 변위 또는 인스턴스와 원경의 잔여 기울기 통계를 함께 만든다. 이동 범위만큼 경계·그림자도 갱신한다. | 낮은 시점에서 윤곽, 접촉 그림자, 모션, 각도별 반사를 분리한다. 정점 간격보다 촘촘한 결은 실제 형상으로 세지 않는다. |
| 2.04 | Procedural Microdetail | 현행 일부. [필드 부분식](../../../../packages/rendering/src/features/material/node.ts#L115)과 [재질의 젖음 처리](../../../../packages/rendering/src/features/material/shaders/matter.ts#L148)가 있다. | 지질·경사에 고정된 주파수별 통계를 캐시한다. 실시간 수분은 층 가중치와 반사 평가에서 읽는다. | 원점 이동·재접근에서 같은 결이 돌아오고 비가 오면 젖음만 변하는지, 변경된 영역만 무효화되는지 확인한다. |
| 2.05 | Detail Normal Mapping | 현행. [상세 경사 읽기](../../../../packages/rendering/src/features/material/surface.ts#L196)와 [표면 결 합성](../../../../packages/rendering/src/features/material/surface.ts#L389)을 제공한다. | 접선축과 강도를 일치시켜 상세 경사를 합성하고 필터에서 잃은 성분만 외관 분포로 넘긴다. | 반전 UV, 삼면 투영 경계와 90° 회전에서 결 방향 및 하이라이트 폭이 따라오는지 검사한다. |
| 2.06 | Detail Texture Mapping | 현행. [색·알파 질의](../../../../packages/rendering/src/features/material/surface.ts#L169)와 [재질 층](../../../../packages/rendering/src/features/material/surface.ts#L376)이 있다. | 실제 반복 길이와 채널 의미를 선언한다. 미세색은 선형 공간에서 점유율로 가중하고 광택·금속성은 분포와 결합한다. | 투명 영역의 강한 색이 잎 가장자리로 새는 경우와 동일한 색의 서로 다른 재질을 비교한다. |
| 2.07 | Normal Distribution Function (NDF) | 현행 일부. [분포 슬롯](../../../../packages/rendering/src/features/lighting/brdf.ts#L22)은 `nh, alpha`를 받고 [홈 방향 반사](../../../../packages/rendering/src/features/lighting/brdf.ts#L283)는 별도 식이다. | 등방성은 기존 슬롯을 유지한다. 방향 분포에는 접선축, 반각 벡터, 공분산을 가진 평가와 대응하는 가림·표본화를 조합한다. | 축을 바꾼 두 표면과 등방 한계에서 반사 방향과 분포의 투영 면적 적분을 확인한다. |
| 2.08 | Appearance Prefiltering | P0 · 부분. [색 밉](../../../../packages/rendering/src/scene/images.ts#L12), [법선 폭 보정](../../../../packages/rendering/src/features/material/contract.ts#L255), [방향 영상](../../../../packages/rendering/src/features/geometry/impostors.ts#L425)은 다른 정보를 저장한다. | 면적·깊이·성분별 색과 기울기 모멘트를 같은 원본 범위에서 계산한다. 시점·광원에 따른 최종 반응은 프레임에서 구한다. | 같은 평균색을 가진 젖은 광물과 마른 모래를 한 재질로 평균한 경우와 성분을 나눠 적분한 경우를 원본과 대조한다. |
| 2.09 | Material LOD | 부분. [명시적 UV 미분](../../../../packages/rendering/src/scene/layout.ts#L372)과 [형상 LOD](../../../../packages/rendering/src/features/geometry/lod.ts#L77)는 있다. | 픽셀의 장·단축 길이, 입자 수, 통계 오차와 상주 상태에 따라 외관 단계를 고른다. 대표 교체와 독립적으로 선택 근거를 남긴다. | 형상만 고정한 실험과 외관만 고정한 실험을 교차한다. 시야각·해상도 변경, 페이지 지연 시 전환 이력과 휘도 도약을 본다. |

### 표면 함수를 유지하면서 통계를 합성하는 경계

[`defineMaterialOperation`](../../../../packages/rendering/src/features/material/operation.ts#L32)은 입력과 결과 노드 종류를 검증하고 선언 시 풀어낸다. [`recordSurface`](../../../../packages/rendering/src/features/material/operation.ts#L8)는 연산과 매개변수, 인자 순서, 표현식, 읽는 모듈과 균일값 등을 기록한다. [기존 노드 종류](../../../../packages/rendering/src/features/material/node.ts#L7)에는 기울기 모멘트 묶음이 없다. [`partitionSurface`](../../../../packages/rendering/src/features/material/node.ts#L115)는 `field.fractal@1`과 `field.cells@1`의 정수 격자 계산, 개별 표본, 미분, 조건부 평가를 구분한다. 공통 부분식이라는 사실만으로 시점 변화에 안전한 통계 캐시가 되지는 않는다.

**도입 순서**는 다음과 같다. 연산 이름과 자료 형식은 02 설계에서 결정한다.

1. `texture.slope → surface.detail → surface.layers → surface.wet`처럼 기존에 합성한 표면을 원본으로 보전한다. 입력 공간·단위·정적 여부·필요한 미분·보존할 통계를 버전 있는 데이터로 부가한다. 표면을 분석한 결과도 다른 층, 지형, 임포스터에 입력 가능한 자료로 둔다. 불투명한 사용자 식에서 통계를 추론할 수 없으면 원식 평가를 유지하고 이유를 기록한다.
2. **사전 계산**에서는 각 미세 영역의 점유 가중치 `a`와 기울기 벡터 `s`로 `W=Σa`, `M=Σa·s`, `S=Σa·ssᵀ`를 저장한다. 같은 면적 단위·방향·접선 기저에서 중복 없는 영역끼리 합한다. 기저 회전 `R`은 `M′=RM`, `S′=RSRᵀ`를 적용한다. 부모는 이 합계를 다시 합칠 수 있다. `W=0`은 무기여로 표시한다. 층 간 가림이 있는 방향에서는 먼저 보이는 몫을 계산한다.
3. **화면 평가**에서는 `μ=M/W`, `C=S/W−μμᵀ`를 복원한다. 서로 다른 결의 평균 차이도 분산에 포함된다. 흰색 도료와 금속처럼 같은 분포로 줄일 수 없는 성분은 가중 기여를 분리한다. [기존 층 혼합](../../../../packages/rendering/src/features/material/shaders/matter.ts#L122)은 거칠기의 네제곱을 보간하고 금속성과 색을 혼합해 단일 재질로 만든다. 소수의 대표 성분으로 축약할 때에는 각도별 오차와 저장 비용을 함께 기록한다.
4. **조명 인계**에서는 기존 [G-buffer 채널](../../../../packages/rendering/src/features/material/contract.ts#L166)의 폐색·거칠기·금속성·모델·젖음·반응성을 보전한다. 등방성 근사가 허용되면 기존 거칠기를 쓰고, 방향이 중요하면 기존 [방향성 인코딩](../../../../packages/rendering/src/features/material/contract.ts#L115)에 맞출 때의 오차를 비교한다. 공분산 전체나 희소 입자 ID가 필요하면 해당 변형만 추가 자료를 읽게 한다. 모든 픽셀에 저장할지 가시 표면의 식별자로 다시 조회할지는 대역폭과 재조회 비용으로 결정한다.
5. **반사 분배**는 동일한 기준 반사의 조밀한 해와 희소한 해를 정규화된 가중치로 섞는다. 희소 해의 기대 기여량과 조밀한 해를 직접 비교한다. 광원 방향, 광원 각반경, 시선, 그림자, 구름 투과율이 바뀌면 반응을 다시 평가한다. 입자 위치와 방향의 원본 통계는 유지한다. 지형 변형이나 법선 텍스처 편집은 영향받은 타일과 상위 통계를 다시 만든다.

한 가지 확장으로 모든 광원을 처리할 수 있는지도 별도 검토해야 한다. [BRDF 표 생성](../../../../packages/rendering/src/features/lighting/brdf.ts#L167)과 [환경광 사전 적분](../../../../packages/rendering/src/features/lighting/sphere.ts#L74)은 표본 추출과 근사에 의존한다. 예컨대 새 분포를 직사광 슬롯에 연결해도 기존 환경 맵이 그 분포에 맞춰 다시 적분된다는 보장은 없다. 어떤 광원 종류가 원본 분포를 사용하고 어떤 종류가 평균 근사로 남는지 실행 계획에 노출한다.

<a id="area-3"></a>
## 3. 서브픽셀 디테일 보존 · 10종

| 번호 | 기술 | 현재 근거와 한계 | 도입할 합성 | 최소 검증 |
| --- | --- | --- | --- | --- |
| 3.01 | Subpixel Detail Preservation | 부분. [화면 크기 판정](../../../../packages/rendering/src/features/geometry/lod.ts#L77) 뒤에 살아남은 형상에만 [표면 평가](../../../../packages/rendering/src/features/geometry/draw.ts#L162)가 적용된다. | 원본 ID 범위를 인계받은 집합·복셀·방향 영상이 점유율과 깊이·재질을 전달한다. | 잎 텍스처가 사라진 경우와 삼각형 자체가 한 표본도 생성하지 못한 경우를 따로 재현한다. |
| 3.02 | Alpha Coverage Preservation | P0 · 신규. [표준 마스크](../../../../packages/rendering/src/features/material/contract.ts#L210)는 평균 후 임계값을 적용한다. | 원본 판정 면적과 보이는 조건부 색을 분리해 집계한다. 깊이·색·그림자·굽기에서 같은 뜻을 유지한다. | [30% 마스크와 균일 반투명 마스크](#probe)를 구별하고 잎·하늘 면적 및 뒤 물체의 노출을 확인한다. |
| 3.03 | Alpha Coverage Mipmap | 신규. [텍스처 밉 생성](../../../../packages/rendering/src/scene/images.ts#L12)은 알파에 cutoff를 받지 않는다. | 기존 고정 판정용 면적 보정 밉 또는 확률 판정용 점유율 밉을 선언한다. 실제 판정 경로와 불일치하면 거절한다. | 홀수 크기·마지막 1×1·밉 사이 보간·cutoff 공유 오류를 검사하고, 달성 불가능한 고정 판정 면적의 잔차를 기록한다. |
| 3.04 | Alpha-to-Coverage | 대안. [WebGL 2 상태](../../../../packages/rendering/src/device/webgl2/state.ts#L97)에서는 꺼져 있다. | 다중 표본 색·깊이, 알파를 실은 출력, 표본별 쓰기와 최종 해석 방식이 호환될 때만 비교한다. 단일 표본 정책을 독립적으로 유지한다. | 표본 수별 면적 양자화, 가림 뒤의 색, 모션·깊이 해석, 장치 지원과 추가 저장량을 비교한다. |
| 3.05 | Normal Distribution Filtering | P1 · 부분. [법선 밉 길이](../../../../packages/rendering/src/features/material/shaders/mapping.ts#L127)로 잃은 퍼짐을 스칼라에 담는다. | 공통 접선 공간의 방향별 1·2차 모멘트를 합성하고 투영 영역에 맞게 읽는다. | [X와 Y의 반례](#probe)에서 분포의 장축이 돌아가는지, 등방 입력에서 임의 방향이 생기는지 검사한다. |
| 3.06 | Specular Anti-Aliasing | 현행. [화면 법선 미분](../../../../packages/rendering/src/features/material/contract.ts#L263)과 [지형의 접평면 이웃 평가](../../../../packages/rendering/src/features/terrain/projected.ts#L9)가 있다. | 실제로 해상된 이웃 변화와 밉에서 사라진 분산의 책임을 나눈다. 깊이 단절을 거칠기로 해석하지 않는다. | 실루엣 경계·가는 홈·지형에서 폭과 잔떨림을 비교한다. 이웃 두 번을 추가 평가하는 지형 경로의 시간을 별도 기록한다. |
| 3.07 | Toksvig Filtering | 현행. [`surface_toksvig`](../../../../packages/rendering/src/features/material/contract.ts#L255)는 평균 길이와 강도로 거칠기를 보정한다. | 저장 비용이 작은 등방 기준으로 유지한다. 같은 주파수 대역의 방향 통계가 유효할 때는 그 통계로 교체한다. | 평면 법선의 8비트 오차, 강도 0·1·2, 과대 거칠기 포화 구간을 독립 계산과 대조한다. |
| 3.08 | LEAN Mapping | 대안. [기존 방향성 인코딩](../../../../packages/rendering/src/features/material/contract.ts#L115)은 접선 각도 6비트와 강도 2비트를 쓴다. | 기울기 평균 두 값과 대칭 2차 모멘트 세 값을 필터 가능한 자료로 저장하고 기여 면적을 관리한다. | 작은 분산에서 양자화로 음의 고윳값이 발생하는지, 교차항의 부호와 저장량 대비 효과를 확인한다. |
| 3.09 | LEADR Mapping | 대안. [지형 높이·법선 평가](../../../../packages/rendering/src/features/terrain/projected.ts#L18)를 대조 경로로 쓴다. | 같은 변위 원본에서 현재 형상에 남긴 경사와 필터로 잃은 경사 분포를 분리한다. 입사·관찰 방향에 따른 미세 가림까지 비교한다. | 지형 단계 변경 중 윤곽과 반사의 이동, 낮은 태양에서 자기 가림, 변위와 재질의 중복 반영을 확인한다. |
| 3.10 | Anisotropic Filtering | 현행. [장면](../../../../packages/rendering/src/scene/layout.ts#L367)과 [지형](../../../../packages/rendering/src/features/terrain/draw.ts#L197)은 이방성 8을 요청한다. | 색과 통계 자료에 일관된 투영 미분을 준다. [WebGPU 전달값](../../../../packages/rendering/src/device/webgpu/device.ts#L333)과 [WebGL 2 확장 한도](../../../../packages/rendering/src/device/webgl2/samplers.ts#L43)를 분리 기록한다. | 경사진 도로·수변에서 방향별 선명도와 잘못된 반복 무늬를 비교한다. 확장 부재·상한 미달 시 실제 채택 상태를 남긴다. |

### `alpha`의 의미가 바뀌는 지점

[glTF 경로](../../../../packages/rendering/src/scene/gltf.ts#L779)에서 `MASK`의 기본 임계값은 0.5다. [`surface_standard`](../../../../packages/rendering/src/features/material/contract.ts#L210)는 재질·정점·텍스처 알파를 곱한 값 `a`를 `a−cutoff+0.5`로 이동한다. `surface.alpha ≥ 0.5`는 이때 원래의 `a ≥ cutoff`와 같다. 예컨대 `a=0.3`, `cutoff=0.7`이면 이동한 값은 0.1이다. 이를 확률로 사용하면 원래 탈락할 균일 영역의 10%가 남는다. 이동값은 `[0,1]`을 벗어날 수도 있다.

[표준 재질 생성](../../../../packages/rendering/src/features/material/define.ts#L69)은 마스크·투명 설정이 없을 때 알파를 1로 고정한다. 절차 재질의 [`surface.standard`](../../../../packages/rendering/src/features/material/surface.ts#L348)는 색·거칠기·금속성·폐색·높이·경사를 읽고 마스크를 자동으로 지정하지 않는다. [`surface.with`](../../../../packages/rendering/src/features/material/surface.ts#L376)와 [절단 역할](../../../../packages/rendering/src/features/material/surface.ts#L270)은 다른 경로로 들어온다. [유리의 투과 경로](../../../../packages/rendering/src/features/glass.ts#L133)도 별도다. 그러므로 새 판정을 모든 `surface.alpha`에 일괄 적용하면 기존 작품의 의미가 달라진다.

**두 파생 자료의 용도**를 제작 단계부터 구분한다.

- 고정 임계값을 유지할 작품은 밉마다 보정값을 찾아 원본과의 면적 차를 줄인다. 1×1의 이진 판정으로 30%를 정확히 나타낼 수는 없다. 잔차와 적용 가능한 임계값 범위를 저장한다.
- 확률 경로는 원본의 마스크 판정 `m=1[a≥cutoff]`를 각 미세 표본에서 구하고 픽셀의 투영 영역에서 가중 평균 `q=E[m]`을 만든다. 색은 선형 공간에서 `E[m·색]`을 함께 보존한다. 통과 후에는 `q>0`일 때 조건부 색 `E[m·색]/q`를 쓴다. 면적을 이미 뜻하는 입력에는 원본 임계값을 다시 적용하지 않는다. 마스크가 정점·가변 계수에 의존하면 고정 밉의 전제를 기록하고, 조건별 자료나 원본 평가로 분기한다.
- 겹친 표면의 가림은 같은 방향의 표본에서 앞부터 판정한다. 두 잎이 각각 50%를 가릴 때 위치가 완전히 일치하면 합친 면적은 50%, 서로 엇갈려 빈틈을 모두 메우면 100%다. 독립 가정의 75%는 두 경우를 모두 틀린다. 가림 상관을 보존할 깊이 층이나 방향별 자료의 필요성을 이 입력으로 결정한다.

| 소비 지점 | 실제 분기 | v3 연결 조건 |
| --- | --- | --- |
| [일반 기하](../../../../packages/rendering/src/features/geometry/draw.ts#L162) | 절단 대상은 `surface.alpha < 0.5`에서 버리고 LOD 디더도 적용한다. | [마스크 깊이 선행](../../../../packages/rendering/src/features/geometry/draw.ts#L208)과 표면의 위치·시드·투영 폭을 일치시킨다. 탈락 표본은 깊이도 쓰지 않는다. 발광 패스는 깊이 일치에 의존한다. |
| [그림자](../../../../packages/rendering/src/features/shadow/casters.ts#L151) · [프로브](../../../../packages/rendering/src/features/lighting/probes.ts#L313) | 각각 같은 고정 임계값을 쓴다. | 광원과 프로브의 투영 범위를 개별 계산한다. 주 화면의 시계열 문턱을 정적 캐시에 굽지 않는다. 마스크가 바뀌면 영향 범위의 캐시를 무효화한다. |
| [임포스터 굽기](../../../../packages/rendering/src/features/geometry/impostors.ts#L233) · [표시](../../../../packages/rendering/src/features/geometry/impostors.ts#L425) | 굽기에서 임계값을 적용한 뒤 표시할 때는 세 방향 중 깊이 교차에 성공한 방향의 가중치 합 `sum < 0.5`도 버린다. | 방향 신뢰도와 잎의 실제 면적률을 별도 보관한다. 굽기만 고쳐도 방향 전환의 실루엣 손실은 남을 수 있다. |
| [가상 기하 가시성 해석](../../../../packages/rendering/src/features/geometry/resolve.ts#L114) | 불투명 표준 재질 경로가 가장 앞의 소유자를 읽고 알파를 1로 둔다. | 마스크를 지원하려면 최근접 소유자를 확정하기 전에 판정하거나 다음 깊이 후보가 있어야 한다. 그 전까지 마스크는 기존 지원 경로로 보내고 대체 근거를 기록한다. |

**보수적인 가림**을 유지한다. 일부만 덮인 픽셀의 앞쪽 깊이를 계층 전체의 완전 가림 근거로 승격하면 틈 사이의 원경이 사라진다. 점유가 불확실하거나 시간축으로 바뀌는 곳은 가림 판정을 유보하거나 모든 해당 표본이 막혔다는 근거가 있을 때만 뒤쪽을 생략한다.

### 법선의 분산을 한 번씩만 반영하는 방법

표준 경로는 [`r=clamp(평균 길이+0.004,0.3,1)`](../../../../packages/rendering/src/features/material/contract.ts#L255)로 8비트 오차를 완화하고 `roughness⁴`에 `2·강도²·(1−r)/r`을 더한다. 절차 경로는 [매핑의 잃은 분산](../../../../packages/rendering/src/features/material/shaders/mapping.ts#L127)을 [`matter_finish`](../../../../packages/rendering/src/features/material/shaders/matter.ts#L168)로 전달한다. [투영 지형](../../../../packages/rendering/src/features/terrain/projected.ts#L34)은 이 분산과 이웃 경사 변화를 원래 거칠기에서 다시 계산한다. [가상 기하](../../../../packages/rendering/src/features/geometry/resolve.ts#L131)는 빈 픽셀과의 경계에서 생긴 미분을 배제한다.

도입 시 **어떤 주파수와 원본이 이미 처리됐는지**를 남긴다. 변위로 남은 대역, 필터된 법선에서 잃은 대역, 해상된 이웃의 변화, 재질 자체의 거칠기를 나눈다. 같은 법선 밉의 분산을 Toksvig와 LEAN에 두 번 넣지 않는다. 지형의 변위 통계에 포함된 미세 굴곡을 상세 법선으로 다시 얹는 경우도 거절하거나 중복 범위를 분리한다. 화면 미분은 확률적 탈락·분기 전에 계산해야 한다. [기존 그래프의 미분·조건부 구분](../../../../packages/rendering/src/features/material/node.ts#L115)을 유지하고, 경계의 미분을 버릴 때에는 어느 대역의 정보가 빠졌는지도 비교한다.

<a id="probe"></a>
## 현행 밉 생성기로 확인한 두 가지 손실

저장소 루트에서 Node.js 22.16.0으로 [`textureMips`](../../../../packages/rendering/src/scene/images.ts#L12)를 직접 호출했다. 첫 두 입력은 초록색 불투명 띠와 자홍색 투명 배경, 세 번째는 균일 알파, 마지막 두 입력은 x축 또는 y축으로 기울어진 법선 쌍이다. 출력은 각 정사각형 밉의 `폭/알파가 128 이상인 텍셀 수/첫 텍셀의 R/G/B/A`다.

```sh
node --experimental-strip-types --input-type=module <<'JS'
import { textureMips } from './packages/rendering/src/scene/images.ts'
const test = (name, n, at) => {
  const pixels = new Uint8Array(n*n*4)
  for (let i = 0; i < n*n; ++i) pixels.set(at(i), 4*i)
  const levels = textureMips({ id: name, width: n, height: n, pixels,
    encoding: n===10 ? 'color' : 'data' }, n, n)
  console.log(name, levels.map(({width, pixels:p}) =>
    [width, p.filter((v,k)=> k%4===3 && v>=128).length, ...p.slice(0,4)].join('/')).join(' '))
}
for (const k of [2,3]) test('mask'+k,10,i=> i%10<k ? [0,255,0,255] : [255,0,255,0])
test('flat',10,i=>[0,255,0,77])
test('X',2,i=>[i%2 ? 204 : 51,128,230,255])
test('Y',2,i=>[128,i%2 ? 204 : 51,230,255])
JS
```

```text
mask2 10/20/0/255/0/255 5/5/0/255/0/255 2/0/203/170/203/102 1/0/231/124/231/51
mask3 10/30/0/255/0/255 5/10/0/255/0/255 2/2/170/203/170/153 1/0/218/149/218/77
flat 10/0/0/255/0/77 5/0/0/255/0/77 2/0/0/255/0/77 1/0/0/255/0/77
X 2/4/51/128/230/255 1/1/128/128/230/255
Y 2/4/128/51/230/255 1/1/128/128/230/255
```

- **점유율**은 `mask2`에서 20% → 20% → 0% → 0%, `mask3`에서 30% → 40% → 50% → 0%로 바뀐다. `mask3`와 `flat`의 마지막 알파는 모두 77이지만 원본에서 고정 판정을 통과한 면적은 각각 30%, 0%다. 평균 알파 하나로 둘을 복구할 수 없다. `mask3`의 마지막 RGB에는 투명 배경색도 들어갔다.
- **방향**은 `X`와 `Y`의 마지막 텍셀이 모두 `128/128/230/255`가 되면서 구별할 수 없게 된다. 길이를 이용한 보정은 두 입력에 같은 거칠기를 준다. 두 원본에서 큰 기울기 분산이 놓인 축은 서로 다르다.
- **해석 범위**는 각 원시 밉의 텍셀을 직접 센 결과다. 필터 보간, 카메라 투영, 깊이 검사, 시간 누적, 실제 FHD·4K 픽셀의 면적이나 GPU 성능은 이 수치로 판정할 수 없다.

## 도입 순서와 검증 분업

1. **원본과 비교 기준을 먼저 고정한다.** [장면 패킹 시험](../../../../packages/rendering/tests/scene-pack.test.ts#L347)을 보완해 이미지 재사용, 서로 다른 임계값, 면적·조건부 색·방향 통계를 독립적인 CPU 적분과 비교한다. [재질 시험](../../../../packages/rendering/tests/material.test.ts#L36)에 문서 왕복, 중복 제거, 분기 전 미분, 지원하지 않는 통계의 진단을 연결한다. [현행 연산 확장 시험](../../../../packages/rendering/tests/material.test.ts#L195)처럼 재합성 전후의 의존성과 결과를 비교한다.
2. **확률적 조명 없이 면적과 반사를 검증한다.** 기존 고정 판정, 면적 보정 밉, 실제 점유율과 안정 해시를 같은 입력에서 비교한다. 등방 보정과 방향 통계도 따로 교체한다. [확률적 패치 시험](../../../../packages/rendering/tests/gpu/material-surfaces.test.ts#L261), [필드 분산 시험](../../../../packages/rendering/tests/gpu/material.test.ts#L109), [LOD 디더 복원 시험](../../../../packages/rendering/tests/gpu/temporal.test.ts#L250)을 각각 출발점으로 삼는다. 필름 그레인을 끄고 복원 전과 후를 모두 남긴다.
3. **그다음 표본 비용과 시간 안정성을 잰다.** 고정 해시와 변화하는 문턱, 공간 순위와 시공간 순위, 전수 조명과 확률적 선택, 평균 반사와 미세 반사를 한 번에 하나씩 교체한다. 고정 시드의 재현과 여러 시드의 평균·오차 범위를 분리한다. 화면에서는 [제안된 화질 기준](evaluation.ko.md#quality)에 맞춰 64×64 영역별 잎·하늘의 점유율 오차, 윤곽, 선형 HDR, 각도별 반사, 잔상과 재노출을 기록한다.
4. **두 백엔드에서 원본 격자를 확인한다.** WebGPU와 WebGL 2 각각 1920×1080, 3840×2160의 내부 색·깊이·모션·복원·표시를 1:1로 둔다. [표면 입력](../../../../packages/rendering/src/features/material/contract.ts#L148)의 `temporal_detail` 배율과 UV 미분, 실제 사용한 밉과 텍스처 필터를 기록한다. 같은 시야·거리에서 4K는 FHD보다 픽셀 수가 4배이고, 평탄한 투영에서 한 픽셀이 덮는 선형 길이는 약 절반이다. 선택된 외관 단계까지 같도록 강제하면 4K에서 표현 가능한 결을 잃을 수 있다.
5. **규모와 비용을 분리한다.** 원본 종류 수와 인스턴스 수를 각각 늘려 중복 생성된 통계 바이트, 편집 뒤 다시 굽는 범위, 캐시 적중, 대표별 읽기 수, GPU 시간과 시간 계측 유효성을 비교한다. 가령 전 화면 RGBA16F 한 장의 이론상 저장량은 `폭×높이×8`로 FHD 15.82 MiB, 4K 63.28 MiB다. 이력·밉·다중 표본·정렬·추가 채널은 별도다. 공통 버퍼를 늘리기 전에 선택된 재질만 조회하는 경로와 대조한다.

**이 문서의 확인 범위**는 위 소스·시험 정의 조사와 CPU 밉 반례까지다. 새 렌더링 연산, GPU 시험 실행, 실기 화질·성능 판정은 포함하지 않았다. 02에서는 원본 마스크와 실제 점유율의 타입, 범위별 통계 형식, 가상 기하의 마스크 수용 조건, 표본의 용도와 공유 규칙, 지원하지 않는 조합의 처리 방식을 결정해야 한다.
