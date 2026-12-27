# Graphics v2 · 환경, 표면과 사진적 출력의 확정 설계

2026-12-27 · **02 Max** · [공통 계약](contract.ko.md) · [통합 인수 기준](acceptance.ko.md) · [제안과 선택지](proposal.ko.md) · [기준 장면](verification/rally-07.ko.md)

**기존 지연 조명과 표면 연산을 유지하고 환경 입력·배치별 마감·촬영값을 분리한다.** 제작자는 [Rally 07 장면](../../../../examples/procedural-modeling/rally/scene.ts)의 형상과 촬영 위치를 그대로 둔 채 환경만 바꾸거나, 특정 부품에 다른 마감을 씌우거나, 복원과 표시 변환만 교체할 수 있어야 한다. 이 문서는 03의 구현 기준이다. 수치 중 카메라·조명 대조값과 현행 패킹 이외에는 이번 설계의 초기 설정이다.

## 1. 실제 합성 경로

[현재 문서](analysis.ko.md)를 R0로 동결한다. R1은 같은 `Document`를 입력받아 다시 `Document`를 반환하는 합성으로 만든다. 기존 `sceneData`, `frame`, 불투명·투명 집합, `geometry`, `surfaceShading`, `deferredLighting`, `clusteredLights`, `imageBasedLighting`, 그림자와 `present`를 유지한다.

| 변경 단위 | 제거 또는 보존 | 합성 결과 |
| --- | --- | --- |
| 환경 | `garage.sky`와 `sky.background` 피처를 제거 | 외부 선형 환경으로 `sky.radiance`를 채우고 `skyBackground({sun:false})`를 공급한다. 같은 환경을 배경과 IBL에서 읽는다. |
| 마감 | `coat` 재질을 교체한다. 표준·점등·투명 프로그램은 유지한다. | `defineMaterial`로 코트·결·방향성 프로그램을 선언한다. 기존 `modelWorld`에 배치별 `paint`와 불변 텍스처 표를 준다. |
| 간접광 | 기존 IBL·캐스케이드·접촉 그림자에 추가 | 스튜디오에는 지역 프로브 한 개를, 스튜디오와 야외에 `ambientOcclusion`을 사용한다. |
| 투명층 | `layeredGlass` 하나만 사용 | 계측 때만 기존 선언을 `inspect:true` 변형으로 교체한다. |
| 복원 | `resolve.bilinear` 피처 제거 | `temporalResolve`가 `scene.resolved`를 단독 작성한다. |
| 출력 | `toneMapping.simple` 피처 제거 | `colorGrading`과 `toneMapping`을 적용한다. `display.color` 작성자 하나와 `present.show` 하나를 유지한다. |

위 표는 문서 조합 순서다. 실행 순서는 [컴파일러](../../../../packages/rendering/src/ir/compose.ts)의 구성 결과와 자원 읽기·쓰기 의존성으로 결정한다. `glass.compose → temporal.accumulate → toneMapping → present.show` 순서를 두 기록 장치에서 검사한다. [기존 반례](verification/composition.probe.mts)의 중복 출력 `render.ambiguousOrder`와 호스트 누락 `render.missingInput`은 그대로 오류여야 한다. `skyLighting`은 대기·구름·그림자를 함께 넣는 독립 야외 변형으로만 둔다.

## 2. HDR 환경 자산과 수명

**사전 변환한 위경도 환경 한 벌을 선택한다.** 런타임 HDR·EXR 디코더와 별도 큐브 컨볼루션 구현을 추가하지 않는다. 배경용과 조명용 이미지를 따로 보정하면 밝기와 방향이 어긋날 수 있다. [기존 IBL](../../../../packages/rendering/src/features/lighting/environment.ts)이 하나의 원본을 거칠기별 큐브와 9계수 확산광으로 변환한다.

### 자산과 좌표

- 제작 단계에서 이용 근거, 저자·출처, 원본 바이트와 변환기 지문, 원색·백색점·노출 보정 근거, 가로세로와 변환된 바이트 지문을 기록한다. 런타임 입력은 2,048×1,024, 행 우선, 위쪽이 +Y인 RGBA16F little-endian, 선형 sRGB·D65, 알파 1이다. 원본 한 장은 16MiB다. 일반 [장면 텍스처](../../../../packages/rendering/src/scene/types.ts)의 8비트 색·데이터 배열과 분리한다. 원본과 승인된 파생 자산을 구분한다.
- 회전은 +Y축 오른손 방향 rad이다. 세계 방향에 **역회전**을 적용한 단위 벡터 `d`에서 `u=fract(0.5+atan2(d.x,d.z)/(2π))`, `v=acos(clamp(d.y,−1,1))/π`로 읽는다. 극점에서는 u를 0.5로 고정한다. 가로 반복, 세로는 첫·끝 행의 중심까지 제한한다. +Z→(0.5,0.5), +X→(0.75,0.5), −X→(0.25,0.5), −Z→가로 이음이다. 한 번 회전한 좌표를 배경과 광원에 일관되게 쓴다.
- 원본 선형값에 자산별 양의 보정 계수를 한 번 적용해 cd/m²로 맞춘 뒤 저장한다. 상대값만 있으면 훈련용 화면으로 분류한다. 회색구와 크롬구의 광원 방향과 절대 밝기가 일치해야 검수용으로 승격한다. 음수·NaN·무한대·잘못된 지문·파일 길이·보정 누락은 자산 경로와 함께 실패시킨다. [기존 하늘 포착](../../../../packages/rendering/src/features/lighting/environment.ts)이 65,000에서 자르므로 이를 넘는 성분을 무음으로 포화시키지 않는다.
- 방향광으로 분리할 주광의 원반은 환경에서 제거한다. 제거한 방향·각반경·조도와 패치 위치를 기록하고 배경의 원반이 필요할 때만 `skyBackground({sun:true})`로 복원한다. 주광을 환경에 남긴 세트에는 같은 직접광을 넣지 않는다. **접촉 그림자 검수용 세트는 주광이 분리된 자료를 요구한다.** 스튜디오의 나머지 소프트박스와 벽은 환경에 남긴다. 임의 축소한 밝은 직사각형으로 실사 반사를 덧그리지 않는다.

### 업로드·갱신과 실패

[색 LUT 호스트](../../../../packages/rendering/src/features/post/grade.ts)의 `lifetime.external → pass.host → context.writeTexture`를 재사용한다. [두 텍셀 실험](verification/contract.test.mjs)은 외부 입력과 하늘 공급자 교체, 2프레임에 초기 쓰기 한 번과 최초 IBL 포착 한 번을 두 기록 경로에서 확인했다. 장치 검사에서는 실제 크기의 행 정렬과 가로 이음까지 확인한다.

1. 호스트가 자산을 미리 해석하고 확인한다. 키는 자산 지문·회전·보정·주광 분리 판·포착 설정·장치 세대다. 리소스 재할당은 `context.generation`으로 감지한다. 같은 키와 같은 세대에서 다시 쓰지 않는다.
2. `imageBasedLighting({size:128,samples:64,rate:0})`은 태양 방향과 조도만 감시한다. **자산·회전만 바뀌어도 새 환경 키로 독립 뷰를 준비**한다. 태양을 조금 움직이거나 매 프레임 갱신해 우회하지 않는다. 이전 뷰와 다른 월드 ID로 준비하고 완성 후 교체한다. 동일 월드 ID를 쓰는 뷰끼리 월드를 공유하는 [호스트 동작](../../../../packages/rendering/src/host/types.ts)을 고려한 선택이다.
3. 교체 도중 새 뷰의 업로드, 큐브·조화계수 계산, 필수 프로브 포착과 첫 장치 확인이 끝나야 화면을 바꾼다. 빠른 A→B→C 교체에서는 C만 게시한다. B의 늦은 완료는 버리고 임대 자원을 회수한다. 새 뷰 준비에 실패하면 마지막 정상본을 유지하고 원인과 요청 지문을 표시한다. 두 뷰가 공존한 최고 할당량을 포함한다.

## 3. 근거리 반사와 접지

[프로브 호스트](../../../../packages/rendering/src/features/lighting/probe-host.ts)와 [반사 피처](../../../../packages/rendering/src/features/lighting/probes.ts)를 장면·그림자 호스트와 함께 사용한다. 첫 스튜디오 상자는 m 단위로 중심 표본 [3,1.4,2.8], 최소 [−5,0,−5], 최대 [5,4,5]다. 이 범위에 실제 바닥·벽·시편을 두고 회전·문 개방 후 위치를 검사한다. 야외에서는 전역 IBL을 쓴다.

- 기준 프로브는 `count=1, size=64, samples=32, faces=2, bounces=2, irradiance=true, always=false`다. 고정 입력의 6프레임에 12면, 이후 3프레임 0면을 요구한다. 상자 누락으로 처음부터 0면인 결과는 실패다. 같은 값의 새 객체로 불필요한 갱신을 일으키는 [반례](contract.ko.md)를 회귀 시험에 남긴다.
- 현재 포착은 `instanceFlag.dynamic`을 제외한다. [장면 패커](../../../../packages/rendering/src/scene/pack.ts)는 움직임 뒤 60 epoch를 지나서 이 플래그를 해제한다. 처음부터 정지한 조립과 문을 연 직후를 분리한다. 이전 위치의 문이 남거나 차체가 스스로를 비추는 결함은 측정한다. 가까운 움직이는 물체의 정확한 다중 반사를 약속하지 않는다. 실기 결함이 남으면 해당 장면은 미달이다.
- 캐스케이드 2장·2,048, 거리 30m·근접 9m, 접촉 길이 0.14m·두께 0.025m를 유지한다. [AO](../../../../packages/rendering/src/features/lighting/occlusion.ts)는 반경 0.5m·편향 0.01m·12표본을 주변광에만 적용한다. 바닥 반사광은 지역 확산광에서 읽는다. 직접광·유리·발광면까지 AO로 검게 만들지 않는다. 깊이·직접 그림자·주변 차폐를 따로 꺼서 타이어 부유와 잘못된 어둠을 구분한다.

## 4. 소재와 미세 표면

[공통 연결표](contract.ko.md)의 역할을 한 번 해석한다. 단위가 있는 수치와 시드·축·필터를 불변 마감 선언으로 두고 `Surface`, 마감 프로그램, 정적 변환과 손실 보고를 여기에서 파생한다. `program`별 `extra` 배열의 의미는 서로 호환되지 않는다.

| 마감 | 실시간 경로 | 합격에 필요한 대조 |
| --- | --- | --- |
| 솔리드·금속 입자 도장 | `surface.standard`의 착색층에 `shading.clearCoat(field.extra(0),field.extra(1))`을 붙인다. 0은 코트 강도, 1은 지각적 거칠기다. | 평판·원통·외판에서 무코트와 거칠기 코드 1·2·3을 대조한다. `0.8,2/15`의 저장 바이트는 194다. |
| 창·주등·계기판 | `glassParameters`에 마감의 투과율·흡수·IOR 및 단면 두께를 넣고 `pane`으로 제출한다. | 기본 창 4mm·0.92, 렌즈 3mm·0.96, IOR 1.5를 대조값으로 둔다. 리브는 커버의 성형 단면으로 통합한다. |
| 고무·가죽 | 기존 표준 표면과 부품 방향의 미세 높이·마모·거칠기 마스크 | 트레드·측벽·패킹, 시트 중앙과 볼스터의 근접·사광 결과를 비교한다. 진짜 홈과 봉제선은 모델링이 유지한다. |
| 금속 | 도금은 표준 금속, 가공면은 `shading.anisotropic`에 연마축을 전달한다. | 회전하는 로터와 좌우 휠에서 결 방향과 반사축이 함께 움직여야 한다. |

**하나의 G-buffer 셰이딩 모델과 공유 법선을 채택한다.** [현재 코덱](../../../../packages/rendering/src/features/material/contract.ts)이 허용하는 정밀도에서 `round(clamp(x,0,1)×15)/15`로 두 코트 값을 정규화해 런타임과 GLB에 동일하게 전달한다. 원래 저작값도 기록한다. 0.12와 0.15가 같은 코드로 합쳐지는 경우를 다른 후보로 세지 않는다. 광량·거칠기를 먼저 보정하고 실측 시편을 통과하지 못하는 경우에만 독립 코트 법선의 필요성을 다시 검토한다.

- **형상 경사와 결** · 기존 [필드](../../../../packages/rendering/src/features/material/field.ts)의 `fbm`으로 낮은 주파수의 오렌지 필, `cells.random/facet`으로 입자 피복과 기울기를 만든다. [경사 합성](../../../../packages/rendering/src/features/material/surface.ts)의 `slope.of/over`로 실제 높이를 m로 지정한다. 미세 입자 성분이 독립 코트 아래에 존재하는 효과는 단일 법선의 근사다. [분산 처리](../../../../packages/rendering/src/features/material/shaders/matter.ts)의 `(roughness⁴ + lost)^(1/4)`를 기본층에서 한 번 적용한다.
- **실행과 굽기** · 부품 하나의 미세 결은 `point.object`의 절차 평가를 기본으로 한다. 공통 이음의 무늬와 정적 배포는 휴지 자세에서 굽는다. 서로 다른 원점을 `shared:true`만으로 정렬하지 않는다. 정적 UV는 [기존 아틀라스](../../../../examples/procedural-modeling/rally/atlas.ts)와 표면 이전을 쓴다. 2,048 기준 섬 간격 16texel, 양쪽 8texel 확장, 밉 0~3 누출 0을 유지한다. 512 배열과 큰 배열을 비교할 때 배치된 실제 층·밉 바이트를 센다.
- **유리** · [기존 네 층 합성](../../../../packages/rendering/src/features/glass.ts)의 동일 픽셀 배경, Fresnel과 광로 감쇠를 유지한다. 투명 판의 알파는 피복률이다. `inspect:true`에서 동깊이 경합과 다섯째 층 초과는 실패다. 배경 굴절 이동과 닫힌 체적 추적은 이번 경로에 없다. 같은 판을 두 번 겹쳐 보정하지 않는다.
- **정적 결과** · [정적 PBR 변환기](../../../../packages/rendering/src/scene/static-pbr.ts)가 허용하는 표준·코트·유리로 변환한다. 코트의 공유 노멀과 굽기 가능한 무늬만 보존한다. 예제의 `pane`은 배포 시 광학 값이 동일한 `glass`로 변환한다. 광학 두께의 정면 근사와 절차 무늬의 정적 대체를 기록한다. 방향성 반사 등 지원되지 않는 표현은 명시적 대체와 손실 승인이 없으면 거절한다.

## 5. 촬영과 표시

촬영표의 카메라·FOV·시간·배율을 그대로 쓴다. R1 기준은 원본 해상도, 수동 노출, `colorGrading({exposure:0,temperature:6500,tint:0,saturation:1})`, `toneMapping({table:0,dither:true})`의 기본 AgX 곡선이다. 고정 촬영은 f/8, ISO 100, 스튜디오 1/125초·야외 1/500초에서 시작한다. 실사 세트의 보정값은 세트 전체에 한 번만 등록한다.

1. [시간축 복원](../../../../packages/rendering/src/features/temporal/resolve.ts)은 `jitter:true, frames:32, movingFrames:10, clip:1.25, thin:true`로 시작한다. 컷과 월드 교체는 `historyStep`이 반환한 `cut`을 `view.render`로 전달한다. 독립 정지는 첫 프레임과 같은 자세 32표본의 마지막 장을 함께 남긴다. 움직임은 실제 표본 시간으로 순서대로 실행한다. 매 프레임을 컷으로 만들지 않는다.
2. [노출](../../../../packages/rendering/src/features/common/display.ts) → [선형 색 보정](../../../../packages/rendering/src/features/post/grade.ts) → [톤 곡선과 출력 인코딩](../../../../packages/rendering/src/features/post/tone.ts) → 표시 순서다. sRGB 변환은 한 번이다. 계조 검사에는 디더를 끄고 최종 장면에서 복원한다. LUT·적응 노출·낮은 내부 해상도는 독립 시험에서만 켠다. 블룸·그레인·피사계 심도는 기준에서 끈다.
3. 판독용 뷰만 `retain:true`로 열고 `capture`와 `inspect`를 사용한다. 없는 중간값은 같은 모듈을 사용하는 별도 진단 출력으로 만든다. 기하·보간·재질 법선, 선형 HDR, 노출 후 값, 표시 픽셀을 구분한다. 기하 진단은 지터 없이 고정하고 움직임 판독에서는 당시 지터를 같이 기록한다. 읽기·보존 비용을 실시간 측정에 섞지 않는다.

## 6. 실기에서 설계를 기각할 조건

기존 기록 장치에서 성공한 조합도 장치의 텍스처·샘플러 한도, 부동소수점 포맷, 셰이더 컴파일, 누적 이력에서 실패할 수 있다. 두 API 각각에서 원래 요구와 선택한 설정, 장치 진단, 마지막 정상 화면을 남긴다. 필수 경로의 자동 강등은 허용하지 않는다. 보정된 사진과의 차이, 반사 방향 불일치, 층 초과, 이동 잔상과 비용 중 하나라도 통합 기준을 놓치면 해당 구현을 고친다. 근거 없이 다중 반사 추적, 새 재질 버퍼, 전용 차량 후처리를 추가하지 않는다.
