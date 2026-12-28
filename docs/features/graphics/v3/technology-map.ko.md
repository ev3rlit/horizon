# Graphics v3 · 83개 기술의 역할과 선택 기준

[02 구현 경로와 인수 기준](techniques.ko.md) · [01 기술별 분석](analysis.ko.md#catalogue) · [제안서](proposal.ko.md#seven) · [측정과 판정](evaluation.ko.md) · [사용자 기술 목록과 우선순위 원문](sources/technologies.ko.md) · [미세 디테일 설명 원문](sources/fine-detail.ko.txt)

**7개 핵심 기술은 모두 다룬다.** 8개 분야 83개 항목은 구현 대안·비교 기준·보완 수단까지 포함한 목록이다. P0 여섯 가지와 P1 여섯 가지는 사용자가 추가한 자료의 목표 우선순위다. 현재 엔진 완성도나 개발 페이즈를 표시하지 않는다. ‘—’는 자료에서 우선순위를 지정하지 않은 항목이다.

## 네 가지 효과를 따로 확인하는 이유

풀밭의 같은 경사면에서 배치와 햇빛을 고정하고 한 입력만 바꾼다. 화면의 거친 느낌이 무엇 때문에 생겼는지 다음 순서로 확인한다.

| 바꾸는 항목 | 기대하는 변화 | 바뀌면 곤란한 것 |
| --- | --- | --- |
| Blue Noise | 같은 수의 표본에서 큰 얼룩이 흩어진다. | 풀의 위치와 실제 개수, 평균 밝기 |
| Hashed Alpha | 원경에서 잎이 덮는 면적과 잎 사이의 틈이 고표본 기준에 가까워진다. | 수종, 각 잎의 광학적 성질 |
| Stochastic Shading | 제한된 연산으로 복합 표면의 광원 반응을 추정한다. | 기준 반사 에너지, 형상과 깊이 |
| Specular Glint | 시점이나 광원 방향을 바꾸면 이슬과 광물에서 반사 조건을 만족하는 지점이 달라진다. | 조명을 고정한 상태의 입자 위치, 재질이 반사할 수 있는 총량 |

배치 시드와 적분을 위한 표본 순서, 카메라 지터는 분리한다. 분포를 바꿔 다시 심는 실험과 같은 풀밭에서 표본만 교체하는 실험은 다른 시험이다. [첨부 원문](sources/fine-detail.ko.txt)의 초원 합성 예시는 설계 아이디어로 보관했다. 원문 속 이미지 주소는 원자료의 일부로만 보존했으며 사진 검수나 재배포 근거로 쓰지 않았다.

## 표를 읽는 방법

‘연결’은 [1 군집 HLOD](proposal.ko.md#g1) · [2 가상화 복셀](proposal.ko.md#g2) · [3 깊이 임포스터](proposal.ko.md#g3) · [4 지형 클립맵](proposal.ko.md#g4) · [5 확률적 렌더링](proposal.ko.md#g5) · [6 서브픽셀 점유율](proposal.ko.md#g6) · [7 통계적 재질](proposal.ko.md#g7)을 가리킨다. 한 항목에 여러 번호가 있으면 함께 검증해야 하는 경계다.

<a id="area-1"></a>
## 1. 확률적 렌더링 및 샘플링 · 8종

[Hashed Alpha Testing](https://research.nvidia.com/publication/2017-02_hashed-alpha-testing)은 표면에 안정된 임계값을 두는 근거다. [Spatiotemporal Blue Noise Masks](https://research.nvidia.com/publication/2022-07_spatiotemporal-blue-noise-masks)는 프레임 간 표본 순서를 검토할 근거다. 잎의 고정된 경계를 프레임마다 새로 추첨하면 두 목적이 충돌한다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Blue Noise Sampling | P0 | 5 | 공간 표본의 뭉침을 줄인다. 같은 표본 수에서 백색 잡음과 저주파 오차를 비교한다. |
| Spatiotemporal Blue Noise (STBN) | P1 | 5 | 프레임별 표본 순서도 분산한다. 재투영 중의 잔상은 별도 검사한다. |
| Stochastic Rendering | — | 5 | 가림·반사·적분 중 근사할 항과 추정량을 지정한다. 고정 시드 재생을 제공한다. |
| Stochastic Shading | P1 | 5·7 | 광원이나 재질 성분을 선택할 때 확률과 가중치를 기록한다. 고표본 기준의 평균을 유지한다. |
| Hashed Alpha Testing | P0 | 6 | 안정된 표면 위치에서 임계값을 고른다. 축척이 변해도 잎 면적과 하늘 틈이 남아야 한다. |
| Stochastic Alpha Testing | — | 6 | 표본마다 문턱을 바꾸는 대조안이다. 해시 방식과 깜빡임을 비교하고 한 번만 판정한다. |
| Stochastic Texture Sampling | — | 5·7 | 필터 범위의 일부 텍셀로 적분을 근사한다. 단순 필터보다 잡음 비용이 크면 제외한다. |
| Importance Sampling | — | 5·7 | 밝은 반사 등 기여가 큰 영역을 자주 뽑되 확률로 보정하고 누락되는 영역을 검사한다. |

<a id="area-2"></a>
## 2. 미세 표면 및 재질 표현 · 9종

[미세 반사에 대한 연구](https://arxiv.org/abs/2306.05051)에서 다루는 입자 통계처럼, 평균과 드문 밝은 반사의 발생 빈도를 함께 검사한다. 재질의 평균색 하나로 대체했을 때 사라지는 정보를 찾는다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Specular Glint Rendering | P1 | 7 | 눈·광물·물의 개별 반짝임을 보존한다. 시선·광원 각도별 빈도와 총량을 비교한다. |
| Microfacet BRDF | — | 7 | 분포가 충분히 조밀할 때의 반사 기준이다. 희소 입자와 평균 반사를 중복 가산하지 않는다. |
| Procedural Microgeometry | P1 | 4·7 | 가까운 결정·홈·자갈이 바꾸는 실제 접촉·윤곽과 노멀만으로 충분한 범위를 구분한다. |
| Procedural Microdetail | — | 7 | 젖음·경사·지질 필드에 결의 크기와 방향을 연결한다. 재접근하면 같은 위치에 나타난다. |
| Detail Normal Mapping | — | 7 | 근경 법선을 공통 좌표계로 합성한다. 밉 전환 중 사라진 분산은 외관 계층이 받는다. |
| Detail Texture Mapping | — | 7 | 재질마다 실제 길이 단위로 미세 색·광택을 얹는다. 원경은 필터 범위를 따라 평균화한다. |
| Normal Distribution Function (NDF) | — | 7 | 법선 방향별 빈도를 표현한다. 가려짐·빛의 입사각과 함께 반사를 평가한다. |
| Appearance Prefiltering | P0 | 6·7 | 원본 형상·재질을 여러 거리와 각도에서 적분한다. 색·명암·가림·반사 반응을 대조한다. |
| Material LOD | — | 7 | 같은 형상에서 외관 단계만 바꾸고, 같은 외관에서 형상만 바꿔 오차를 분리한다. |

<a id="area-3"></a>
## 3. 서브픽셀 디테일 보존 · 10종

저장량이 작은 거칠기 보정, [LEAN의 기울기 통계](https://userpages.cs.umbc.edu/olano/papers/lean/), [변위와 반사를 연결한 LEADR](https://eheitzresearch.wordpress.com/research/)를 같은 원본으로 대조한다. 세 보정법을 무조건 겹치면 반사가 지나치게 퍼질 수 있다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Subpixel Detail Preservation | — | 1·6·7 | 픽셀보다 작은 대상의 점유율·실루엣·광량 중 지켜야 할 값을 정한다. |
| Alpha Coverage Preservation | P0 | 6 | 원본 마스크와 전환 후의 투영 면적을 비교한다. 과도하게 채워진 틈도 오차다. |
| Alpha Coverage Mipmap | — | 6 | 고정 문턱용 면적 보정과 확률 판정용 평균 점유율을 구분해 저장한다. |
| Alpha-to-Coverage | — | 6 | 멀티샘플 표적에서만 비교한다. 표본 수·메모리·깊이 해석을 확인하고 단일 표본 경로를 둔다. |
| Normal Distribution Filtering | P1 | 7 | 평균 법선을 다시 정규화할 때 잃는 분산과 방향성을 보존한다. |
| Specular Anti-Aliasing | — | 7 | 얇은 하이라이트가 시점 이동으로 튀는 정도를 잰다. 실제 반짝임까지 지우면 미달이다. |
| Toksvig Filtering | — | 7 | 평균 법선 길이를 이용한 저비용 거칠기 보정 후보로 등방성 표면에서 비교한다. |
| LEAN Mapping | — | 7 | 공통 접선 공간의 기울기 통계를 밉에 담는 후보로 비등방 반사와 저장량을 비교한다. |
| LEADR Mapping | — | 4·7 | 변위와 반사의 필터링을 연결하는 후보로 지형의 실제 굴곡과 반사 변화가 이어지는지 본다. |
| Anisotropic Filtering | — | 4·7 | 비스듬히 본 도로·하천의 긴 투영 범위를 처리한다. 장치별 표본 수와 한도를 기록한다. |

<a id="area-4"></a>
## 4. 적응형 지오메트리 표현 · 14종

[공간별 대표](https://dev.epicgames.com/documentation/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine)와 [복셀·삼각형 선택](https://dev.epicgames.com/documentation/unreal-engine/nanite-foliage?lang=en-US)은 적용 단위가 다르다. 임포스터에서도 Octahedral은 방향 배치, Depth는 깊이 복원을 맡으므로 함께 쓸 수 있다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Continuous LOD (CLOD) | P0 | 1·4 | 지형 패치가 경계에서 연속적으로 변하도록 한다. 모서리 균열과 윤곽 이동을 잰다. |
| Hierarchical LOD (HLOD) | — | 1 | 셀 단위로 여러 배치를 대표한다. 같은 시야에서 순회한 원본 수와 그리기 요청 수를 센다. |
| Cluster-based LOD | — | 1·2 | 메시 내부의 일부만 더 정밀하게 고른다. 셀 간 교체와 메시 내부 교체를 분리한다. |
| Screen Space Error (SSE) | P0 | 1·2·3·4 | 현재 뷰의 투영·원본 격자로 오차를 계산한다. 화면 크기만으로 누락되는 밝기·밀도는 별도 제한한다. |
| Progressive Mesh | — | 1 | 순차 세분화가 유리한 단일 형상에 한해 독립 페이지 접근과 비교한다. |
| Virtualized Geometry | — | 1·2 | 필요한 하위 페이지만 읽는다. 도착 전에는 유효한 상위 표현이 전체 범위를 덮는다. |
| Meshlet Rendering | — | 1·2 | 작은 형상 묶음으로 선택·전송·래스터 단위를 나눠 본다. 특정 메시 셰이더 지원을 가정하지 않는다. |
| Octahedral Impostor | — | 3 | 여러 촬영 방향을 배치하고 시점 사이 경계와 극점의 불연속을 확인한다. |
| Depth Impostor | — | 3 | 깊이로 교차와 가림을 복원한다. 얇은 가지 뒤 배경과 근경 메시가 정확히 겹쳐야 한다. |
| Sparse Voxel Octree (SVO) | — | 2 | 빈 공간이 많은 자료에서 희소 블록 인덱스와 비교한다. 트리 탐색 및 갱신 비용을 포함한다. |
| Point-based Rendering | — | 2·3 | 점 자료가 주어진 경우의 대안이다. 확대 시 구멍과 원본 표면 복원 비용을 확인한다. |
| Surfel Rendering | — | 2·3·7 | 면적·방향을 지닌 표면 표본으로 근사하는 대안이다. 가림과 재조명을 검사한다. |
| Gaussian Splatting | — | 2·3 | 사진 기반 원경의 비교 후보로 둔다. 정렬·투명도·메모리·새 광원 반응과 편집성이 제약이다. |
| Aggregate Geometry | — | 1·2·6 | 분리된 잎·가지·자갈을 집합으로 해석하고 외곽선과 안쪽 빈 공간을 같이 보존한다. |

<a id="area-5"></a>
## 5. 대규모 월드 및 터레인 · 12종

[중첩 격자](https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-2-terrain-rendering-using-gpu-based-geometry)를 유지하는 비용과 원본을 읽는 비용을 분리한다. 현재 위치 주변의 세밀한 높이와 먼 지역의 형태는 같은 좌표에서 나와야 한다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Geometry Clipmap | — | 4 | 카메라 주변의 여러 격자에서 새 띠만 갱신한다. 원점 이동·음수 좌표·경계 접합을 본다. |
| Texture Clipmap | — | 4·7 | 높이와 별도로 지표의 색·법선·분포 창을 이동한다. 원본 판과 읽기 범위를 맞춘다. |
| Virtual Texturing | — | 3·4·7 | 반복 사용되는 지표와 아틀라스의 텍스처를 페이지로 나눈다. 재사용이 작으면 일반 밉을 유지한다. |
| Sparse Virtual Texturing | — | 3·4·7 | 필요한 페이지에만 물리 저장소를 할당하는 대안이다. 논리 주소·테두리·미상주 상위 밉을 검사한다. |
| Geometry Streaming | — | 1·2 | 현재와 예상 시야에서 요청·취소·압축 해제·전송을 추적한다. 전송 중 바이트도 예산에 넣는다. |
| Spatial Hierarchical Streaming | — | 1·4 | 먼 셀의 대표부터 준비한다. 자식 묶음의 게시가 끝나기 전에 부모를 퇴거하지 않는다. |
| Camera-relative Rendering | — | 1·4 | 안정된 셀 좌표에서 카메라를 뺀 값으로 렌더링한다. 이전 뷰의 모션과 대조한다. |
| Floating Origin | — | 1·4 | 시뮬레이션 좌표 재기준화가 필요할 때만 비교한다. 영속 ID·규칙·편집 기록을 보존한다. |
| Stochastic Texture Tiling | — | 4·5·7 | 타일 방향과 위치를 섞어 반복을 줄인다. 경계의 높이·법선 연속성과 분포를 확인한다. |
| Texture Bombing | — | 4·7 | 드문 얼룩·돌무늬를 겹치는 대안이다. 지표 타일 수와 과도한 중첩을 측정한다. |
| Distance-based Material Blending | — | 4·7 | 발밑에서 원경 통계로 이어지는 범위를 정한다. 화각과 출력 크기 변화에도 같은 크기의 결을 지킨다. |
| Procedural Vegetation Distribution | — | 1·4·5 | 경사·수분·생육 조건과 시드로 배치한다. 셀 생성 순서를 바꿔도 경계의 누락·중복이 없어야 한다. |

<a id="area-6"></a>
## 6. GPU 기반 최적화 · 10종

[기존 렌더링 기능](../../../../packages/rendering/src/features/geometry/index.ts)과 [제출 목록](../../../../packages/rendering/src/host/work.ts)의 실제 선택·실행을 구분한다. 비어 있는 타일이 거의 없는 경우에는 압축보다 직접 그리기가 유리할 수 있다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| GPU-driven Rendering | — | 1·2 | 상주한 자료의 선택·목록 작성을 장치에 맡긴다. 매 프레임 CPU가 전체를 읽어오지 않게 한다. |
| GPU Instancing | — | 1·3 | 동일한 형상·재질의 배치를 묶고 개별 변환·색·ID를 유지한다. 대표 재사용과 별도로 센다. |
| GPU Frustum Culling | — | 1·2 | 현재 뷰 경계 밖의 작업을 줄인다. 그림자와 반사 뷰의 판정을 독립적으로 남긴다. |
| Hierarchical Occlusion Culling | — | 1·2 | 부모가 완전히 가려졌음이 보장되는 경우에만 자손을 건너뛴다. 해제 시 첫 화면을 검사한다. |
| Hierarchical Z-Buffer (Hi-Z) | — | 1·2·6 | 깊이 계층의 비교 방향과 유효 시점을 명시한다. 빈 픽셀과 부분 점유는 보수적으로 처리한다. |
| GPU LOD Selection | — | 1·2·3 | 화면 오차·상주·이전 단계를 읽고 후보를 고른다. CPU 기준 선택과 오차 경계에서 대조한다. |
| Indirect Drawing | — | 1·2 | 실제 선택한 목록으로 명령을 만든다. 도중에 넘친 요청은 보존한 대체 경로로 그린다. |
| Compute-based Rasterization | — | 2 | 작은 삼각형·복셀에 대해 분류·깊이·표면 복원을 모두 포함해 하드웨어 그리기와 비교한다. |
| Visibility Buffer | — | 2·6 | 가시 표본의 소유자와 깊이를 먼저 정해 가려진 재질 계산을 줄인다. 부분 점유도 별도 취급한다. |
| GPU-driven Work Compaction | — | 1·2 | 살아남은 셀·블록·타일만 연속 목록에 쓴다. 빈 목록·상한·초과 처리와 압축 비용을 확인한다. |

<a id="area-7"></a>
## 7. 시간축 안정화 및 복원 · 10종

[기존 시간축 복원](../../../../packages/rendering/src/features/temporal/resolve.ts)은 원본 크기에서도 사용할 수 있다. [D01에서 기록된 차이](../v2/execution-implementation.ko.md#pixels)처럼 복원 직전과 직후를 분리해야 최초 오류를 찾을 수 있다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Temporal Anti-Aliasing (TAA) | — | 5·6 | 1:1 화면에서 지터를 이용한다. 전선·잎·창틀의 경계가 정지와 이동 중 유지되는지 본다. |
| Temporal Accumulation | P1 | 5·6·7 | 유효한 표본만 누적한다. 깜빡임 감소와 반짝임 보존을 각각 판정한다. |
| Temporal Reprojection | — | 5·6 | 같은 표면과 같은 유효 판으로 이전 좌표를 찾는다. 좌우 카메라의 이력을 섞지 않는다. |
| Temporal Super Resolution (TSR) | — | 5 | 보조 연구 항목으로 보관한다. 낮은 내부 해상도에서 복원한 결과는 v3 원본 해상도 판정에서 제외한다. |
| Motion Vector | — | 1·3·5 | 카메라·개체·변형과 원점 이동을 반영한다. 대표 전환에서 대응이 없으면 이력 사용을 중단한다. |
| History Rejection | — | 5·6 | 가림 해제, 컷, 다른 세대·재질·깊이·대표로 바뀐 표본을 거절한다. |
| Variance Clipping | — | 5·7 | 주변 분포 밖의 이력을 제한한다. 물리적으로 가능한 밝은 입자가 눌리는지 확인한다. |
| Stochastic LOD Transition | — | 1·5 | 전환 중 표본별로 표현 하나를 고른다. 양쪽의 기대 점유율과 빛의 총량을 확인한다. |
| Dithered LOD Crossfade | — | 1·3·6 | 같은 전환 구간에서 두 표현이 상보적인 마스크를 쓴다. 누락·중복과 동시 처리량을 측정한다. |
| Geomorphing | — | 1·4 | 대응 정점이 있는 패치의 위치를 연속적으로 옮긴다. 이웃 변과 접촉면을 함께 본다. |

<a id="area-8"></a>
## 8. 원경 및 대기 표현 · 10종

[숲의 거리별 채광 연구](https://onlinelibrary.wiley.com/doi/full/10.1111/j.1467-8659.2012.03016.x)를 참고한다. 공기 중 산란, 수관 내부의 투과, 지표에 떨어지는 그림자가 서로 다른 원인을 설명하도록 분리해 측정한다.

| 기술 | 우선 | 연결 | 채택·대조할 조건 |
| --- | --- | --- | --- |
| Atmospheric Scattering | — | 4·7 | 같은 태양·매질·경로 길이를 쓴다. 지면·산맥·강의 빛이 같은 시각에 반응해야 한다. |
| Rayleigh Scattering | — | 4·7 | 맑은 날의 파장별 산란이 먼 산의 색에 주는 영향을 고정 카메라에서 비교한다. |
| Mie Scattering | — | 4·7 | 입자에 의한 전방 산란과 역광 대비를 본다. 과도한 광륜으로 세부가 지워지는지 검사한다. |
| Aerial Perspective | — | 4·7 | 거리별 투과율과 경로 산란을 한 번 반영한다. 원경 자료에 구운 안개를 중복 적용하지 않는다. |
| Volumetric Fog | — | 4·5 | 지역적인 안개 속 빛과 가림을 평가한다. 이동 중 잔상과 공간 표본 비용을 기록한다. |
| Height Fog | — | 4·7 | 고도에 따른 안개를 묘사한다. 같은 광학 조건에서 체적 매질과 중복 적분하지 않는다. |
| Hierarchical Shadow LOD | — | 1·2·6 | 화면에 보이는 수광 지점에 따라 그림자용 대표를 고른다. 먼 숲의 그림자가 사라지지 않아야 한다. |
| Cascaded Shadow Maps | — | 1·4 | 기존 태양 그림자의 비교 기준으로 두고 분할 경계와 멀리 있는 가림 물체의 기여를 확인한다. |
| Virtual Shadow Maps | — | 1·2 | 필요한 그림자 페이지를 선택하는 대안이다. 이동 광원에서 갱신량과 퇴거·상주 비용을 잰다. |
| Distance Field Shadows | — | 1·2 | 먼 강체의 넓은 그림자에 검토한다. 얇은 잎과 움직이는 물체의 누락, 자료 생성 비용을 확인한다. |
