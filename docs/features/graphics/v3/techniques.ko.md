# Graphics v3 02 · 83개 기술의 구현 경로와 인수 기준

[통합 설계](architecture.ko.md) · [원문](sources/technologies.ko.md) · [기존 우선순위와 연결](technology-map.ko.md) · [정식 제작 API](interfaces.ko.md#author) · [인수 시험](acceptance.ko.md#tests)

각 행의 함수 표기는 구현자가 따라갈 **논리적인 입력과 출력**이다. 기존 API와 03에서 추가할 공개 함수는 [인터페이스 문서](interfaces.ko.md)에서 구분한다. 핵심 열의 숫자는 [일곱 기술](architecture.ko.md#seven)에 대응한다. 원문의 P0·P1은 그대로 보존했다. `—`는 원문에 우선순위가 없는 행이다.

| 경로 | 개수 | 03의 산출물과 판정 |
| --- | ---: | --- |
| 공통 | 51 | 기존 연산을 재사용하거나 확장해 제품 경로에 연결한다. 실제 소비자·제출 근거와 행별 시험이 필요하다. |
| 선택 | 21 | 자료·장치·정책에 따라 갈리는 구현이다. 적격 입력에서 선택한 증거와 비적격 입력의 동등 경로 또는 명시적 거부를 남긴다. 자동 선택만 기다리지 않는다. |
| 대조 | 10 | 같은 문제를 푸는 대안이다. 작은 독립 비교 입력과 기대값, 지원 조건, 채택 여부와 비용을 남긴다. 자동 제품 경로에 넣지 않는다. 대안의 참조 시험과 실제 엔진 지원 상태를 따로 보고한다. |
| 제약 | 1 | TSR의 비원본 배율을 거부하는 시험과 1:1 경로의 성공을 모두 남긴다. |

대조 기술은 오프라인 기준이나 제한된 비교 실행으로 검토한다. 예컨대 희소 블록과 SVO, 방향 영상과 서펠, 집합 그림자와 가상 그림자 지도를 같은 입력에서 대조한다. **일곱 핵심 기술은 모두 제품 구현 대상**이다. 대조·거부 시험으로 핵심 기능의 구현을 대신할 수 없다. 각 결과는 기술 번호, 원본 입력·계획 지문, 소비 패스 또는 거부 경로, 기대값과 관측값, 증거 경로를 가진다.

<a id="area-1"></a>
## 1. 확률적 렌더링 및 샘플링 · 8개

[01의 현재 코드와 제약](analysis-appearance.ko.md#area-1) · [02의 공통 계약](appearance.ko.md#samples)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 1.01 | Blue Noise Sampling | P0 | 5 | 공통 | `rank(blue,pixel,dimension) → u`. 고정 128² 순위장을 차원별로 치환한다. | 순위 누락·중복 0, 같은 표본 수에서 백색 대비 저주파 오차를 낮춘다. |
| 1.02 | Spatiotemporal Blue Noise (STBN) | P1 | 5 | 선택 | `rank(stbn,pixel,phase) → u`. 뷰 채택 순번 mod 64로 슬라이스를 고른다. | 63→0 접합과 이동 후 잔차를 검사한다. 거절된 프레임은 순번 불변이다. |
| 1.03 | Stochastic Rendering | — | 5 | 공통 | `pick(distribution,u) → event,pdf,measure`. 투과·광원·층별 분포를 구분한다. | 동일 시드 선택열 일치, 기여가 있는 사건의 확률 0은 거부한다. |
| 1.04 | Stochastic Shading | P1 | 5·7 | 선택 | `estimate(event,L,pdf) → RGB,m₂`. 전수 조명 중 선택한 항만 역확률로 가중한다. | 두 광원과 움직이는 그림자의 평균·상위 꼬리를 전수 결과와 대조한다. |
| 1.05 | Hashed Alpha Testing | P0 | 6 | 공통 | `coverage(area,stableHash) → hit`. 물질점과 투영 폭의 인접 스케일에서 안정 문턱을 구한다. | 정지·원점 변경 시 같은 위치를 유지하고 30% 잎의 면적을 보존한다. |
| 1.06 | Stochastic Alpha Testing | — | 6 | 선택 | `coverage(area,rank) → hit`. 같은 표본의 깊이와 색에 같은 시간 문턱을 전달한다. | 고정 해시와 평균 면적은 일치하고 앞쪽 기각 때 배경이 남는다. |
| 1.07 | Stochastic Texture Sampling | — | 5·7 | 선택 | `sampleTap(uv,derivatives,u) → value,pdf`. 필터 탭의 기여를 가중 복원한다. | 상수 텍스처 평균과 경사 줄무늬 적분을 전수 필터와 대조한다. |
| 1.08 | Importance Sampling | — | 5·7 | 공통 | `distribution(weights,measure) → cdf,total`. 0 합은 전수 경로로 보낸다. | 가중치 1·3의 4개 등간격 중점이 각각 1·3회 선택되고 적분이 맞는다. |

<a id="area-2"></a>
## 2. 미세 표면 및 재질 표현 · 9개

[01의 현재 코드와 제약](analysis-appearance.ko.md#area-2) · [02의 공통 계약](appearance.ko.md#surface)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 2.01 | Specular Glint Rendering | P1 | 7 | 선택 | `appearance.glints → particleBRDF`. 표면 고정 입자의 방향 응답과 평균 성분을 에너지 안에서 교환한다. | 태양을 가리면 강도가 줄고 끄면 평균이 보존된다. |
| 2.02 | Microfacet BRDF | — | 7 | 공통 | `shade(NDF,F,G,wi,wo) → BRDF`. 근경과 대표가 하나의 단위와 반사식을 쓴다. | 흰 조명, 금속·비금속, 접선 입사에서 음수·비유한 값과 에너지 증가를 검사한다. |
| 2.03 | Procedural Microgeometry | P1 | 4·7 | 선택 | `micro:'displaced' → Δposition,normal,bounds`. 변위와 이력을 함께 산출한다. | 실루엣·접점·그림자가 같은 변위를 따르고 숨은 대역을 다시 더하지 않는다. |
| 2.04 | Procedural Microdetail | — | 7 | 공통 | `microBands(world,footprint) → resolved,residual`. 절대 좌표 주파수 대역을 나눈다. | 줌 전후에 살아 있는 대역의 위치와 전환 에너지가 이어진다. |
| 2.05 | Detail Normal Mapping | — | 7 | 공통 | `detailNormal(basis,uv) → tangentSlope`. 공통 기저로 변환한 뒤 기본 표면에 결합한다. | 뒤집힌 UV의 접선 부호와 비균일 스케일에서 반사 방향을 대조한다. |
| 2.06 | Detail Texture Mapping | — | 7 | 공통 | `detailTexture(uv,footprint) → linearDetail`. 색은 선형화 후 평균하고 재질 채널은 각각 해석한다. | 무늬를 축소해도 평균색·금속성·마스크가 서로 섞이지 않는다. |
| 2.07 | Normal Distribution Function (NDF) | — | 7 | 공통 | `ndf(basis,μ,Σ) → D(h)`. 투영 면적 기준으로 정규화한다. | 반구의 `D(h)·cosθ` 적분이 1에 수렴하고 축 교환 시 반사 방향도 회전한다. |
| 2.08 | Appearance Prefiltering | P0 | 6·7 | 공통 | `statistics(surface,footprint) → mass,lobes,error`. 공간 불변 부분만 사전 적분한다. | 자식 순서에 따른 반올림을 제한하고 태양 변화 시 기하를 다시 굽지 않는다. |
| 2.09 | Material LOD | — | 7 | 공통 | `chooseAppearance(footprint,error) → level,mix`. 형상 단계와 독립적으로 정한다. | 같은 메시에서도 4K의 좁은 투영 범위에 필요한 방향성을 유지한다. |

<a id="area-3"></a>
## 3. 서브픽셀 디테일 보존 · 10개

[01의 현재 코드와 제약](analysis-appearance.ko.md#area-3) · [02의 공통 계약](appearance.ko.md#coverage)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 3.01 | Subpixel Detail Preservation | — | 1·6·7 | 공통 | `support(node,rect) → visibleArea,protectedEdges`. 작은 물체의 원본 기여를 대표 생성 전에 합친다. | 절두체 안 0.94px 물체가 개별 선택에서 탈락해도 집합 면적이 남는다. |
| 3.02 | Alpha Coverage Preservation | P0 | 6 | 공통 | `areaMip(W,C,S) → q,S/C`. 실제 적중의 조건부 색과 확률을 분리한다. | 20%·30% 표본과 균일 알파 평면을 구별하고 면적 중복 곱셈이 없다. |
| 3.03 | Alpha Coverage Mipmap | — | 6 | 선택 | `thresholdMip(mask,cutoff) → gain,error`. 문턱 고정 경로만 보정한다. | 단일 텍셀로 면적을 맞출 수 없으면 오차를 반환한다. `area`와 혼용을 거부한다. |
| 3.04 | Alpha-to-Coverage | — | 6 | 대조 | `sampleMask(q,sampleCount) → bits`. 다중 표본 색·깊이·모션이 함께 가능한 경우에만 비교한다. | 4표본·절반 점유에서 두 표본이 남는다. 단일 표본으로 강제하면 거부한다. |
| 3.05 | Normal Distribution Filtering | P1 | 7 | 공통 | `combine(W,Σws,Σwssᵀ) → μ,Σ`. 원시 두 번째 모멘트를 합친다. | 평균이 같은 가로·세로 기울기의 주축이 다르다. |
| 3.06 | Specular Anti-Aliasing | — | 7 | 공통 | `specularAA(intrinsic,unresolved) → width`. 미해상 대역만 반영한다. | 같은 분산의 중복 보정을 거부하고 정지 하이라이트 폭을 유지한다. |
| 3.07 | Toksvig Filtering | — | 7 | 선택 | `normals:'length' → surface_toksvig`. 평균 법선 길이로만 등방 폭을 조정한다. | 단위 법선은 변화 없고 방향이 필요한 자료는 이 경로를 선택하지 않는다. |
| 3.08 | LEAN Mapping | — | 7 | 선택 | `slopeMoments → anisotropicLobe`. 1·2차 기울기 모멘트와 교차항을 사용한다. | 접선 기저 회전에서 주축과 상관항이 함께 변한다. |
| 3.09 | LEADR Mapping | — | 4·7 | 대조 | `displacedMoments(height,view) → visibleSlope,masking`. 변위에 따른 가림과 기울기를 조건부로 적분한다. | 비스듬한 시야에서 뒤쪽 경사 가림을 원본 변위 기준과 비교한다. |
| 3.10 | Anisotropic Filtering | — | 4·7 | 공통 | `filter(ellipse,taps) → weightedSamples`. 장축을 따라 읽고 탭 상한을 넘으면 영역을 분할한다. | 기울어진 도로와 강변에서 등방 필터 대비 방향별 대비를 보존한다. |

<a id="area-4"></a>
## 4. 적응형 지오메트리 표현 · 14개

[01의 현재 코드와 제약](analysis-geometry.ko.md#area-4) · [02의 공통 계약](representation.ko.md#cut)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 4.01 | Continuous LOD (CLOD) | P0 | 1·4 | 공통 | `morph(p,parent,t) → position,previous`. 대응점이 있는 경계에서만 연속 이동한다. | 왕복·모서리에서 동일한 좌표와 모션을 얻는다. |
| 4.02 | Hierarchical LOD (HLOD) | — | 1 | 공통 | `choose(roots,eye,resident) → cover,needs`. 여러 자산의 배치를 펼치기 전에 고른다. | 멀리 가린 자손만 10배 늘려도 그 자손을 조회·전송하지 않는다. |
| 4.03 | Cluster-based LOD | — | 1·2 | 공통 | `assetCut(asset,transform,error) → pageRanges`. 자산 순회 트리와 지역 이력을 분리한다. | 동일 자산 배치를 늘려도 정적 트리 복제 수는 1이다. |
| 4.04 | Screen Space Error (SSE) | P0 | 1·2·3·4 | 공통 | `project(bounds,eye) → errorPx`. 원본 크기, 최소 전방 깊이와 축별 확대를 사용한다. | 같은 화각의 4K는 FHD의 2배 투영 오차다. 근평면 교차는 세분화한다. |
| 4.05 | Progressive Mesh | — | 1 | 대조 | `applySplits(base,orderedSplits) → indexedMesh`. 연속된 복원 순서와 경계 ID를 가진 대안이다. | 중간 분할을 건너뛰면 거부하고 전체 복원은 원본 연결과 일치한다. |
| 4.06 | Virtualized Geometry | — | 1·2 | 공통 | `resolve(cut,cache,budget) → pages,feedback`. 상위 선택 후 메시 내부 페이지를 고른다. | 형제 하나 지연 시 누락 없이 부모 유지와 오차 초과를 구별한다. |
| 4.07 | Meshlet Rendering | — | 1·2 | 선택 | `clusterPage(indices,bounds) → localTriangles`. 작은 묶음 단위로 지역 인덱스와 경계를 준비한다. | 면 방향·인덱스 복원과 초과 묶음의 일반 래스터 복귀를 확인한다. |
| 4.08 | Octahedral Impostor | — | 3 | 공통 | `directionTiles(view) → tiles,weights`. 8×8 팔면체 방향을 사용한다. | 이음매와 극점에서 유효 가중치 합이 1이고 반대편 타일이 새지 않는다. |
| 4.09 | Depth Impostor | — | 3 | 공통 | `intersect(tile,ray) → depth,localPoint,layer`. 층별 유효 교차 후 표면을 읽는다. | 기존 메시 앞뒤를 통과할 때 깊이 우선순위가 뒤집히지 않는다. |
| 4.10 | Sparse Voxel Octree (SVO) | — | 2 | 대조 | `octree(childMask,offset) → occupiedLeaves`. 블록 주소를 8분 트리로도 전개해 비교한다. | 동일 광선에서 빈 공간·첫 적중이 희소 블록과 같고 트리 비용을 분리한다. |
| 4.11 | Point-based Rendering | — | 2·3 | 대조 | `projectPoints(points,radius) → footprints`. 원본 범위와 유한한 면적을 가진 점의 대안이다. | 샘플 사이 구멍을 숨기지 않고, 면적·깊이 보장이 없으면 직접 기여에서 제외한다. |
| 4.12 | Surfel Rendering | — | 2·3·7 | 대조 | `splatDisc(center,normal,radii) → hit,coverage`. 방향성 타원을 투영한다. | 시점 회전 시 면적을 대조하고 뒷면을 완전 차폐로 세지 않는다. |
| 4.13 | Gaussian Splatting | — | 2·3 | 대조 | `integrateGaussians(mean,cov,opacity) → T,RGB`. 깊이순 투과 합성으로 분리한다. | 가우시안 꼬리가 하늘을 막지 않고 가중 기여를 불투명 ID로 세지 않는다. |
| 4.14 | Aggregate Geometry | — | 1·2·6 | 공통 | `bakeProxy(range,surfaces) → mesh,envelope`. 원본 범위와 보호 윤곽을 함께 굽는다. | 집합 교체 시 외곽·빈터·재질별 면적이 기준 안에 든다. |

<a id="area-5"></a>
## 5. 대규모 월드 및 터레인 · 12개

[01의 현재 코드와 제약](analysis-landscape.ko.md#area-5) · [02의 공통 계약](representation.ko.md#clip)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 5.01 | Geometry Clipmap | — | 4 | 공통 | `rings(eye,grid) → patches,strips`. 절대 격자에서 다단 창과 경계 띠를 만든다. | 정지 갱신 0, 257² 창의 두 칸 대각 이동은 여백 전 1,024개다. |
| 5.02 | Texture Clipmap | — | 4·7 | 공통 | `mapRing(level,address) → uv,generation`. 높이와 표면 필드를 같은 좌표로 읽는다. | 음수 되감기와 분할 경계에서 이웃 표본 및 미분이 일치한다. |
| 5.03 | Virtual Texturing | — | 3·4·7 | 공통 | `pageTable(uv,mip) → slot,validParent`. 가상 자료 주소와 물리 저장 위치를 분리한다. | 세대가 다른 슬롯의 이전 재질을 읽지 않는다. |
| 5.04 | Sparse Virtual Texturing | — | 3·4·7 | 선택 | `sparseTable(tiles,halo) → residentMap`. 유효 타일만 일반 아틀라스에 배치한다. | 빈 타일과 요청 중인 타일을 구분하고 테두리 필터가 다른 타일을 읽지 않는다. |
| 5.05 | Geometry Streaming | — | 1·2 | 공통 | `read(page,abort) → bytes → decoded`. 메시와 대표의 디코더를 구분한다. | 손상·취소·늦은 완료 시 내용이 바뀌지 않고 예약을 한 번만 해제한다. |
| 5.06 | Spatial Hierarchical Streaming | — | 1·4 | 공통 | `rankRequests(demands) → orderedPages`. 부모·현재 시야·예측 순으로 준비한다. | 동일 페이지 요청은 한 번이고 두 뷰의 마지막 참조까지 유지한다. |
| 5.07 | Camera-relative Rendering | — | 1·4 | 공통 | `relative(cell,local,eye) → viewPosition`. 정수 셀 차이 후 지역 f32를 구한다. | 같은 물체를 32km 평행 이동해도 상대 투영 오차가 한도 안이다. |
| 5.08 | Floating Origin | — | 1·4 | 공통 | `rebase(old,new,point) → relativeNow,relativeBefore`. 원본 좌표와 시드를 유지한다. | 원점 변경만으로 가짜 모션·배치 변경이 없다. |
| 5.09 | Stochastic Texture Tiling | — | 4·5·7 | 선택 | `tileSample(worldUV,seed) → orientedTaps`. 같은 치환을 색·법선·거칠기에 연결한다. | 경계 반복과 평균색을 재고 뒤집힌 법선 축을 올바르게 복원한다. |
| 5.10 | Texture Bombing | — | 4·7 | 대조 | `stampNeighbors(cell,seed) → decals,priority`. 절대 이웃의 무늬를 안정된 순서로 합친다. | 타일을 독립 생성해도 경계와 겹침 순서가 일치한다. |
| 5.11 | Distance-based Material Blending | — | 4·7 | 공통 | `blendMaterial(footprint,bands) → weights`. 거리에서 유도한 투영 폭으로 대역을 잇는다. | 가중치 합 1, 망원에서 재질이 고정 거리로 갑자기 바뀌지 않는다. |
| 5.12 | Procedural Vegetation Distribution | — | 1·4·5 | 공통 | `compileScatter.place(area,fields) → ownedSites`. 반열린 구역과 시드·편집층을 공유한다. | 128m 단일 요청 초과를 감지하고 64m·32m 분할의 ID 집합이 같다. |

<a id="area-6"></a>
## 6. GPU 기반 최적화 · 10개

[01의 현재 코드와 제약](analysis-geometry.ko.md#area-6) · [02의 공통 계약](execution.ko.md#devices)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 6.01 | GPU-driven Rendering | — | 1·2 | 선택 | `far.select → visible,feedback`. 상주 계층을 장치에서 순회하고 호스트는 다음 읽기를 맡는다. | GPU와 CPU 결과의 누락·중복을 비교하고 동기식 전체 읽기를 금지한다. |
| 6.02 | GPU Instancing | — | 1·3 | 공통 | `batch(asset,material,refs) → instanceRanges`. 지역 변환·이전 변환과 안정된 원본 대응을 유지한다. | 같은 자산을 반복해도 원본 ID와 변환을 구분하며 슬롯 재사용 오류가 없다. |
| 6.03 | GPU Frustum Culling | — | 1·2 | 선택 | `testPlanes(bounds,eye) → mask`. 최대 변위와 지터 여백을 포함한다. | 평면에 걸친 얇은 삼각형과 캐스터를 잘못 제거하지 않는다. |
| 6.04 | Hierarchical Occlusion Culling | — | 1·2 | 공통 | `occluded(node,consumer) → proof`. 소비자별 완전 가림만 자손에 전파한다. | 주 화면 뒤의 물체가 물이나 그늘에 기여하면 그 요청은 남는다. |
| 6.05 | Hierarchical Z-Buffer (Hi-Z) | — | 1·2·6 | 선택 | `reduceDepth(minDepth,full) → min,allFull`. 현재 차폐 단계에서 보수적으로 축소한다. | 한 칸만 비어도 전체 차폐를 증명하지 못한다. 급회전 노출 첫 프레임을 대조한다. |
| 6.06 | GPU LOD Selection | — | 1·2·3 | 선택 | `selectGPU(error,previous,resident) → form,range`. CPU와 같은 단위와 동률 규칙을 쓴다. | 경계 ±1 ULP는 보수적으로 상세 쪽을 선택하고 규칙 밖 차이를 보고한다. |
| 6.07 | Indirect Drawing | — | 1·2 | 선택 | `emitArgs(counts,offsets) → indirect`. 0건, 초과, 하드웨어 복귀 인수를 따로 둔다. | 0건은 아무것도 그리지 않고 초과 시 양쪽 목록이 동시에 실행되지 않는다. |
| 6.08 | Compute-based Rasterization | — | 2 | 선택 | `raster(tile,triangleOrBrick) → hit`. 적격 불투명 삼각형과 블록의 적중 함수를 분리한다. | 마스크와 65,536번째 슬롯은 전용 삼각형 목록에서 제외하고 직접 경로로 보낸다. |
| 6.09 | Visibility Buffer | — | 2·6 | 공통 | `owner(tile,pixel) → depth,ref,generation`. 경로 내부 승자와 최종 소유자를 구분한다. | 뒤쪽 타일 승자가 앞쪽 일반 메시의 조명·ID를 가로채지 않는다. |
| 6.10 | GPU-driven Work Compaction | — | 1·2 | 선택 | `compact(mask) → offsets,total,overflow`. 개수와 접두합을 먼저 검증한다. | 0·1·상한·상한+1에서 안정된 순서와 전체 복귀를 대조한다. |

<a id="area-7"></a>
## 7. 시간축 안정화 및 복원 · 10개

[01의 현재 코드와 제약](analysis-temporal.ko.md#area-7) · [02의 공통 계약](appearance.ko.md#time)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 7.01 | Temporal Anti-Aliasing (TAA) | — | 5·6 | 공통 | `temporalResolve(native) → resolved`. 기존 출력자를 제거한 뒤 하나만 합성한다. | 중복 작성은 거부되고 1:1 지터에서 가는 철망이 남는다. |
| 7.02 | Temporal Accumulation | P1 | 5·6·7 | 공통 | `accumulate(sample,history,trust) → mean,weight`. 신호별 누적 주체를 하나로 정한다. | 구름이 지날 때 이중 누적 지연이 없고 표본 위상이 채택 시에만 진행한다. |
| 7.03 | Temporal Reprojection | — | 5·6 | 공통 | `reproject(uv,motion) → previousUV,valid`. 실제 물질점과 이웃 탭을 검사한다. | 탈것 뒤 새로 드러난 지면에 전경의 과거가 남지 않는다. |
| 7.04 | Temporal Super Resolution (TSR) | — | 5 | 제약 | `native(size,scale) → sameGrid`. 시간 필터만 공유하고 입력이 작은 확대 계획은 거부한다. | FHD·4K 모두 ⅔ 요청에서 이전 채택 크기와 제출 번호가 유지된다. |
| 7.05 | Motion Vector | — | 1·3·5 | 공통 | `motion(now,previous) → Δuv`. 실제 적중점과 두 시점의 원점을 사용한다. | 정지 물질점의 원점 변경에서 0, 대응이 없으면 무효다. |
| 7.06 | History Rejection | — | 5·6 | 공통 | `historyKey(owner,revision,depth) → trust`. 전역 컷과 국소 무효를 구분한다. | 같은 깊이의 나무 교체는 거부하고 무관한 능선은 계속 누적한다. |
| 7.07 | Variance Clipping | — | 5·7 | 공통 | `clip(history,μ,σ) → limitedColor`. 호환성을 검사한 과거에만 적용한다. | 가림 해제 잔상과 실제 반사 상위 꼬리를 따로 판정한다. |
| 7.08 | Stochastic LOD Transition | — | 1·5 | 선택 | `chooseOwner(range,u,t) → oldOrNew`. 시간 표본으로 겹친 범위의 소유자를 뽑는다. | 상보 판정의 중복·누락이 없고 전환 시드별 평균 면적을 보존한다. |
| 7.09 | Dithered LOD Crossfade | — | 1·3·6 | 공통 | `dither(phase,fade) → complementaryMask`. 두 경로의 유효 교차를 먼저 확인한다. | 경계에서 양쪽을 모두 버리지 않으며 면적용 난수를 다시 쓰지 않는다. |
| 7.10 | Geomorphing | — | 1·4 | 공통 | `slide(grid,level,eye) → now,previous`. 대응 정점과 이전 이동률을 함께 저장한다. | 대각선 링 경계에서 균열과 가짜 모션이 없다. |

<a id="area-8"></a>
## 8. 원경 및 대기 표현 · 10개

[01의 현재 코드와 제약](analysis-landscape.ko.md#area-8) · [02의 공통 계약](appearance.ko.md#light)

| 번호 | 기술 | 우선 | 핵심 | 경로 | 인터페이스와 구현 방향 | 기대 결과와 반례 |
| --- | --- | --- | --- | --- | --- | --- |
| 8.01 | Atmospheric Scattering | — | 4·7 | 공통 | `atmosphere(profile,sun) → scattering,transmittance`. 공유 대기 표의 물리 입력 판을 고정한다. | 한 표면을 다른 대표로 바꿔도 같은 깊이의 공기층 반응이 같다. |
| 8.02 | Rayleigh Scattering | — | 4·7 | 공통 | `molecular(wavelength,height) → coefficients`. 분자층의 단위와 밀도 범위를 대기 표에 연결한다. | 분자층만 바꿀 때 지표 원본과 입자층의 선언 판이 그대로다. |
| 8.03 | Mie Scattering | — | 4·7 | 공통 | `aerosol(height,anisotropy) → phase,extinction`. 입자층의 각도 응답을 분리한다. | 순광·역광 기준에서 태양 주변 밝기와 투과율이 함께 변한다. |
| 8.04 | Aerial Perspective | — | 4·7 | 공통 | `aerial(distance,ray) → L,T`. 표면·구멍 광선의 실제 거리에 한 번씩 적용한다. | 전경 나뭇잎 사이 하늘을 앞쪽 깊이로 계산하거나 안개를 두 번 곱하지 않는다. |
| 8.05 | Volumetric Fog | — | 4·5 | 공통 | `volume(ray,lighting) → integratedL,T`. 구름과 지면의 공통 광원·표시 판을 읽는다. | 그늘이 이동할 때 지면과 빛줄기의 방향·시각이 일치한다. |
| 8.06 | Height Fog | — | 4·7 | 선택 | `heightFog(ray,layer) → L,T`. 고도에 따른 항을 같은 매질 적분에서 한 번만 계산한다. | 체적층과 같은 밀도를 두 번 더하면 거부하고 고도별 대비를 검산한다. |
| 8.07 | Hierarchical Shadow LOD | — | 1·2·6 | 공통 | `shadowCut(receiver,sun) → casters,visibility`. 수광체에서 역으로 보호할 캐스터를 찾는다. | 시야 밖 긴 그림자와 근·원거리 중첩 띠에서 밝기 단절이 없다. |
| 8.08 | Cascaded Shadow Maps | — | 1·4 | 공통 | `cascadedShadows(splits) → visibility`. 정밀 구간을 담당하고 먼 집합의 가시율과 교차한다. | 마지막 분할 뒤에도 32km 수광 표식에 필요한 투과 그림자가 남는다. |
| 8.09 | Virtual Shadow Maps | — | 1·2 | 대조 | `shadowPage(light,tile,revision) → depth,age`. 변경 캐스터와 수광 범위에서 가상 타일을 선택한다. | 광원 회전 후 낡은 타일을 쓰지 않고 상주·재렌더 비용을 집합 그림자와 비교한다. |
| 8.10 | Distance Field Shadows | — | 1·2 | 대조 | `traceDistance(receiver,sun,field) → visibility,bound`. 보수적 거리 하한과 유효 범위에서만 진행한다. | 얇은 교량·비균일 스케일·필드 이탈 시 잘못된 완전 조명 대신 기존 캐스터로 돌아간다. |
