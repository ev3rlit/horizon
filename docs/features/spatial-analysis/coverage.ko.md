# Spatial Analysis · 01 근거에서 03 시험까지

[통합 계약](contract.ko.md) · [개발 순서](development.ko.md) · [판정표](acceptance.ko.md) · [01 원자료별 분류](analysis-inventory.ko.md)

기능명을 누르면 기존 구현과 한계가 적힌 01 행으로 이동한다. 단계는 해당 의미를 처음 인수하는 시점이다. 예를 들어 P0에서 연결 성분을 구하고 P1에서 분기의 차이를 검사한다. 원문 §19의 첫 일곱 조사 항목은 Phase 0에서 조사했고 표에는 그 근거를 다시 확인할 구현 단계를 적었다. 해당 시험에서 검증할 범위는 아래 규약과 01 행을 함께 읽는다.

[원문](original.ko.txt) 표 305항목, 문장으로 제시한 보충 12항목과 [재질 제안](../composable-learning/texture-analysis/proposal.ko.md#L40)의 47개 이름을 별도로 추적한다. 재질의 25개는 공통 이름을 공유하고 22개는 도메인 대응표에 연결했다. 같은 이름이라도 원래의 절과 입력을 유지한다. 이 수는 공개 함수 수가 아니다.

<a id="routes"></a>

## 1. 합성의 의미와 구현 경계

01의 수학 후보 113개 중 71개의 **합성** 판정은 계산 경로의 존재를 뜻한다. 임의의 크기·표현을 그대로 저장하고 실행할 수 있다는 보장은 없다. 03은 다음 순서로 전개한다.

| 저장·실행 범위 | 해당 의미와 기본 규약 | 검산 기준 |
| --- | --- | --- |
| 저장된 행 수식 | 순위·조건·중심 모멘트·거리·노출당 빈도. 지점과 유효 쌍을 행으로 공급한 다음 정렬·사상·묶음·축약한다. 계수표·참조 판도 입력이다 | [D 전체 수식](contract.probe.mjs#L43)과 [기존 필드 평가](analysis-ir.ko.md#declaration)는 실제 실행했다. 3·4차 표준화 모멘트는 모집단 기준, 첨도는 기본값에서 3을 빼지 않는다. 0분산은 미정이다 |
| 창·이웃 준비 후 합성 | 분포·공간 상관·공동 분포·미분·시간쌍은 공급자가 좌표·유효 쌍과 측도를 만든다. 표준 행 계산에서 표현 가능한 항은 유지한다 | 변위별 평균 제곱차의 절반이 반분산이다. 상관 길이는 양의 거리에서 처음 1/e 이하가 되는 선형 보간점이다. 해당 범위에서 없으면 관측 하한만 준다 |
| 작은 입력의 전수 대조 | 점·반경·밀도·형상·경로는 유한한 후보 열거를 먼저 둔다. 검색 인덱스는 같은 후보 집합을 보장할 때만 대체한다 | 방향 없는 두 점의 쌍, 반경 이하, 거리와 ID 순. K는 관측 면적×순서쌍 수/(n(n−1)), 기본 무보정에 외곽 편향 표시. Moran I는 자기 제외, 대칭 이진 인접, 가중치 합과 분산 0이면 미정이다 |
| 배열·연결 실행 뒤 합성 | FFT, 필터와 라벨은 실행 포트가 버퍼를 준비한다. 대역·방향·연결 성분과 지연·다중 스케일 요약만 필요한 순서로 잇는다. 원계수를 버린 상태에서 위상을 요청할 수 없다 | 직접 DFT, 작은 마스크의 전역 순회, 직접 거리·유량과 대조한다. 배치 순서와 타일 수를 바꿔도 보장 범위가 같아야 한다 |
| 도메인 증거를 바인딩한 합성 | 궤적·빛·게임 상태·관찰자 응답은 권한과 시각을 확인한 공급자가 준다. 공통식에 해석용 함수를 합성한다 | 측정과 추정, 시간 누락과 비활성, 광학적 순서와 평가자 독립성을 구별한다. 에셋·관찰자·실행기는 선언에 넣지 않는다 |

### 03에서 고정할 상세 규약

- **분포와 거리**는 공통 지지집합에 맞춘다. 색 팔레트는 고정 구간 질량 내림차순·구간 번호순, 대비는 선형 휘도 모집단 편차, 채도는 기존 최대−최소 변이를 명시한다. 엔트로피와 Jensen–Shannon은 밑 2, 0 log 0은 0, 거리는 발산의 제곱근이다. 히스토그램 교집합은 구간별 최솟값 합이다. 코사인 거리는 1−정규화 내적, 영벡터는 미정이다. 1차원 수송만 공통 누적 방식으로 지원한다.
- **스펙트럼과 스케일**은 부호 있는 주파수에서 방사 거리·각도를 계산한다. DC를 제외하고 동률 최고점은 모두 반환한다. 기울기는 양수 대역 중심과 모드 평균 전력의 로그 쌍에 대한 최소제곱값이다. 축별 2의 거듭제곱 길이, 직사각 창과 선택적 Hann 창을 지원한다. 창 보정은 제곱 평균으로 나눈다. Hann의 합이 0이면 거부한다. Haar는 인접 합·차를 √2로 나누어 축별 적용하고 홀수는 명시적 연장 없이는 거부한다. 가우시안 5탭 [1,4,6,4,1]/16 후 2배 축소, 이전 크기로 보간한 값과의 차로 잔차를 정의한다. 크기별 점유 상자 수의 로그 기울기는 사용한 스케일에서만 해석한다.
- **구조와 방향**은 배경 제외 면적, 노출 변 길이, 4π·면적/둘레², 중심 2차 모멘트 고윳값 비의 제곱근으로 형상을 기록한다. 0분모는 미정이다. Hessian은 축별 이차·혼합 차분, 구조 텐서는 기울기 외적의 가중 평균이다. 이방성은 큰 고윳값과 작은 고윳값의 차/합이다. 방향 통계는 축이면 각도를 두 배 한 원형 평균·합벡터 길이를 쓴다. 골격은 2D 8연결 전경과 4연결 배경의 끝점을 보존하는 Zhang–Suen 두 하위 단계로 고정한다. 인접 분기 픽셀을 한 정점으로 합치고 차수 2 사슬을 물리 길이 변으로 축약한다. 고리도 별도 보존한다.
- **지형·식생**은 8이웃의 양의 낙차/거리 최댓값으로 흘린다. 동률은 전역 인덱스순, 평지는 보류한다. 유역은 확인한 출구로 가는 셀 집합이다. 능선·골은 횡단 곡률의 부호와 임계값, 침식은 같은 판 기준의 전후 높이 차로 제한한다. 개체 집단은 반경 그래프의 연결 성분으로 묶는다. 기본 커널은 반경 원판의 면적당 개수다. 종 다양성은 종별 비중의 엔트로피, 경쟁은 반경 내 수관 중첩의 측정값으로 한정한다.
- **표면·필드·광학**은 단위 법선과 면적을 고정한다. Chamfer는 양쪽 최근접 유클리드 거리 평균의 산술평균, Hausdorff는 양쪽 최대다. 두께는 양방향 교차가 확인된 곳에서만, 대칭은 명시한 기준면을 반사한 뒤 비교한다. 벡터 미분은 성분별 Jacobian에서 구하고 난류는 평균 제거 속도 성분별 전력 합의 절반으로 둔다. 광학 신호는 앞쪽 신호에 앞쪽 투과율×뒤쪽 신호를 더한다. 시간 스펙트럼에는 등간격 복소 계수를 사용한다.
- **지역·지각**은 공통 유효 창의 평균·분산·공분산으로 구조 유사도를 구한다. 11×11 가우시안 σ=1.5, 선형 [0,1], 상수 0.01²·0.03², 완전한 창의 산술평균을 기본으로 한다. 패치 분포와 Gram은 고정된 휘도·기울기 특징의 8×8 비중첩 패치 평균 벡터와 외적 평균이다. 특징 거리·스케일별 차이는 원값을 함께 제공한다. 사람의 선호를 추정하는 학습 모델로 사용하지 않는다.
- **시공간·위상**은 시간 차로 나눈 변화, 유효 지속 시간과 사건/노출량을 분리한다. 2D 비순환 격자의 유한 초수준 집합에서 전경 4·배경 8방향을 사용한다. 값이 같은 칸은 동시에 삽입한다. 성분 병합은 더 먼저 생긴 쪽, 동률은 최소 전역 인덱스가 남는다. 구멍은 역방향의 배경 병합과 외부 무한 성분으로 대응시킨다. 같은 단계의 수명 0은 제외하고 끝까지 남은 것은 열린 구간으로 표시한다. 공통 임계열의 성분·구멍 수 절대차를 구간 폭으로 적분한다. 단순 개수열에서 개별 수명을 추정하지 않는다.

### 중복과 보류

| 항목 | 이번 결정과 다시 검토할 조건 |
| --- | --- |
| Spatial Data, distanceTransform, isotropy | 공급자의 원 데이터, 기존 거리 필드와 이방성 지수의 보수를 사용한다. 부호나 측도·정규화가 달라 등가성이 깨질 때만 분리한다 |
| 새 패키지 일괄 생성, 자동 학습·그래프 탐색 | 기존 하위 경로와 외부 AI에 역할이 있다. 독립 배포 수요와 의존성 검사 결과, 학습 주체에 대한 별도 결정 없이는 추가하지 않는다 |
| 일반 고차 위상, 주목도 모델, 학습된 지각 모델, 레벨 균형 | P3의 유한 평면 대조, 특징 비교와 사건 분석까지 지원한다. 일반 복합체는 독립 정답·수요, 주목과 지각은 주시·선호 자료, 밸런스는 정책별 플레이 결과와 상관 검증이 있어야 확장한다 |
| SIMD/WASM, 원격 실행 | [측정 기준](acceptance.ko.md#cost)을 충족할 때 별도 가속을 검토한다. P2의 취소·재시도·권한 계약을 재사용하되 원격 전송은 실제 공급자·보관·재시도 증거가 없으면 거부한다 |

## 2. 입력·특징·비교

| 원문 절 | 기능과 01의 판정·소스 | 주 단계·결정 | 인수 |
| --- | --- | --- | --- |
| 4.1 | [`Scalar Field`](analysis-inventory.ko.md#L42) · [`Vector Field`](analysis-inventory.ko.md#L43) · [`Regular Grid`](analysis-inventory.ko.md#L45) · [`Implicit Function`](analysis-inventory.ko.md#L50) · [`Sampled Function`](analysis-inventory.ko.md#L51) | [P0](development.ko.md#p0) · [D2](contract.ko.md#source) | [A02](acceptance.ko.md#a02) |
| 4.1 | [`Tensor Field`](analysis-inventory.ko.md#L44) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 4.1 | [`Sparse Grid`](analysis-inventory.ko.md#L46) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A17](acceptance.ko.md#a17) |
| 4.1 | [`Point Set`](analysis-inventory.ko.md#L47) · [`Point Cloud`](analysis-inventory.ko.md#L47) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| 4.1 | [`Mesh`](analysis-inventory.ko.md#L48) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A21](acceptance.ko.md#a21) |
| 4.1 | [`Graph`](analysis-inventory.ko.md#L49) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 4.1 | [`Spatial Collection`](analysis-inventory.ko.md#L52) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A28](acceptance.ko.md#a28) |
| 4.3 | [`Coordinate Space`](analysis-inventory.ko.md#L58) · [`Bounds`](analysis-inventory.ko.md#L59) · [`Resolution`](analysis-inventory.ko.md#L59) · [`Spacing`](analysis-inventory.ko.md#L59) · [`Units`](analysis-inventory.ko.md#L60) · [`Channels`](analysis-inventory.ko.md#L60) | [P0](development.ko.md#p0) · [D2](contract.ko.md#source) | [A02](acceptance.ko.md#a02) |
| 4.3 | [`Boundary Mode`](analysis-inventory.ko.md#L61) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 4.3 | [`Validity Mask`](analysis-inventory.ko.md#L62) · [`Sampling Weight`](analysis-inventory.ko.md#L62) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| 6.2 | [`Spatial Data`](analysis-inventory.ko.md#L68) | [P0](development.ko.md#p0) · [D2](contract.ko.md#source) | [A02](acceptance.ko.md#a02) |
| 6.2 | [`Spatial Descriptor`](analysis-inventory.ko.md#L69) · [`Spatial Fingerprint`](analysis-inventory.ko.md#L70) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A07](acceptance.ko.md#a07) |
| 6.2 | [`Spatial Metrics`](analysis-inventory.ko.md#L71) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 6.2 | [`Spatial Profile`](analysis-inventory.ko.md#L72) | [P0](development.ko.md#p0) · [D1](contract.ko.md#decision) | [A01](acceptance.ko.md#a01) |
| 7.2 | [`Pointwise`](analysis-inventory.ko.md#L78) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 7.2 | [`Statistical`](analysis-inventory.ko.md#L79) · [`Conditional`](analysis-inventory.ko.md#L85) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| 7.2 | [`Structural`](analysis-inventory.ko.md#L80) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 7.2 | [`Spectral`](analysis-inventory.ko.md#L81) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| 7.2 | [`Topological`](analysis-inventory.ko.md#L82) | [P3](development.ko.md#p3) · [D3](contract.ko.md#math) | [A26](acceptance.ko.md#a26) |
| 7.2 | [`Perceptual`](analysis-inventory.ko.md#L83) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
| 7.2 | [`Multi-scale`](analysis-inventory.ko.md#L84) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 5.1 | [`mean`](analysis-inventory.ko.md#L95) · [`median`](analysis-inventory.ko.md#L96) · [`variance`](analysis-inventory.ko.md#L97) · [`standardDeviation`](analysis-inventory.ko.md#L98) · [`histogram`](analysis-inventory.ko.md#L99) · [`quantile`](analysis-inventory.ko.md#L100) · [`skewness`](analysis-inventory.ko.md#L101) · [`kurtosis`](analysis-inventory.ko.md#L102) · [`entropy`](analysis-inventory.ko.md#L103) · [`conditionalDistribution`](analysis-inventory.ko.md#L106) · [`localStatistics`](analysis-inventory.ko.md#L107) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| 5.1 | [`covariance`](analysis-inventory.ko.md#L104) · [`jointDistribution`](analysis-inventory.ko.md#L105) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 5.2 | [`fft`](analysis-inventory.ko.md#L113) · [`powerSpectrum`](analysis-inventory.ko.md#L114) · [`radialSpectrum`](analysis-inventory.ko.md#L115) · [`directionalSpectrum`](analysis-inventory.ko.md#L116) · [`frequencyBands`](analysis-inventory.ko.md#L117) · [`dominantFrequency`](analysis-inventory.ko.md#L118) · [`spectralSlope`](analysis-inventory.ko.md#L119) · [`spectralEntropy`](analysis-inventory.ko.md#L120) · [`spectralAnisotropy`](analysis-inventory.ko.md#L122) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| 5.2 | [`wavelet`](analysis-inventory.ko.md#L121) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 5.3 | [`autocorrelation`](analysis-inventory.ko.md#L128) · [`crossCorrelation`](analysis-inventory.ko.md#L129) · [`correlationLength`](analysis-inventory.ko.md#L130) · [`variogram`](analysis-inventory.ko.md#L132) · [`coOccurrence`](analysis-inventory.ko.md#L133) · [`spatialCovariance`](analysis-inventory.ko.md#L134) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 5.3 | [`pairCorrelation`](analysis-inventory.ko.md#L131) · [`moransI`](analysis-inventory.ko.md#L135) · [`ripleyK`](analysis-inventory.ko.md#L136) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| 5.4 | [`gradient`](analysis-inventory.ko.md#L142) · [`gradientMagnitude`](analysis-inventory.ko.md#L143) · [`gradientDistribution`](analysis-inventory.ko.md#L144) · [`laplacian`](analysis-inventory.ko.md#L147) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 5.4 | [`divergence`](analysis-inventory.ko.md#L145) · [`curl`](analysis-inventory.ko.md#L146) · [`jacobian`](analysis-inventory.ko.md#L150) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 5.4 | [`hessian`](analysis-inventory.ko.md#L148) · [`structureTensor`](analysis-inventory.ko.md#L151) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 5.4 | [`curvature`](analysis-inventory.ko.md#L149) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| 5.5 | [`density`](analysis-inventory.ko.md#L157) · [`localDensity`](analysis-inventory.ko.md#L158) · [`kernelDensity`](analysis-inventory.ko.md#L159) · [`nearestNeighbor`](analysis-inventory.ko.md#L160) · [`neighborDistribution`](analysis-inventory.ko.md#L161) · [`radiusNeighbors`](analysis-inventory.ko.md#L162) · [`kNearestNeighbors`](analysis-inventory.ko.md#L163) · [`clusterDistribution`](analysis-inventory.ko.md#L164) · [`coverage`](analysis-inventory.ko.md#L166) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| 5.5 | [`occupancy`](analysis-inventory.ko.md#L165) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 5.5 | [`distanceField`](analysis-inventory.ko.md#L167) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 5.6 | [`connectedComponents`](analysis-inventory.ko.md#L173) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| 5.6 | [`componentDistribution`](analysis-inventory.ko.md#L174) · [`connectivity`](analysis-inventory.ko.md#L175) · [`skeletonize`](analysis-inventory.ko.md#L176) · [`branchDistribution`](analysis-inventory.ko.md#L177) · [`junctionDensity`](analysis-inventory.ko.md#L178) · [`cycleDetection`](analysis-inventory.ko.md#L179) · [`pathLengthDistribution`](analysis-inventory.ko.md#L180) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 5.6 | [`eulerCharacteristic`](analysis-inventory.ko.md#L181) · [`bettiNumbers`](analysis-inventory.ko.md#L182) · [`persistentHomology`](analysis-inventory.ko.md#L183) | [P3](development.ko.md#p3) · [D3](contract.ko.md#math) | [A26](acceptance.ko.md#a26) |
| 5.7 | [`threshold`](analysis-inventory.ko.md#L189) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| 5.7 | [`erosion`](analysis-inventory.ko.md#L190) · [`dilation`](analysis-inventory.ko.md#L191) · [`opening`](analysis-inventory.ko.md#L192) · [`closing`](analysis-inventory.ko.md#L193) · [`boundary`](analysis-inventory.ko.md#L194) · [`distanceTransform`](analysis-inventory.ko.md#L195) · [`shapeDistribution`](analysis-inventory.ko.md#L196) · [`compactness`](analysis-inventory.ko.md#L197) · [`elongation`](analysis-inventory.ko.md#L198) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 5.7 | [`surfaceArea`](analysis-inventory.ko.md#L199) · [`volume`](analysis-inventory.ko.md#L200) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A21](acceptance.ko.md#a21) |
| 5.7 | [`fractalDimension`](analysis-inventory.ko.md#L201) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 5.8 | [`orientationDistribution`](analysis-inventory.ko.md#L207) · [`dominantOrientation`](analysis-inventory.ko.md#L208) · [`anisotropy`](analysis-inventory.ko.md#L209) · [`isotropy`](analysis-inventory.ko.md#L210) · [`directionalCoherence`](analysis-inventory.ko.md#L211) · [`orientationEntropy`](analysis-inventory.ko.md#L212) · [`alignment`](analysis-inventory.ko.md#L213) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 5.9 | [`scaleSpace`](analysis-inventory.ko.md#L219) · [`pyramid`](analysis-inventory.ko.md#L220) · [`gaussianPyramid`](analysis-inventory.ko.md#L221) · [`laplacianPyramid`](analysis-inventory.ko.md#L222) · [`multiScaleStatistics`](analysis-inventory.ko.md#L223) · [`multiScaleCorrelation`](analysis-inventory.ko.md#L224) · [`scaleDistribution`](analysis-inventory.ko.md#L225) · [`scalePersistence`](analysis-inventory.ko.md#L226) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 7.1 | [`absoluteDistance`](analysis-inventory.ko.md#L232) · [`relativeDistance`](analysis-inventory.ko.md#L233) · [`euclideanDistance`](analysis-inventory.ko.md#L234) · [`cosineDistance`](analysis-inventory.ko.md#L235) · [`wassersteinDistance`](analysis-inventory.ko.md#L236) · [`jensenShannonDistance`](analysis-inventory.ko.md#L237) · [`histogramIntersection`](analysis-inventory.ko.md#L238) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 7.1 | [`spectralDistance`](analysis-inventory.ko.md#L239) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| 7.1 | [`correlationDistance`](analysis-inventory.ko.md#L240) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 7.1 | [`topologicalDistance`](analysis-inventory.ko.md#L241) | [P3](development.ko.md#p3) · [D3](contract.ko.md#math) | [A26](acceptance.ko.md#a26) |
| 7.1 | [`structuralSimilarity`](analysis-inventory.ko.md#L242) · [`perceptualDistance`](analysis-inventory.ko.md#L243) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
| 10 | [`temporalCorrelation`](analysis-inventory.ko.md#L249) · [`temporalVariance`](analysis-inventory.ko.md#L250) · [`changeRate`](analysis-inventory.ko.md#L251) · [`motionDistribution`](analysis-inventory.ko.md#L252) · [`spatiotemporalSpectrum`](analysis-inventory.ko.md#L253) · [`stability`](analysis-inventory.ko.md#L254) · [`persistence`](analysis-inventory.ko.md#L255) · [`eventDensity`](analysis-inventory.ko.md#L256) · [`trajectoryDistribution`](analysis-inventory.ko.md#L257) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A24](acceptance.ko.md#a24) |

## 3. 도메인·실행·단계

| 원문 절 | 기능과 01의 판정·소스 | 주 단계·결정 | 인수 |
| --- | --- | --- | --- |
| 9.1 | [`Color Histogram`](analysis-inventory.ko.md#L265) · [`Color Palette`](analysis-inventory.ko.md#L266) · [`Luminance Distribution`](analysis-inventory.ko.md#L267) · [`Contrast Analysis`](analysis-inventory.ko.md#L267) · [`Edge Analysis`](analysis-inventory.ko.md#L268) · [`Image Sharpness`](analysis-inventory.ko.md#L268) · [`Composition Analysis`](analysis-inventory.ko.md#L270) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| 9.1 | [`Saliency`](analysis-inventory.ko.md#L269) · [`Perceptual Features`](analysis-inventory.ko.md#L271) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
| 9.2 | [`Grain Distribution`](analysis-inventory.ko.md#L277) · [`Crack Topology`](analysis-inventory.ko.md#L278) · [`Seamlessness`](analysis-inventory.ko.md#L279) · [`Tiling Periodicity`](analysis-inventory.ko.md#L280) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A16](acceptance.ko.md#a16) |
| 9.2 | [`Height Distribution`](analysis-inventory.ko.md#L281) · [`Normal Distribution`](analysis-inventory.ko.md#L281) · [`Roughness Distribution`](analysis-inventory.ko.md#L281) · [`PBR Channel Correlation`](analysis-inventory.ko.md#L282) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| 9.2 | [`Material Perceptual Similarity`](analysis-inventory.ko.md#L283) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
| 9.3 | [`Elevation Distribution`](analysis-inventory.ko.md#L289) · [`Slope Distribution`](analysis-inventory.ko.md#L289) · [`Aspect Distribution`](analysis-inventory.ko.md#L289) · [`Ridge Distribution`](analysis-inventory.ko.md#L290) · [`Valley Distribution`](analysis-inventory.ko.md#L290) · [`Drainage Network`](analysis-inventory.ko.md#L291) · [`Watershed`](analysis-inventory.ko.md#L292) · [`Erosion Pattern`](analysis-inventory.ko.md#L293) · [`Terrain Roughness`](analysis-inventory.ko.md#L294) · [`Terrain Ruggedness`](analysis-inventory.ko.md#L294) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| 9.4 | [`Species Distribution`](analysis-inventory.ko.md#L300) · [`Canopy Coverage`](analysis-inventory.ko.md#L301) · [`Vegetation Density`](analysis-inventory.ko.md#L302) · [`Cluster Distribution`](analysis-inventory.ko.md#L302) · [`Size Distribution`](analysis-inventory.ko.md#L302) · [`Age Distribution`](analysis-inventory.ko.md#L302) · [`Environmental Correlation`](analysis-inventory.ko.md#L303) · [`Biodiversity`](analysis-inventory.ko.md#L304) · [`Spatial Competition`](analysis-inventory.ko.md#L305) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| 9.5 | [`Surface Curvature`](analysis-inventory.ko.md#L311) · [`Normal Distribution`](analysis-inventory.ko.md#L312) · [`Shape Descriptor`](analysis-inventory.ko.md#L313) · [`Silhouette Analysis`](analysis-inventory.ko.md#L313) · [`Surface Complexity`](analysis-inventory.ko.md#L313) · [`Geometric Symmetry`](analysis-inventory.ko.md#L314) · [`Thickness Distribution`](analysis-inventory.ko.md#L315) · [`Chamfer Distance`](analysis-inventory.ko.md#L316) · [`Hausdorff Distance`](analysis-inventory.ko.md#L316) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A21](acceptance.ko.md#a21) |
| 9.5 | [`Representation Error`](analysis-inventory.ko.md#L317) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A27](acceptance.ko.md#a27) |
| 9.6 | [`Density Distribution`](analysis-inventory.ko.md#L323) · [`Volume Occupancy`](analysis-inventory.ko.md#L324) · [`Field Continuity`](analysis-inventory.ko.md#L325) · [`Boundary Complexity`](analysis-inventory.ko.md#L325) · [`Turbulence Spectrum`](analysis-inventory.ko.md#L326) · [`Vorticity Distribution`](analysis-inventory.ko.md#L327) · [`Flow Coherence`](analysis-inventory.ko.md#L327) · [`Divergence Distribution`](analysis-inventory.ko.md#L327) · [`Field Interaction`](analysis-inventory.ko.md#L328) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 9.7 | [`Luminance Distribution`](analysis-inventory.ko.md#L334) · [`Dynamic Range`](analysis-inventory.ko.md#L334) · [`Light Density`](analysis-inventory.ko.md#L335) · [`Chromaticity Distribution`](analysis-inventory.ko.md#L336) · [`Shadow Distribution`](analysis-inventory.ko.md#L337) · [`Radiance Directionality`](analysis-inventory.ko.md#L338) · [`Spatial Light Variation`](analysis-inventory.ko.md#L339) · [`Illumination Consistency`](analysis-inventory.ko.md#L340) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A23](acceptance.ko.md#a23) |
| 9.7 | [`Temporal Stability`](analysis-inventory.ko.md#L341) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A24](acceptance.ko.md#a24) |
| 9.8 | [`Entity Density`](analysis-inventory.ko.md#L347) · [`Encounter Distribution`](analysis-inventory.ko.md#L347) · [`Navigation Coverage`](analysis-inventory.ko.md#L348) · [`Resource Distribution`](analysis-inventory.ko.md#L349) · [`Influence Field`](analysis-inventory.ko.md#L350) · [`Accessibility`](analysis-inventory.ko.md#L351) · [`Visibility Distribution`](analysis-inventory.ko.md#L352) · [`Activity Heatmap`](analysis-inventory.ko.md#L353) · [`Level Balance`](analysis-inventory.ko.md#L354) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A28](acceptance.ko.md#a28) |
| 12.1 | [`Reference-based`](analysis-inventory.ko.md#L381) · [`Constraint-based`](analysis-inventory.ko.md#L382) · [`Distribution-based`](analysis-inventory.ko.md#L383) · [`Relative`](analysis-inventory.ko.md#L384) · [`Multi-reference`](analysis-inventory.ko.md#L385) · [`Cost-constrained`](analysis-inventory.ko.md#L386) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 14.6 | [`CPU`](analysis-inventory.ko.md#L392) | [P0](development.ko.md#p0) · [D4](contract.ko.md#run) | [A09](acceptance.ko.md#a09) |
| 14.6 | [`SIMD / WASM`](analysis-inventory.ko.md#L393) · [`Worker`](analysis-inventory.ko.md#L394) · [`Remote Execution`](analysis-inventory.ko.md#L397) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A19](acceptance.ko.md#a19) |
| 14.6 | [`GPU Compute`](analysis-inventory.ko.md#L395) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A20](acceptance.ko.md#a20) |
| 14.6 | [`Streaming`](analysis-inventory.ko.md#L396) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A17](acceptance.ko.md#a17) |
| 15.1 | [`Feature Query`](analysis-inventory.ko.md#L403) · [`Metric Query`](analysis-inventory.ko.md#L404) · [`Difference Query`](analysis-inventory.ko.md#L405) · [`Region Query`](analysis-inventory.ko.md#L406) · [`Scale Query`](analysis-inventory.ko.md#L406) · [`Channel Query`](analysis-inventory.ko.md#L406) · [`History Query`](analysis-inventory.ko.md#L407) · [`Comparison Query`](analysis-inventory.ko.md#L408) · [`Cost Query`](analysis-inventory.ko.md#L409) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 15.2 | [`단일 평가 수치`](analysis-inventory.ko.md#L415) · [`반복 평가 추이`](analysis-inventory.ko.md#L415) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 15.2 | [`Histogram`](analysis-inventory.ko.md#L416) · [`Spectrum`](analysis-inventory.ko.md#L416) · [`Spatial Map`](analysis-inventory.ko.md#L417) · [`Topology Graph`](analysis-inventory.ko.md#L418) · [`Descriptor`](analysis-inventory.ko.md#L419) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A07](acceptance.ko.md#a07) |
| 15.2 | [`분석 프로파일`](analysis-inventory.ko.md#L420) | [P0](development.ko.md#p0) · [D1](contract.ko.md#decision) | [A01](acceptance.ko.md#a01) |
| 17 | [`Virtualized Field`](analysis-inventory.ko.md#L426) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 17 | [`Virtualized Representation`](analysis-inventory.ko.md#L427) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A27](acceptance.ko.md#a27) |
| 17 | [`Virtualized Radiance`](analysis-inventory.ko.md#L428) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A23](acceptance.ko.md#a23) |
| 17 | [`Procedural Modeling`](analysis-inventory.ko.md#L429) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A21](acceptance.ko.md#a21) |
| 17 | [`Procedural Material`](analysis-inventory.ko.md#L430) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| 17 | [`Procedural Landscape`](analysis-inventory.ko.md#L431) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| 17 | [`Multi-world`](analysis-inventory.ko.md#L432) · [`Multi-rate`](analysis-inventory.ko.md#L433) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A24](acceptance.ko.md#a24) |
| 17 | [`Progressive IR`](analysis-inventory.ko.md#L434) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A18](acceptance.ko.md#a18) |
| 17 | [`Metrics`](analysis-inventory.ko.md#L435) · [`Query`](analysis-inventory.ko.md#L436) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 17 | [`Composable Learning`](analysis-inventory.ko.md#L437) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A11](acceptance.ko.md#a11) |
| 19 | [`기존 수학 함수 검토`](analysis-inventory.ko.md#L443) · [`Statistical Analysis`](analysis-inventory.ko.md#L452) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| 19 | [`기존 필드 연산 검토`](analysis-inventory.ko.md#L444) · [`Spatial Data Abstraction`](analysis-inventory.ko.md#L450) · [`Sampling & Region Selection`](analysis-inventory.ko.md#L451) | [P0](development.ko.md#p0) · [D2](contract.ko.md#source) | [A02](acceptance.ko.md#a02) |
| 19 | [`기존 이미지 처리 검토`](analysis-inventory.ko.md#L445) · [`Frequency Analysis`](analysis-inventory.ko.md#L453) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| 19 | [`기존 Metrics 검토`](analysis-inventory.ko.md#L446) · [`기존 Query 검토`](analysis-inventory.ko.md#L447) · [`Comparison Functions`](analysis-inventory.ko.md#L457) · [`Metrics & Query Integration`](analysis-inventory.ko.md#L459) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 19 | [`기존 IR 실행 구조 검토`](analysis-inventory.ko.md#L448) | [P0](development.ko.md#p0) · [D4](contract.ko.md#run) | [A09](acceptance.ko.md#a09) |
| 19 | [`기존 GPU Compute 검토`](analysis-inventory.ko.md#L449) · [`GPU Analysis Backend`](analysis-inventory.ko.md#L470) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A20](acceptance.ko.md#a20) |
| 19 | [`Spatial Correlation`](analysis-inventory.ko.md#L454) · [`Gradient Analysis`](analysis-inventory.ko.md#L455) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| 19 | [`Descriptor & Fingerprint`](analysis-inventory.ko.md#L456) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A07](acceptance.ko.md#a07) |
| 19 | [`Declarative Analysis Profile`](analysis-inventory.ko.md#L458) | [P0](development.ko.md#p0) · [D1](contract.ko.md#decision) | [A01](acceptance.ko.md#a01) |
| 19 | [`Image / Texture Analysis Profile`](analysis-inventory.ko.md#L460) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| 19 | [`Morphological Analysis`](analysis-inventory.ko.md#L461) · [`Topology & Connectivity`](analysis-inventory.ko.md#L462) · [`Orientation Analysis`](analysis-inventory.ko.md#L463) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| 19 | [`Density & Neighborhood`](analysis-inventory.ko.md#L464) · [`Vegetation Analysis`](analysis-inventory.ko.md#L469) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| 19 | [`Multi-scale Analysis`](analysis-inventory.ko.md#L465) · [`Progressive Evaluation`](analysis-inventory.ko.md#L466) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 19 | [`PBR Channel Analysis`](analysis-inventory.ko.md#L467) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A16](acceptance.ko.md#a16) |
| 19 | [`Terrain Analysis`](analysis-inventory.ko.md#L468) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| 19 | [`Sparse Data Analysis`](analysis-inventory.ko.md#L471) · [`Chunk & Streaming Analysis`](analysis-inventory.ko.md#L472) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A17](acceptance.ko.md#a17) |
| 19 | [`Incremental Analysis`](analysis-inventory.ko.md#L473) · [`Shared Intermediate Cache`](analysis-inventory.ko.md#L474) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A18](acceptance.ko.md#a18) |
| 19 | [`Batch Evaluation`](analysis-inventory.ko.md#L475) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A19](acceptance.ko.md#a19) |
| 19 | [`Geometry Analysis`](analysis-inventory.ko.md#L476) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A21](acceptance.ko.md#a21) |
| 19 | [`Volume & Field Analysis`](analysis-inventory.ko.md#L477) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A22](acceptance.ko.md#a22) |
| 19 | [`Radiance Analysis`](analysis-inventory.ko.md#L478) | [P2](development.ko.md#p2) · [D6](contract.ko.md#domains) | [A23](acceptance.ko.md#a23) |
| 19 | [`Spatiotemporal Analysis`](analysis-inventory.ko.md#L479) · [`Multi-world Comparison`](analysis-inventory.ko.md#L483) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A24](acceptance.ko.md#a24) |
| 19 | [`Perceptual Analysis`](analysis-inventory.ko.md#L480) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
| 19 | [`Advanced Topological Analysis`](analysis-inventory.ko.md#L481) | [P3](development.ko.md#p3) · [D3](contract.ko.md#math) | [A26](acceptance.ko.md#a26) |
| 19 | [`Cross-representation Evaluation`](analysis-inventory.ko.md#L482) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A27](acceptance.ko.md#a27) |
| 19 | [`Gameplay Spatial Analysis`](analysis-inventory.ko.md#L484) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A28](acceptance.ko.md#a28) |
| 19 | [`Editor Analysis Workspace`](analysis-inventory.ko.md#L485) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A29](acceptance.ko.md#a29) |

## 4. 표 밖의 요구와 재질 프로파일

TA1~6은 [재질 함수 표](../composable-learning/texture-analysis/proposal.ko.md#L40)의 색상·통계, 주파수, 공간, 구조, PBR, 지각 순이다.

| 원문 절 | 기능과 01의 판정·소스 | 주 단계·결정 | 인수 |
| --- | --- | --- | --- |
| 보충 | [`프로파일 재합성·조건·지역`](analysis-inventory.ko.md#L362) · [`신규 패키지 일괄 분리`](analysis-inventory.ko.md#L373) | [P0](development.ko.md#p0) · [D1](contract.ko.md#decision) | [A01](acceptance.ko.md#a01) |
| 보충 | [`다중 스케일·다중 필드`](analysis-inventory.ko.md#L363) · [`Progressive Analysis`](analysis-inventory.ko.md#L369) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| 보충 | [`AI 관측, 평가식, 다목적 비용`](analysis-inventory.ko.md#L364) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A08](acceptance.ko.md#a08) |
| 보충 | [`별도 자동 학습·그래프 생성기`](analysis-inventory.ko.md#L365) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A11](acceptance.ko.md#a11) |
| 보충 | [`Lazy Evaluation`](analysis-inventory.ko.md#L366) · [`Shared Intermediate Results`](analysis-inventory.ko.md#L367) | [P0](development.ko.md#p0) · [D4](contract.ko.md#run) | [A09](acceptance.ko.md#a09) |
| 보충 | [`Content-addressed Cache`](analysis-inventory.ko.md#L368) | [P0](development.ko.md#p0) · [D5](contract.ko.md#record) | [A07](acceptance.ko.md#a07) |
| 보충 | [`Incremental Analysis`](analysis-inventory.ko.md#L370) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A18](acceptance.ko.md#a18) |
| 보충 | [`Virtualized Analysis`](analysis-inventory.ko.md#L371) | [P2](development.ko.md#p2) · [D4](contract.ko.md#run) | [A17](acceptance.ko.md#a17) |
| 보충 | [`히스토그램·스펙트럼·오차 지도·벡터·등고선·그래프·비교 뷰`](analysis-inventory.ko.md#L372) | [P3](development.ko.md#p3) · [D6](contract.ko.md#domains) | [A29](acceptance.ko.md#a29) |
| TA1 | [`histogram`](analysis-inventory.ko.md#L99) · [`mean`](analysis-inventory.ko.md#L95) · [`variance`](analysis-inventory.ko.md#L97) · [`quantile`](analysis-inventory.ko.md#L100) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| TA1 | [`palette`](analysis-inventory.ko.md#L495) · [`contrast`](analysis-inventory.ko.md#L496) · [`saturation`](analysis-inventory.ko.md#L497) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| TA1 | [`colorCorrelation`](analysis-inventory.ko.md#L498) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| TA2 | [`fft`](analysis-inventory.ko.md#L113) · [`powerSpectrum`](analysis-inventory.ko.md#L114) · [`radialSpectrum`](analysis-inventory.ko.md#L115) · [`frequencyBands`](analysis-inventory.ko.md#L117) · [`dominantFrequency`](analysis-inventory.ko.md#L118) · [`spectralSlope`](analysis-inventory.ko.md#L119) · [`spectralAnisotropy`](analysis-inventory.ko.md#L122) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| TA2 | [`wavelet`](analysis-inventory.ko.md#L121) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| TA3 | [`autocorrelation`](analysis-inventory.ko.md#L128) · [`crossCorrelation`](analysis-inventory.ko.md#L129) · [`coOccurrence`](analysis-inventory.ko.md#L133) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A05](acceptance.ko.md#a05) |
| TA3 | [`localVariance`](analysis-inventory.ko.md#L499) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A03](acceptance.ko.md#a03) |
| TA3 | [`spatialDensity`](analysis-inventory.ko.md#L499) · [`pairCorrelation`](analysis-inventory.ko.md#L131) · [`nearestNeighbor`](analysis-inventory.ko.md#L160) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A15](acceptance.ko.md#a15) |
| TA3 | [`stationarity`](analysis-inventory.ko.md#L500) | [P1](development.ko.md#p1) · [D4](contract.ko.md#run) | [A13](acceptance.ko.md#a13) |
| TA4 | [`edgeDensity`](analysis-inventory.ko.md#L501) | [P0](development.ko.md#p0) · [D3](contract.ko.md#math) | [A04](acceptance.ko.md#a04) |
| TA4 | [`edgeOrientation`](analysis-inventory.ko.md#L501) · [`structureTensor`](analysis-inventory.ko.md#L151) · [`componentDistribution`](analysis-inventory.ko.md#L174) · [`skeletonize`](analysis-inventory.ko.md#L176) · [`branchDistribution`](analysis-inventory.ko.md#L177) · [`shapeDistribution`](analysis-inventory.ko.md#L196) | [P1](development.ko.md#p1) · [D3](contract.ko.md#math) | [A12](acceptance.ko.md#a12) |
| TA4 | [`connectedComponents`](analysis-inventory.ko.md#L173) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| TA4 | [`curvature`](analysis-inventory.ko.md#L149) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| TA4 | [`periodicity`](analysis-inventory.ko.md#L502) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A16](acceptance.ko.md#a16) |
| TA5 | [`heightDistribution`](analysis-inventory.ko.md#L503) · [`normalDistribution`](analysis-inventory.ko.md#L504) · [`roughnessDistribution`](analysis-inventory.ko.md#L503) · [`channelCorrelation`](analysis-inventory.ko.md#L498) | [P0](development.ko.md#p0) · [D7](contract.ko.md#learning) | [A06](acceptance.ko.md#a06) |
| TA5 | [`slopeDistribution`](analysis-inventory.ko.md#L504) · [`metallicDistribution`](analysis-inventory.ko.md#L503) · [`surfaceVariation`](analysis-inventory.ko.md#L506) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A16](acceptance.ko.md#a16) |
| TA5 | [`surfaceCurvature`](analysis-inventory.ko.md#L505) | [P1](development.ko.md#p1) · [D6](contract.ko.md#domains) | [A14](acceptance.ko.md#a14) |
| TA6 | [`gramMatrix`](analysis-inventory.ko.md#L507) · [`featureDistance`](analysis-inventory.ko.md#L508) · [`patchDistribution`](analysis-inventory.ko.md#L509) · [`multiScaleSimilarity`](analysis-inventory.ko.md#L508) · [`perceptualDistance`](analysis-inventory.ko.md#L243) | [P3](development.ko.md#p3) · [D7](contract.ko.md#learning) | [A25](acceptance.ko.md#a25) |
