# Graphics v2 · 02 표면, 대기, 조명과 혼합 형상

[통합 설계](execution-contract.ko.md) · [제작 인터페이스](execution-api.ko.md#author) · [선택과 작업 목록](execution-visibility.ko.md) · [01의 실제 호출](execution-analysis-surface.ko.md)

**같은 암석을 비가 적시면 균열은 유지하고 색과 반사만 달라져야 한다.** 같은 위치라도 가까이 다가가면 한 픽셀이 덮는 면적이 달라진다. 원래 격자에 있던 값, 표면에 입사하는 빛, 화면에서 보이는 반응을 각각 따로 합성한다. T4가 값을 나누고 T1·T2가 입력과 수요를, T3가 유효한 표본을, T5가 평가 위치를 정한다.

<a id="material"></a>
## 1. 문제 01·06 · 원래 재질에서 식의 경계를 찾는다

현재 [Node](../../../../packages/rendering/src/features/material/node.ts#L12)는 `gives/code/args/uses/uniforms/derives/role`을 가진다. [defineMaterial](../../../../packages/rendering/src/features/material/define.ts#L17)이 호출되면 모듈과 재질 집합이 남는다. 그 전에 `point, field, mapping, texture, mask, layer, surface` 생성자가 **버전이 있는 연산 ID와 원래 인수**를 기록하게 한다. `print`가 만든 셰이더를 다시 파싱하는 방법은 선택하지 않는다.

| 단계 | 입출력과 결정 |
| --- | --- |
| 선언 | `Node`에 선택적인 `operation:{op,params}`를 둔다. 합성 라이브러리가 버전별 인수·반환 종류, 필요한 좌표·필터·기저와 코드 생성 규칙을 등록한다. `defineMaterial`은 [SurfaceGraph](execution-api.ko.md#author)에 각 호출을 위상 순서로 보관한다. 식 ID와 편집 출처는 다대다다. |
| 검증 | 재전개한 직접 평가식과 모듈·슬롯·입력·알파·발광·재질 집합이 일치해야 한다. 등록되지 않은 사용자 코드의 경우 원래 함수와 모듈을 그대로 실행한다. 상위 연산의 가변성은 인수 의존성의 합집합에 자신의 읽기를 보탠 것이다. |
| 정규화 | 입력 타입·단위와 연산 버전·상수의 실제 비트, 좌표·변환·기저·분기·표본 폭·필터·난수 시드·이력·입력 판·정밀도가 같은 순수식만 공통화한다. 자리 바꿈, 덧셈 재결합, CPU 배정밀도로의 임의 접기는 하지 않는다. 아래층 치환과 분기를 확정한 뒤 도달 불가능한 식을 제거한다. |
| `partitionSurface` | 노드마다 직접 평가, 정수 격자 값, 같은 표본의 공통값, 픽셀마다 남길 연산 중 하나를 지정한다. 경계에서 출력 형식·좌표·실제 읽기 이웃·원본 경로를 기록한다. `direct`는 증명 불가 시 원본 부분 트리를 그대로 호출한다. |
| 실행 | 셰이더 내부 공통식은 지역값으로, 교차 패스·프레임의 순수 격자는 T3 페이지로 내린다. 계산값을 저장해 다시 읽는 추가 쓰기, 필터 이웃, 결합 슬롯과 계측 비용까지 비교한다. 직접 경로도 동일한 원본에서 항상 생성한다. |

### 새 기본 연산을 최소화한다

공개 확장은 `@everlight/rendering/material`의 `defineMaterialOperation({id, inputs, output, parameters, expand})`으로 한정한다. `id`는 `name@version`, `inputs/output`은 기존 `NodeKind`, `parameters`는 등록된 검증 스키마, `expand`는 정해진 기존 노드로 전개하는 라이브러리 함수다. 등록 함수는 실행 문서에 저장하지 않는다. 결과는 원래 종류의 `Node`여서 다시 `surface.layers`나 `field`에 넣을 수 있다. 재귀 전개와 종류 불일치는 호출 경로를 담아 거부한다. 최적화 가능한 근거는 전개된 기존 노드가 제공한다. 미지원 코드에 사용자가 `pure:true`를 붙여 검사를 우회할 수 없다.

[절차 재질의 직접·굽기·혼합 설계](../../procedural-material/execution.ko.md)와 접점은 호출 판, 격자·필터·경계, 원본 복원 함수, 물성의 단위다. 이번 T4는 현재 그리는 표본에서 평가 위치를 고른다. 콘크리트 시편의 스캔 적합도와 배포 파일 판정은 해당 피처에 둔다. 이미 내보낸 맵의 복원 규칙을 두 번 적용하지 않는다.

### D08에서 실제로 나눌 값

| 원래 식 | 공유하는 값 | 원래 위치에서 다시 계산할 값 |
| --- | --- | --- |
| fBm·셀·왜곡 | 옥타브별 정수 격자점의 해시·기울기와 셀 난수. 2D 64², 3D 16³을 한 페이지로 시작한다. 음수 주소는 바닥 나눗셈으로 나눈다. | 왜곡한 좌표에서 찾는 셀, 거리와 보간 가중치, 필터 폭, 생략한 고주파의 분산, 경사와 거칠기 보정 |
| 높이·경사·수분 | 시점과 독립인 원래 표본과 명시된 차분 이웃. 주소와 강수·침식 판을 구분한다. | 근경의 실제 정점 위치와 투영, 마스크 경계·층 순서·미세 법선의 기저 변환 |
| 삼축 투영·광학 | 한 표본 안에서 같은 투영 좌표·미분·방향으로 읽은 값 | 세 축 가중치, 방향에 따른 반사와 코트·투과, 현재 밉과 노출 |

- 페이지 요청은 필요한 원본 정수 주소에서 만든다. 한 셀의 이웃이 여러 페이지에 걸리면 해당 주소를 모두 요청한다. 정밀도를 보존하는 정수 또는 f32 저장을 사용한다. 필요한 형식이 없거나 주소가 비어 있으면 같은 난수와 기울기를 직접 계산한다. 결과를 굽고 임의 위치에서 늘리는 경로를 기본화하지 않는다.
- D08은 풀 색 변경 시 원래 [노이즈 호출 8곳](execution-analysis-surface.ko.md#surface)의 불변 격자 키가 모두 같아야 한다. 기존 `width/spacing`이 0.9와 0.45인 표본의 가중치 0과 0.84375를 유지한다. 카메라가 움직일 때 이전 색을 저장해 그대로 쓰면 이 검사를 통과할 수 없다.
- 동일 픽셀의 공통값을 다른 픽셀까지 확장하려면 좌표 의존 인수가 없거나 해당 묶음에서 상수임이 증명되어야 한다. `derives`, 암묵 밉·알파·아래층 참조는 분기 전에 필요한 이웃이 먼저 준비되어야 한다. 이웃을 보존할 수 없는 타일 경계에서는 원래 조각 프로그램으로 복귀한다. [WGSL 미분 규칙](https://www.w3.org/TR/WGSL/#derivatives)

<a id="fog"></a>
## 2. 문제 02 · 빈 매질 판정과 광원 입사를 분리한다

**결정** · 절두체를 나눈 3차원 격자에 밀도와 그림자 탐색의 보수적 범위를 먼저 둔다. 입사광도 같은 위치·방향·판에서 공유한다. 셀 중심 색을 모든 광선에 보간하는 방식은 얇은 빛줄기의 참조값을 대체할 수 없다.

| 연산 | 입력 → 출력 |
| --- | --- |
| `mediumBounds` | 타일·슬라이스의 월드 경계, 매질별 높이·밀도 상한과 필터 이웃 → `empty / occupied / unknown`. 여러 매질의 합이 확실히 0일 때만 `empty`다. |
| `shadowBounds` | [litBounds](../../../../packages/rendering/src/features/shadow/bounds.ts#L63)의 최종 그림자 지도 상한, 캐스케이드 겹침·편향·검색 반경 → `fullyLit / evaluate`. 경계·비유한 좌표·자료 누락은 `evaluate`다. |
| `incident` | 세계 좌표, 태양·대기·기상·차폐 판 → 직접 입사광. 고체 차폐가 없으면 고체 가시성만 1로 둔다. 구름의 투과와 대기 산란은 계속 읽는다. |
| `integrate` | 원래 광선·위상·간격·깊이와 유효 구간 → `volume.lightRaw, volume.reachRaw`. 기존 평활·복원·합성을 그대로 연결한다. |

1. [기존 광선](../../../../packages/rendering/src/features/fog/march.ts#L60)의 `divisor, steps, range`를 유지한다. 기본 3×3 블록의 깊이 선택과 4×4 오프셋을 유지한다. 새 판정용 격자는 원본 화면 16×16 타일당 깊이 32구간으로 시작한다. 구간 끝은 `range × ((k+1)/32)²`다. **판정 격자와 실제 광선 표본은 서로 다르다.** 블록이 여러 타일에 닿으면 모든 관련 구간을 포함한다.
2. 셀당 상태 비트 4 B와 보수적 밀도 상한 4 B의 첫 배치는 FHD 2,088,960 B, 4K 8,294,400 B다. 입사광은 실제 요청한 위치만 별도 페이지에 둔다. 여러 효과가 같은 입사광을 쓸 때 광원·차폐·매질의 입력 판과 위치를 함께 대조한다. 서로 다른 관찰 방향의 위상 함수와 광선별 투과율은 각자 적용한다.
3. 실제 광선의 종료 거리 `end`가 달라져도 원본의 `nearᵢ = end × (i/steps)²`, `farᵢ = end × ((i+1)/steps)²`와 오프셋을 쓴다. 빈 구간을 빼고 나머지를 재분배하지 않는다. `through`, `through × (1−exp(−σ·width))`, 누적 산란·평균 거리, 로그 인코딩과 상한을 원래 순서로 계산한다. FHD와 4K의 차이는 광선 수이며 기본 32단계를 줄이지 않는다.
4. 재투영한 셀은 후보일 뿐이다. 변환된 월드 영역의 포함 관계, 광원·밀도·차폐·날씨 판, 깊이 구간이 다시 확인된 범위만 채택한다. 입사광 보간과 시간축 공유는 원본 노드에서 상수 또는 같은 보간 기저의 정확한 복원이 증명된 경우에 사용한다. 그렇지 않으면 원래 표본을 계산한다. 추정 오차만 있는 후보는 격리된 강제 비교에 남기고 자동 경로에 넣지 않는다.
5. D20의 `riverAndMist`에 구름이 없어도 체적 그림자가 있다. 원래 `groundFog`만 쓴다면 높이 171m **초과**인 구간에서만 빈 매질로 판정한다. 정확히 171m, 한쪽 끝만 높은 셀, 다른 연기와 겹치는 경우에는 다시 평가한다. D01·04·19의 움직이는 구름과 얇은 차폐물도 별도로 검사한다.

<a id="lights"></a>
## 3. 문제 03 · 직사각형 광원 세 개의 공통 계산

[clusteredLights](../../../../packages/rendering/src/features/lighting/lights.ts#L110)에 타일 깊이와 소비자별 영향 부피를 교차한다. 현재 16×9×24 클러스터와 화면 16×16 픽셀 타일은 다른 격자다. 교차하는 셀의 비트 합집합을 쓰고 표현 범위를 넘는 광원은 [원래 검사](../../../../packages/rendering/src/features/lighting/lights.ts#L209)에 남긴다.

```text
surfaceAt(pixel) → normal, viewDir, materialClass, roughness, coat, transmission
basis(normal, viewDir, side) → tangentFrame
ltc(tangentFrame, roughness, model) → transform, amplitude
integrateRect(transform, corners, cutoff) → contribution
accumulate(in original order, visibility, contribution) → linear radiance
```

- `area_rectangle`와 `area_specular`에서 [같은 기저·같은 거칠기](../../../../packages/rendering/src/features/lighting/area.ts#L106)에 대한 LTC 변환과 진폭을 표본 안에서 한 번만 만든다. 해당 광원이 0개면 0회, 한 표본에서 같은 반사 모델 3개가 같은 변환을 요구하면 준비 1회, 기여 적분 3회가 기대값이다. 코트·뒷면·거칠기 차이는 다른 키다.
- 사각형의 모든 꼭짓점이 같은 쪽인 경우에만 해당 절단을 단순화한다. 광원의 각크기에 따른 기존 점광 근사와 혼합 비율, 지평선 교차·피하산란·투과·정면 기저 특이점은 그대로 계산한다. 광원 위치·면적·빛의 세기와 방향은 유지한다.
- 목록 압축은 원래 누적 순서를 보존한다. 기존 `(other + sum) × 0.002` 분기가 있으므로 합산 순서가 그림자 조회까지 바꾼다. D05의 `strip/key/edge`와 프로브 면, Rally 07의 코트와 유리를 같은 함수로 평가한다. 코드에서 사라진 호출, 실제 실행 횟수, GPU 비용은 각각 기록한다.

<a id="weather"></a>
## 4. 문제 05 · 하나의 구름에 여러 소비자가 반응한다

갤러리의 `skyLightingSchema`와 `cloudLayer`를 함께 옮긴다. `weatherHz?:number`는 0–120, 기본 0은 매 프레임, `domeHz?:number`는 0.1–120, 기본 8이다. [기존 shadowHz·shadowParts·environmentHz](../../../../packages/rendering/src/features/lighting/sky.ts#L41)는 유지한다. D01의 4/4/2 Hz와 shadowParts=4는 기상 지도/그림자/돔의 장면 설정으로 두고 직접·CPU 선택·GPU 선택·하이브리드에 똑같이 적용한다. 이 변경을 속도 개선으로 계상하지 않는다.

| 값 | 수요와 갱신 |
| --- | --- |
| 정적 원본 | [기상 난수](../../../../packages/rendering/src/features/cloud/weather.ts#L17)의 시드·격자·반복·정밀도만으로 결정된 영역은 한 번 만든다. |
| `cloud.map` | 기상 파라미터, [누적 이동](../../../../packages/rendering/src/features/cloud/host.ts#L34), 해당 시각의 월드 표본과 반복 셀을 비교한다. 정수 셀 이동은 겹친 원본 주소를 쓰고 새 띠만 요구할 수 있다. 소수 이동은 현재 위치의 필터와 보간을 다시 적용한다. 동일 위치 증명이 안 되면 동적 부분 전체를 계산한다. |
| `cloud.shadow / cloud.dome / lighting.environment` | 한 생산 주기에 포착한 `(weatherVersion, time, sun, transform, copy, next, mix)`를 분할 완료까지 고정한다. 동일한 조명 시점의 지표·수면·안개는 같은 투과율 복사본과 혼합 계수를 읽는다. 서로 다른 주기의 반사·하늘은 선언된 완료 시각과 보간을 보존한다. |
| `cloud.trace / picture` | [기존 stride 3 순환 표본](../../../../packages/rendering/src/features/cloud/view.ts#L41), 깊이·바람·지터와 뷰별 이전 결과를 읽는다. 컷·신규 노출·변위 불일치에서 부적합한 이력을 거부한다. 정지 카메라에서도 바람과 태양이 바뀌면 반응한다. |

D04의 요청 순서를 뒤집고 A만 컷한다. 같은 월드 셀의 생산은 한 번, 다른 반복 셀의 저장은 별도, B의 이력 초기화는 0회다. D08의 파고 조작은 대기 바람에 영향을 주지 않으므로 별도 바람 변경도 넣는다. [기존 도로 재생](execution-analysis-native.ko.md#road)의 풍향 변경 뒤 첫 반응 151/153/155/155는 그 선언에서 유지한다. 하늘을 직접 합성한 문서에서도 동일한 규칙을 적용한다.

<a id="passage"></a>
## 5. 문제 09 · Passage를 공용 깊이·표면·HDR에 연결한다

**선택** · `main a5979b3c`의 여행자와 차량·지형을 원본으로 둔다. `44408579`에서는 임베드·HUD·촬영 입력을 가져온다. 예전 도보 영상과 현재 스킨 변형을 같은 판으로 비교하지 않는다. [원래 최종 색](../../../../examples/passage/landscape.wgsl#L152)과 [셔터](../../../../examples/passage/shutter.wgsl#L1)를 별도 비교용으로 남긴다.

| 구분 | 새 연결 |
| --- | --- |
| 공용 선언 | `@everlight/rendering/features`에서 `opaqueLimit({id, fromStage, target}) → Feature`와 `boundedHit({…HitPass, limit, bounds, rayKind}) → Feature`를 제공한다. `fromStage`는 완료한 조기 불투명 단계, `target`은 중복 없는 R32F 읽기 자원이다. `limit`은 해당 ID, `bounds`는 기존 자원 읽기 목록, `rayKind`는 여기서 `camera`만 허용한다. 두 함수는 기존 `frame, opaqueHit, read, pass`와 다시 합성된다. |
| 깊이 복사 | 조기 깊이 쓰기가 끝나면 읽기 전용으로 샘플해 원본 크기 역깊이를 복사한다. 0은 상한 없음이다. FHD 7.91 / 4K 31.64 MiB다. 같은 패스에서 자기 깊이를 읽는 [금지 규칙](../../../../packages/rendering/src/features/frame/hit.ts#L26)은 유지한다. 지원 형식·예산이 없으면 상한 없이 직접 교차한다. 별도의 전 화면 다중 적중 버퍼를 기본 할당하지 않는다. |
| 공간 입력 | `(id, generation, currentBounds, previousBounds, program, surface)`을 메시와 같이 전달한다. 지형은 높이 최소·최대와 보간·변위 여유, 돌문과 바이크는 원래 로컬 경계와 변환을 쓴다. 사용자 거리 함수의 유효한 경계를 모르면 원래 범위다. |
| 히트 | 정규화한 카메라 광선 `r`에 대해 `z=t·dot(r,forward)`, `depth=near/z`다. 양의 내적과 유효한 깊이 d에만 `tMax=near/(d·dot(r,forward))`를 바깥으로 반올림해 적용한다. 경계·동률은 원래 비교 순서를 지킨다. `z<near`는 버린다. 반사·차폐·투명 광선의 상한은 각자의 기하로 계산한다. |
| 표면 | 조명 전의 `position, previousPosition, normal, basis, surfaceId, validity`에서 [공통 G-buffer](../../../../packages/rendering/src/features/frame/resources.ts#L17)를 채운다. 모델별 추가 입력은 표면 ID에 연결한다. `gbuffer.motion`은 지터를 뺀 현재 UV−이전 UV다. 가림 해제·새 인스턴스·관절 대응 단절은 반응성 마스크로 기록한다. |
| 조명과 출력 | 여행자·돌문·바이크·지형의 고유 수식은 예제 재질과 광학 함수로 유지한다. 공용 직접광·간접광·구름 투과·차폐·대기를 한 번씩 적용하고 선형 `scene.color`를 만든다. 수면·발자국·후류·제트·역광의 기여 시점과 원래 반응을 보존한다. 노출·숄더·비네트·그레인·페이드와 셔터는 원래 순서의 출력 기능에서 한 번만 쓴다. |

### 같은 함수를 두 곳에서 쓴다

1. [지형 탐색](../../../../examples/passage/landscape.wgsl#L1)의 원래 보폭과 근 찾기, [돌문](../../../../examples/passage/gate.wgsl#L84)·[차량](../../../../examples/passage/bike.wgsl#L144)의 현재 최단거리 조건을 유지한다. 구간을 건너뛸 때 다음 원래 표본과 교차 직전 부호를 복원할 수 없으면 원래 탐색으로 돌아간다. `boundedHit`는 [도로 표식](../../../../examples/rendering/graphics/scene.ts#L16)에서도 재사용한다.
2. [현재 figure](../../../../examples/passage/figure.ts#L63)는 이미 색이 들어 있다. 그 색을 기본색으로 다시 조명하지 않는다. 이전·현재 스킨 위치와 의복·바이저 물성을 조명 전에 분리한다. 원래 카메라·배경을 유지한 상태에서 옷·헬멧·접촉 그림자·탑승 순간을 대조한다. 시야별 이전 자세는 T6에서 공급한다.
3. 기존 `negative.a`는 주행 셔터용 노출 마스크다. `scene.reactive`와 분리해 차량 위를 번지지 않게 하고, 원래 셔터의 8개 탭·길이 제한과 장면 반응을 유지한다. 공용 모션 블러를 중복 합성하지 않는다. 2.32 원작과 16:9 실시간 촬영을 분리하고 같은 렌즈·입력끼리 비교한다.
4. 원작의 상대적인 광량 단위는 회색 기준면·태양·카메라 노출을 고정해 선형 단위로 환산한 공통 계수를 원본에 기록한다. 후보별 자동 노출 맞춤을 금지한다. 기존 화면과 공용 직접 경로가 [인수 조건](execution-acceptance.ko.md#quality)을 통과한 뒤에만 그 직접 경로를 비용 비교의 참조로 쓴다. 색과 형태가 달라지면 원인을 남기고 통합을 미완료로 판정한다.
