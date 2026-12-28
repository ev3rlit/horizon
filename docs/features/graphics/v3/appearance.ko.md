# Graphics v3 02 · 표본, 점유율, 반사와 시간 이력

[통합 설계](architecture.ko.md) · [선언](interfaces.ko.md#author) · [공간 선택](representation.ko.md#cut) · [패스와 예산](execution.ko.md) · [관련 기술](techniques.ko.md#area-1)

**수관의 구멍은 물체의 특징이고, 반짝임은 빛에 대한 반응이다.** 움직이지 않는 잎을 시간마다 새로 뿌리거나 화면 전체에 잡음을 더하지 않는다. 같은 좌표에서 무엇을 덮었고 어떤 방향으로 빛을 반사했는지 먼저 계산한 뒤 그 분포를 제한된 표본으로 읽는다.

<a id="samples"></a>
## 1. Stochastic Rendering

아래 서명은 [공통 슬롯](../../../../packages/rendering/src/features/common/temporal.ts#L7)과 [재질 연산](../../../../packages/rendering/src/features/material/index.ts#L24)에서 전개할 논리 함수다. `u`는 [0,1)의 무차원 표본, `pdf`는 해당 측도에서의 확률 질량 또는 밀도다.

```text
rank(sequence, domain, stableKey, pixel, phase, dimension) → u
pick(distribution, u)                                     → event, pdf, measure
estimate(event, incident, surface, pdf, measure)           → linearRGB, secondMoment
```

| 표본 영역 | 키와 위상 | 공유하는 범위 |
| --- | --- | --- |
| 원본 배치·미세 입자 | 원본 ID·절대 격자·제작 시드. 시간 위상 0 | 생성과 재방문, 근경과 원경의 원본. 배치 시드는 적분 시드와 별도다. |
| 면적 판정 | 재질 영역, 표면 좌표의 두 인접 스케일, 매개변수 `mode`. 고정 해시는 위상 0, 확률 모드는 채택한 뷰의 위상 | 같은 뷰와 표본에서 깊이·표면·발광·소유자 재생은 동일한 결정을 쓴다. 광원·프로브는 각 투영에 맞는 별도 고정열을 사용한다. |
| 표현 전환 | 같은 소유 범위와 전환 번호, 픽셀, 전환 차원 | 양쪽 표현에 같은 난수를 주고 부등호를 반대로 사용한다. 면적 판정의 난수와 분리한다. |
| 광원·재질층·텍스처 | 뷰별 픽셀, 시공간 순번, 차원 2·3·4 이상 | 서로 다른 적분 변수에는 독립적인 치환을 쓴다. 카메라 지터는 [기존 지터](../../../../packages/rendering/src/scene/camera.ts#L32)를 유지한다. |

기준 표본 자료 `rank.v1`은 128×128×64의 16비트 순위와 생성 판·내용 지문을 갖는다. 한 슬라이스에서 0~16,383을 한 번씩 사용하고 `u=(rank+0.5)/16384`로 읽는다. 논리 크기는 2MiB다. 정수 읽기가 맞지 않는 경로는 두 바이트를 최근접으로 읽어 같은 정수를 복원한다. 단순한 셔플이 공간·시간 스펙트럼을 보장하지 않는다. 원본과 생성 조건을 보관하고 [표본열 시험](acceptance.ko.md#quality)을 통과한 자료만 blue 또는 STBN으로 등록한다. 빠진 자료를 백색 난수로 바꾸지 않는다. 정지 해시에서는 스케일별 균일 난수를 같은 가중치로 선형 보간하면 분포가 변한다. 별도 균일 표본으로 인접 스케일 중 하나를 고른 뒤 그 스케일의 해시로 판정한다.

`lighting:'all'`은 전수 평가다. `importance`는 기존 선택 대상 중 비음수의 상한을 가중치로 두고, 유효하지만 상한이 불확실한 후보에는 양수 하한을 보장한다. 이산 선택은 `Lᵢ/pᵢ`, 입체각 표본은 `fᵣ Lᵢ max(0,n·l)/p(ω)`로 추정한다. 0 확률에 양의 기여가 있거나 단위를 섞으면 전수 경로로 돌아간다. 같은 광원을 두 추정기에 모두 넣지 않는다. 확률적 텍스처는 필터 탭의 값과 추출 확률을 대응시킨다. 부호가 있는 커널은 절댓값에 비례해 뽑고 원래 부호를 복원한다. 필터 탭 추정값을 알파 문턱에 바로 넣어 비선형 편향을 만들지 않는다.

<a id="coverage"></a>
## 2. Subpixel Coverage Preservation

`alpha` 하나를 세 의미로 재사용하지 않는다. [원본 표면 계약](../../../../packages/rendering/src/features/material/contract.ts#L210)은 고정 문턱을 `a−cutoff+0.5`로 옮긴다. 이 값은 면적이 아니다. 원본 굽기와 런타임은 다음 입력을 구별한다.

```text
rawMask = {alpha, cutoff, factorsRevision}
thresholdMip = {referenceCutoff, correctedAlpha, maxAreaError}
areaMip = {mass, coveredMass, coveredLinearRGB, depthRange, jointSampleRef}
coverage(rawMask | thresholdMip | areaMip, footprint, policy, u)
    → {hit, occupancy, conditionalRGB, depth, fullyOpaque, evidence}
```

1. 미세 표본에서 `m=1[a≥cutoff]`를 계산한다. 총 면적 `W=Σw`, 가린 면적 `C=Σwm`, 선형색 적분 `S=ΣwmL`을 함께 축소한다. 홀수 폭·비정사각 텍스처도 부모별 실제 겹침 면적으로 누적한다. 상위에서는 `W,C,S`를 합친다. `W=0`은 자료 없음, `C=0`은 알려진 빈 공간이다. 미리 면적으로 선언한 자료는 원본 문턱을 다시 적용하지 않는다.
2. `hashed`와 `stochastic`은 `q=C/W`에서 `u<q`일 때만 적중한다. 적중한 표본의 조건부 색은 `S/C`다. 면적을 다시 곱하지 않는다. `cutout`은 해당 재질 문턱에 대한 면적 오차가 가장 작은 밉별 보정값을 쓴다. 같은 값으로 뭉쳐 목표 면적이 불가능하면 `maxAreaError`를 남기고 안정 해시나 세밀한 원본으로 명시적으로 교체한다. 자동 경로에서도 선언이 금지한 방식을 선택하지 않는다.
3. 가림이 겹친 경우 [공동 광선](representation.ko.md#voxel)의 첫 유효 적중을 사용한다. 부분 점유 표본이 적중하면 그 표본의 깊이를 쓰되 다른 표본을 통째로 가리는 완전 차폐 증명에서는 제외한다. `fullyOpaque`는 영역 전체의 불투명성을 증명한 경우만 참이다. 실제 반투명 유리·물은 기존 투과·혼합 처리를 유지한다.
4. 20%·30% 마스크와 같은 마지막 알파를 가진 평면을 구별한다. 예를 들어 100개 중 30개가 불투명하고 각각 선형색 2라면 `C=30, S=60`이다. 통과 표본은 2, 전체 기댓값은 0.6이다. 동일한 평균 알파 0.3의 평면에 원본 문턱 0.5를 적용하면 `C=0`이다. 한 픽셀보다 작은 삼각형 자체가 래스터되지 않으면 [상위 대표 선택](representation.ko.md#cut)으로 영역부터 확보한다.

| 소비자 | 적용 시점과 오류 방지 |
| --- | --- |
| [깊이·일반 표면](../../../../packages/rendering/src/features/geometry/draw.ts#L162) | 조기 기각 전에 동일한 미분·원본 좌표를 준비한다. 선행 깊이와 본 표면의 판정이 다르면 실패다. |
| [전용 가상 래스터](../../../../packages/rendering/src/features/geometry/resolve.ts#L114) | 현재 불투명 승자 한 명 뒤에서의 기각은 뒤쪽을 복원할 수 없다. 03에서는 마스크를 판정 가능한 일반 하드웨어 경로로 분류한다. 단일 소유자 경로로 강제하면 거부한다. |
| [임포스터](../../../../packages/rendering/src/features/geometry/impostors.ts#L233)·복셀 | 원본 마스크에서 면적과 유효 깊이를 굽는다. 방향 교차의 신뢰도와 면적률을 분리하고 이미 확정한 공동 광선에 같은 마스크를 또 적용하지 않는다. |
| [그림자](../../../../packages/rendering/src/features/shadow/casters.ts#L151)·[프로브](../../../../packages/rendering/src/features/lighting/probes.ts#L313) | 광원·반사 시점별 투영 영역과 고정 시드를 사용한다. 캐시 의존성에 마스크와 변형 판을 넣는다. 한 시점에서만 잎이 사라지면 실패다. |

<a id="surface"></a>
## 3. Statistical Material Representation

[표면 연산과 분할](../../../../packages/rendering/src/features/material/index.ts#L24)은 원본 식, 읽은 좌표, 미분, 시각, 젖음과 광원 의존성을 제공한다. 같은 `material` 참조에서 근경 함수와 원경 통계를 만든다. 정적 수식만 굽고 시각·젖음·시선·조명은 나중에 평가한다. 미분이 정의되지 않은 계산이나 변경 범위를 알 수 없는 절차 재질은 무리하게 굽지 않는다.

```text
statistics(surface, domain, footprint, frame) → {mass, area, lobes[], support, error}
combine(childrenInCommonBasis)              → statistics
appearance(statistics, derivatives, state)  → {normal, roughness, basis, lobes, energy}
shade(appearance, visibility, sky, sun, u)  → sceneLinearRGB
```

- **표면 단위.** 픽셀의 표면 투영 미분 두 개로 타원의 장·단축과 방향을 구한다. 원본 형상과 외관의 상세 단계를 독립적으로 고른다. 그늘진 경사면, 수면과 기울어진 지붕에서 동일한 거리 문턱을 쓰지 않는다. 미분이 무효면 보수적인 상한으로 다시 읽는다.
- **법선 분포.** 동일한 접선 기저의 가시 표본에서 `s=(−nₓ/n_z,−nᵧ/n_z)`를 구한다. `n_z≤0`이거나 접선에 가까워 상한을 벗어나면 별도 방향 구간으로 나눈다. 하위 자료에서 면적 가중합 `W, Σws, Σwssᵀ`를 저장한다. 공통 기저로 맞춘 합에서 `μ=Σws/W`, `Σ=Σwssᵀ/W−μμᵀ`를 얻는다. 작은 음의 고윳값은 양자화 한도 안에서만 0으로 고치고 나머지는 반려한다. 서로 다른 기저의 비선형 기울기는 원본 방향으로 재투영한 뒤 다시 적분한다.
- **재질층.** 불투명 마른 광물, 금속, 습윤층은 통계 행을 분리한다. 행에는 프로그램·국소 기저, 조건부 면적, 선형 반사율, 고유 거칠기, 비등방 축·분산, 미세 입자 밀도·에너지를 둔다. 1판은 한 위치에 최대 두 개의 분리된 반사 분포를 저장한다. 더 필요하면 세분화하거나 직접 평가한다. 면적 혼합과 위에 쌓인 코팅의 투과·반사를 구분한다.
- **중복 제거.** `normals:'length'`는 기존 [법선 길이 보정](../../../../packages/rendering/src/features/material/contract.ts#L253)을 유지한다. `slopeMoments`는 기울기 분포로 반사 함수를 적분한다. 고유 거칠기를 줄이거나 같은 통계에 길이 보정까지 더하지 않는다. 실제 정점 변위, 세부 법선, 미해상 기울기 대역을 분리하고 경계에서 가중치 합을 1로 맞춘다. 기하의 실루엣을 바꾸는 변위를 단순 색상으로 옮기지 않는다.
- **반짝임.** `glints:true`에서 분포의 지정된 반사 성분을 `(1−a)·평균 + a·입자 추정량`으로 나눈다. `a∈[0,1]`은 투영 면적과 입자 수에 따라 감소한다. 입자 추정량은 같은 평균을 갖도록 입자 표본의 확률로 정규화한다. `glints:false`는 `a=0`이다. 광원·시점 변화에만 실제 입자가 드러나고, 구름 투과율과 그림자는 두 성분 모두에 적용한다. 평균과 반짝임을 완전한 두 광원으로 합산하지 않는다.

**마지막 표면에 통계를 연결하는 방법.** [공통 네 출력](../../../../packages/rendering/src/features/frame/check.ts#L59)에 다섯 번째 색 출력을 추가하면 현재 계약과 충돌한다. 일반 표면은 기존 경로를 쓴다. 방향 통계가 필요한 타일은 [별도 소유자 패스](execution.ko.md#passes)에서 실제 최전면 ID·기여 위치를 얻어 `far.surface`에 연결한다. 조명·환경 반사가 같은 위치의 자료를 조회해 기본 응답을 한 번 대체한다. 단일 거칠기로 충분하다고 입증된 경우에만 통계 조회를 생략한다. 디버그 화면에는 표면 키, 기여 층, 투영 폭, 선택·거부 이유를 제공한다.

<a id="light"></a>
## 4. 먼 그림자와 대기

기준 월드의 태양·날씨·바람·노출 입력은 한 게시 판에서 고정한다. [현행 캐스케이드](../../../../packages/rendering/src/features/shadow/cascaded.ts#L40)는 20km 한도가 있다. 기준 설정에서는 카메라에서 4km까지 정밀 캐스케이드를, 3.5km부터 32km 조망 경계와 수광 범위까지 광원 공간의 집합 캐스터와 방향별 투과 지도를 사용한다. 3.5~4km는 공통 수광점에 대한 두 가시율을 정규화한 가중치로 교차한다. 두 그림자를 곱하지 않는다. 먼 셀은 높이·태양 각과 수광 경계에서 역으로 캐스터를 찾고 카메라 밖도 포함한다. 낮은 태양, 긴 교량 그림자처럼 상한을 넘으면 해당 구역의 정밀 캐스터를 요청한다.

정적 투과 자료와 움직이는 구름의 투과율은 의존하는 판이 다르다. 같은 구름을 햇빛과 배경에 두 번 적용하지 않는다. [기존 대기 합성](../../../../packages/rendering/src/features/atmosphere/composite.ts#L38)의 `L_fog + T_fog × (L_air + T_air × L_surface)`를 표면까지 한 번 계산한다. 가린 광선과 통과한 광선은 각각 실제 깊이의 산란을 받는다. 하늘을 앞쪽 깊이로 당겨오지 않는다. 주 화면·반사·물·그늘은 같은 시각의 대기와 조명을 사용하되 캐시 갱신 조건은 각 투영과 의존 판을 따른다.

<a id="time"></a>
## 5. 전환과 시간축 복원

1. **전환.** 같은 정점에 대응하면 [지형 정점 이동](../../../../packages/rendering/src/features/terrain/draw.ts#L163)을 우선한다. 다른 표현은 공통 투영 영역에서 `u<t`면 새 표현, 나머지는 이전 표현을 사용한다. `t=(k+1)/frames`이며 k는 수락된 전환 횟수다. `dither`는 기존 [디더](../../../../packages/rendering/src/features/common/culling.ts#L109)의 상보 관계, `stochastic`은 독립 전환 차원을 사용한다. 단독 적중 광선에서는 유효한 한쪽만 남긴다. 새로 삭제한 형상에 이 규칙을 적용하지 않는다. 두 표현을 동시에 유지할 예산이나 대응 증명이 없으면 완전한 새 범위로 원자적으로 교체한다.
2. **재투영.** 모션은 현재 UV − 이전 UV로 통일하고 지터를 제외한다. [기존 준비·누적·선명화](../../../../packages/rendering/src/features/temporal/resolve.ts#L173)를 각 한 번만 통과한다. `history:'local'`은 원본 범위·통계 판·물질점의 호환성을 표시하는 뷰별 32비트 토큰과 변동 영역을 쓴다. 토큰은 원본 키를 전부 비교하고 부여하며 재사용 전 관련 이력의 수명이 끝나야 한다. 0은 대응 없음이다. 현재·과거 각 4B/px다. `history:'off'`는 고정 표본과 단일 프레임 복원만 사용한다.
3. **거부.** [컷과 탐색](../../../../packages/rendering/src/features/temporal/policy.ts#L54), 투영 모델·뷰 크기·월드 계보·장치 세대 변경은 뷰 전체를 초기화한다. 같은 판의 더 정밀한 표현은 물질점·깊이 구간·모션과 가시 면적이 호환되는 부분만 재사용한다. 편집, 슬롯 교체, 새로 드러난 표면은 이전과 현재의 투영 합집합을 거부하고 필터 이웃만큼 넓힌다. 이전 UV 보간의 기여 탭도 검사한다. 새 화면 밖·표식 불일치·전후 위치 불명은 가중치 0이다.
4. **색 제한.** 통과한 과거만 [이웃 평균과 편차](../../../../packages/rendering/src/features/temporal/resolve.ts#L388)로 제한한다. 시간축 편차를 재질의 기울기 분산에 합산하지 않는다. 강한 실제 반사와 잔상은 같은 시점의 고표본 결과로 판단한다. `scene.reactive`는 반응량을 전달하고 토큰 검사를 대체하지 않는다.
5. **원본 격자.** 해상도 변경, 동적 축소, TSR 확대를 금지한다. 원본 픽셀의 시간축 표본 통합은 허용한다. 재생의 위상은 백엔드 전역 프레임 번호 대신 채택된 뷰별 표본 번호에 묶는다. 둘째 뷰나 거부된 제출이 첫 뷰의 수열을 밀면 실패다. [D01 차이 좌표](analysis-temporal.ko.md)는 최초로 갈라진 채택 프레임과 탭까지 추적한다.
