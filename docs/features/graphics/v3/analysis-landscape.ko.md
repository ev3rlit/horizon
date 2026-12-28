# Graphics v3 · 움직이는 지형과 원경의 빛을 잇는 방법

[전체 시스템 분석](analysis.ko.md) · [일곱 기술의 제안](proposal.ko.md#seven) · [목표 규모](evaluation.ko.md#scale) · [원본 해상도 평가](evaluation.ko.md#quality)

**01 Ultra 분석 범위**는 핵심 기술 4인 Geometry Clipmap과 추가 자료의 5·8번 분야 22개다. 64km 월드와 32km 조망은 [평가안](evaluation.ko.md#scale)의 가정이다. 아래에서 기존 경로는 현재 소스와 실행한 검사에 한정한다. 새 자료와 흐름은 02에서 비교할 설계 후보이며 이번 분석에서 엔진에 추가하지 않았다.

**먼저 분리할 것은 원본의 위치와 표현의 수명이다.** 같은 숲이 주 카메라의 원경이고 다른 카메라의 근경일 수 있다. 숲과 지면을 정하는 원본은 하나로 두고 각 뷰는 자기 위치에서 쓸 표본과 대표를 선택한다. 그늘을 드리우는 영역은 빛의 방향으로 따로 구한다. 이 세 가지를 한 창에 구우면 화면을 돌릴 때마다 원본을 다시 만들거나 다른 뷰의 지면과 그림자를 잃는다.

## 기존 장면에서 따라가 본 합성 경로

[해안 장면](../../../../examples/rendering/demos/coast.ts#L48)은 `inlet`으로 만든 높이를 읽어 `talus`로 바위를 배치한다. 대기 범위는 18km, 그림자 거리는 2,950m다. [공용 수면 장면](../../../../examples/rendering/water/stage.ts#L81)은 `render.define`에 지형·표면·빛·하늘·그림자·수면 기능을 합친다. 장면에서는 이 문서를 다시 입력으로 받아 일부를 바꾸고 복원 단계를 교체한다. 이 구조라면 지형 공급자와 그림자 표현을 바꿔도 노출이나 표면 조명을 복제할 이유가 없다.

| 기존 합성 단위 | 실제 입력과 소비자 | v3에서 보존할 경계 |
| --- | --- | --- |
| [지면](../../../../packages/rendering/src/features/terrain/window.ts#L229) | `planGround`가 원본과 고밀도 장의 차이를 만들고 `groundPublication`이 `terrain.heights`와 `ground.offset`을 함께 공개할 수 있는지 검사한다. | 접촉과 식생 배치는 원본을 읽는다. 렌더링용 계층을 공개할 때 두 입력의 공간·판·표본 위치를 함께 검증한다. |
| [필드 전송](../../../../packages/rendering/src/features/field/host.ts#L89) | `fieldHost`는 래스터를 읽고 변경 범위만 전송할 수 있다. 전송 완료 기록은 제출 후 갱신한다. | 원본 페이지와 뷰별 순환 버퍼의 세대를 구분한다. 요청, 실제 복사, 제출 성공을 별도로 센다. |
| [지형 선택](../../../../packages/rendering/src/features/terrain/host.ts#L187)과 [그리기](../../../../packages/rendering/src/features/terrain/draw.ts#L63) | CPU에서 패치 덮개를 고르고 `terrain.cull` 호스트 패스가 평면에 따라 보이는 패치와 간접 그리기 레코드를 쓴다. 셰이더가 인덱스로 높이를 복원한다. | 새 격자가 위치와 오차를 공급한다. 기존 정점 생성, 이음새 수렴, 표면·그림자의 동일 높이 읽기를 우선 재사용한다. 간접 레코드만으로 GPU 선별이 입증되지는 않는다. |
| [하늘과 표면](../../../../packages/rendering/src/features/atmosphere/index.ts#L32) | `lightingSlots`와 `skySlots`에 `atmosphere`를 연결한다. 표면 조명, 하늘, 구름과 원근감이 산란 결과를 읽는다. | 메시·복셀·대표 영상 모두 같은 공간에서 표면의 깊이와 복사휘도를 공급한다. 공기와 안개를 대표 영상에 미리 굽지 않는다. |
| [그림자](../../../../packages/rendering/src/features/terrain/index.ts#L284) | `cascadedShadows`와 같은 개수의 `terrainShadows`를 합성한다. [동적 지형 검사](../../../../packages/rendering/tests/terrain-window.test.ts#L410)는 `shadowHost({ changes: ['terrain.casters.changes'] })`에 변경 영역을 잇는다. | 이동·변형 전후에 가려졌을 수 있는 영역을 모두 전달한다. 정적인 예제의 `shadowHost()`만 복제하면 이 의존성이 빠진다. |

<a id="area-5"></a>
## 5. 대규모 월드 및 터레인

표의 ‘기존’은 해당 연산이 소스에 있다는 뜻이다. ‘부분’은 원리를 재사용할 수 있어도 필요한 범위나 수명 관리가 남은 경우다. ‘후보’는 아래 경로에 새로운 표현이나 정책을 도입할지 비교해야 하는 경우다. 시험 열은 추가로 요구할 검증이다.

| 번호 | 기술 | 현재 근거와 경계 | 도입할 합성 | 반례와 시험 |
| --- | --- | --- | --- | --- |
| 5.01 | Geometry Clipmap | 부분. [단일 세부 창](../../../../packages/rendering/src/features/terrain/window.ts#L135)과 [패치 계층](../../../../packages/rendering/src/features/terrain/levels.ts#L222)이 있다. | 격자별 원점·간격·유효 영역을 산출하고 새 띠를 채운 뒤 패치에 연결한다. | 음수 좌표를 대각선으로 건너며 모서리 중복, 경계 틈, 접촉 높이를 전량 재산출과 비교한다. |
| 5.02 | Texture Clipmap | 부분. [래스터 재사용](../../../../packages/rendering/src/features/field/raster.ts#L216)은 변경 이력을 읽지만 다단 순환 주소를 주지 않는다. | 높이·수분·재질의 각 간격에 동일한 월드 격자를 쓰고 자료별 필터 폭만큼 주변을 읽는다. | 슬롯이 양 축에서 되감길 때 경계 양쪽의 값과 미분을 연속 배열과 대조한다. |
| 5.03 | Virtual Texturing | 후보. [장면 텍스처](../../../../packages/rendering/src/scene/pack.ts#L615)는 레이어와 밉을 전송한다. 원격 타일의 주소 변환과 별개다. | 논리 타일과 밉을 물리 슬롯으로 매핑하고 부족한 타일은 완성된 상위 밉으로 읽는다. | 경사진 표면에서 한쪽 타일만 지연해 필터 누출, 부모 밉 사용 면적과 지속 시간을 잰다. |
| 5.04 | Sparse Virtual Texturing | 후보. [필드의 부분 쓰기](../../../../packages/rendering/src/features/field/host.ts#L89)로 전체 텍스처 할당이 줄지는 않는다. | 제한된 아틀라스와 상주 표를 사용한다. 두 API 모두 타일 단위 물리 희소 할당 없이 실행할 경로를 둔다. | 슬롯 퇴출 뒤 이전 세대의 응답을 도착시킨다. 잘못 읽은 타일 수와 예약·상주 바이트를 따로 검산한다. |
| 5.05 | Geometry Streaming | 기존. [가상 메시](../../../../packages/rendering/src/virtual/world.ts#L66)의 [페이지 선택](../../../../packages/rendering/src/virtual/selection.ts#L66)은 자식이 다 준비될 때까지 부모를 유지한다. | 공간 노드가 필요로 하는 자산만 넘기고 같은 메시 페이지의 여러 뷰 요청을 합친다. | 마지막 자식 하나를 늦춰 중복·누락과 대표 유지 시간을 확인한다. 같은 메시를 다수 배치해 요청 중복을 센다. |
| 5.06 | Spatial Hierarchical Streaming | 부분. [선택기](../../../../packages/rendering/src/virtual/selection.ts#L54)는 전달받은 인스턴스를 순회한다. | 영역의 경계·원본 수·오차·대표를 먼저 순회한다. 선택된 잎에서만 배치와 메시 페이지를 펼친다. | 반대 방향의 뷰 두 개를 켜고 원본 총수, 방문 노드, 펼친 배치, 각 뷰의 화면 기여를 나눠 센다. |
| 5.07 | Camera-relative Rendering | 기존. [카메라](../../../../packages/rendering/src/scene/camera.ts#L179)와 [셰이더 뷰](../../../../packages/rendering/src/shader/view.ts#L33)가 1,024m 셀과 로컬 위치를 나눈다. | 현재와 이전 표본을 같은 기준으로 변환한다. 표면 해시와 배치 ID는 월드 격자에서 만든다. | 셀 경계를 왕복하며 고정 물체의 재투영, 표면 무늬와 절두체 판정을 고정밀 기준에 비교한다. |
| 5.08 | Floating Origin | 후보. [이전 좌표 복원](../../../../packages/rendering/tests/scene-camera.test.ts#L110)은 렌더링 범위다. 시뮬레이션 원점 이동의 증거는 아니다. | 우선 절대 셀과 상대 뷰를 유지한다. 물리 정밀도 문제가 확인된 공간만 원점 변환과 이전 변환을 같은 틱에 공개한다. | 한 뷰만 멀어져도 다른 뷰·접촉·속도·이벤트·편집 ID가 바뀌지 않는지 확인한다. |
| 5.09 | Stochastic Texture Tiling | 후보. [재질 연산](../../../../packages/rendering/src/features/material/operation.ts#L32)과 [투영 지형](../../../../packages/rendering/src/features/terrain/projected.ts#L10)이 삽입점이다. | 월드 셀과 시드로 좌표 변환을 정한다. 가중치를 정규화하고 미분과 법선도 같은 좌표계로 회전한다. | 반복 주기와 경계 대비, 먼 밉의 평균 밝기, 카메라 이동 중 무늬의 미끄러짐을 잰다. |
| 5.10 | Texture Bombing | 후보. [산포](../../../../packages/rendering/src/features/scatter.ts#L68)는 이웃 범위와 소유 셀을 나눌 수 있다. | 희소한 얼룩·낙엽은 셀별 도장 위치, 크기, 우선순위를 선언한다. 큰 도장이 걸친 이웃도 읽고 같은 도장은 한 번만 합친다. | 네 타일의 꼭짓점에서 순서를 바꾸고 먼 거리의 총 면적과 겹침 결과를 검산한다. |
| 5.11 | Distance-based Material Blending | 부분. [재질 층](../../../../packages/rendering/src/features/material/surface.ts#L378)과 [투영 필터](../../../../packages/rendering/src/features/terrain/projected.ts#L10)가 있다. | 화면 표본이 덮는 실제 면적으로 상세 무늬와 통계 재질의 비율을 정한다. 평균색·거칠기·법선 분산을 함께 넘긴다. | 같은 거리에서 화각과 FHD·4K를 바꿔 밉 경계 반짝임과 반사광 에너지 변화를 비교한다. |
| 5.12 | Procedural Vegetation Distribution | 기존. [규칙과 배치](../../../../packages/rendering/src/features/scatter.ts#L37)가 시드·경사·수분·밀도·최소 간격을 받는다. | 원본 높이와 수분으로 셀별 배치를 생성하고 ID, 편집, 상위 피복 통계와 연결한다. | 같은 영역을 다르게 자르고 생성 순서를 뒤집는다. 경계의 실제 ID 집합과 최소 간격을 비교한다. |

### 단일 창이 허용하는 범위

일반 [지형 선언](../../../../packages/rendering/src/features/terrain/index.ts#L49)은 축마다 최대 8,193개 표본을 받는다. 한 변 64,000m를 그렇게 한 장으로 채워도 표본 간격은 7.8125m다. 이 상한은 일반 지형 입력에만 해당한다. [스칼라 필드](../../../../packages/engine/src/field/scalar.ts#L16)는 값 배열 전체가 65,536개까지라서 같은 거대 배열을 그대로 `planGround`에 넣을 수 없다.

[세부 창](../../../../packages/rendering/src/features/terrain/window.ts#L67)은 한 축에 짝수 2~254셀을 받는다. 간격은 기저의 1/2~1/64 중 2의 거듭제곱으로 나눠야 한다. `protectedRadiusM + edgeCells × stepM < cells × stepM / 2`여야 하며 같은 공간의 정사각 셀, 선형 보간, 가장자리 고정, 기저 안쪽 정렬이 필요하다. 해안의 세제곱 보간 지면을 그대로 끼우면 이 전제가 깨진다. 접촉·배치·그림자의 보간을 함께 맞추고 기존 해안선을 별도로 비교해야 한다.

[현재의 계산](../../../../packages/rendering/src/features/terrain/window.ts#L250)은 세부 표본 전체에 대해 기저를 읽고 차이를 구한다. 254셀 창은 255² = 65,025개다. 영구 보관할 원본 표본과 매번 달라지는 경계 감쇠를 분리하면 한 칸 이동할 때 255개, 대각선 한 칸이면 509개가 새로 들어온다. 이 수치는 고정된 원본의 **새 표본 수**다. 필터 주변부, 전송 정렬, 편집과 경계 재계산 비용은 따로 추가된다.

### 선언은 언제 다시 컴파일해야 하는가

현행 [`groundDocument`](../../../../packages/rendering/src/features/terrain/index.ts#L246)는 지형, 세부 래스터의 크기·정밀도, `terrain.detail`의 단위·값 범위를 합성해 다시 문서를 돌려준다. [문서 동등성 검사](../../../../packages/rendering/tests/terrain-window.test.ts#L83)는 `moveGroundWindow`로 좌표와 판을 바꿔도 문서가 같음을 검증한다. 여기에 다단 격자를 추가할 때도 다음 경계를 유지할 수 있다.

- **선언에 넣을 값**은 공간과 단위, 수준 수, 수준별 용량·간격, 보간 정책, 최대 변위와 보호 반경이다. 이 값에서 자원 배치와 필요한 입력을 결정한다. 새 수준의 출력을 부모의 입력으로 다시 합성할 수 있어야 한다.
- **실행에 넣을 값**은 뷰, 현재 및 이전 원점, 요청 범위와 판, 준비된 슬롯, 유효 영역이다. 원점이 한 칸 움직일 때 기존 문서와 그리드 인덱스를 재사용한다. 이동 자체로 셰이더를 다시 만들지 않는다.
- **실행 결과로 남길 값**은 선택된 패치와 지면 공개 판, 실제로 쓴 영역, 부모를 대신 쓴 이유와 시간, 캐스터 변경 영역이다. 복사와 제출은 호스트가 맡는다. 같은 입력으로 선택을 다시 계산할 수 있도록 준비된 자료의 판도 남긴다.

### 합성 후보와 갱신 순서

아래는 선언에서 실행 계획을 만드는 순수 연산의 입출력이다. 새 공개 함수명은 02에서 결정한다.

1. **원본을 분할한다.** 공간·단위·판·월드 원점과 표본 간격으로 타일을 구분한다. 지면 최소·최대, 근사 오차, 수분, 수종별 피복을 자식에서 부모로 합친다. 높이 하나로 표현할 수 없는 다리 밑과 돌출 절벽은 메시 경로에 남긴다.
2. **뷰의 수요를 구한다.** 각 수준에서 간격은 `s₀ × 2^l`이다. [기존 정렬](../../../../packages/rendering/src/features/terrain/window.ts#L44)처럼 격자선의 반올림 오차를 처리한 뒤 내림한다. 음수에서도 물리 슬롯은 `((i % N) + N) % N`으로 잡는다. 영역이 같은 두 뷰는 원본 페이지를 공유하고 멀리 떨어진 두 뷰는 독립된 창을 갖는다.
3. **차이만 준비한다.** 표본 변위가 `dx, dz`이면 새 표본 수는 `N² − max(0, N − |dx|) × max(0, N − |dz|)`이다. 새 띠와 원본 편집 영역의 합집합에 필터 반경을 더하고 순환 경계에서 직사각형을 나눈다. 한 축이 창 너비 이상 이동하면 상위 격자부터 다시 준비한다. [래스터 이력](../../../../packages/rendering/src/features/field/raster.ts#L216)이 끊기면 재사용한 것으로 세지 않는다.
4. **유효한 묶음만 공개한다.** 기저와 세부 높이, 오차 상한, 읽을 영역과 물리 슬롯 세대가 맞아야 교체한다. 이전 뷰가 읽는 슬롯은 제출 완료까지 보존한다. 늦게 도착한 다른 좌표·판의 응답을 버리고, 같은 위치의 완성된 부모가 없으면 준비 실패로 기록한다. 새 지점에 이전 지점의 높이를 붙이지 않는다.
5. **덮개를 고르고 출력한다.** 상위와 하위가 겹치는 띠에서 같은 위치의 부모 높이로 수렴시킨다. 전환 중에도 표면 소유권은 한 곳에 둔다. 보호 영역의 실제 접촉 오차는 정점 높이뿐 아니라 렌더링된 삼각형의 보간 결과로 잰다. [기존 1mm 접촉 검사](../../../../packages/rendering/tests/terrain-window.test.ts#L256)의 범위는 해당 입력에 한정된다.
6. **변경을 전파한다.** 높이 편집은 법선·산포가 읽는 이웃과 상위 오차를 바꾼다. 이동 전후의 그림자 영역과 해당 픽셀의 시간 이력도 갱신한다. 카메라 이동만 있을 때 원본 배치와 편집 현황은 재생성하지 않는다.

[현재 지형 상태](../../../../packages/rendering/src/features/terrain/host.ts#L54)는 월드에 기저와 세부 래스터 한 쌍을 보관하고 패치와 읽은 판은 뷰에서 추적한다. 한 창을 두 카메라에서 읽는 검사와 두 창을 동시에 유지하는 검사를 구분해야 한다. 근경 창을 단순히 월드 상태에 덮어쓰면 두 번째 카메라가 첫 번째 카메라의 자료를 밀어낸다. 공유 대상은 변경 불가능한 원본 페이지로 한정하고 뷰별 원점, 대응표, 이력과 마지막 제출 판을 분리하는 편이 안전하다.

### 산포를 실제로 나눠 본 결과

[후보 격자](../../../../packages/rendering/src/features/scatter.ts#L68)는 이웃을 포함해 262,144셀과 8,388,608회 방문을 각각 제한한다. 소유권은 최소 경계를 포함하고 최대 경계를 제외한다. 규칙 판도 [생성 ID](../../../../packages/rendering/src/features/scatter.ts#L195)에 들어가므로 이동하는 객체나 판이 바뀌어도 남아야 하는 사용자 편집에는 별도 대응이 필요하다.

Node 24.18.0에서 같은 평지 `[0,128) × [0,128)`m를 호출 단위만 바꾸어 읽었다. 128m 한 번은 끝점 후보까지 513²개여서 실패했다. 64m 네 번과 32m 열여섯 번은 각각 **262,144개 배치, 262,144개 고유 ID**를 반환했다. 두 집합의 크기와 모든 ID도 일치했다. 위치·방향의 수치 오차, 동적 편집, 1억 개 배치의 실시간 성능은 이 실험에서 측정하지 않았다.

<details>
<summary>산포 실험 재현 방법</summary>

저장소 루트에서 Node 24.18.0으로 실행한다.

```sh
cd packages/rendering
node --import tsx --input-type=module <<'JS'
import { compileScatter } from './src/features/scatter.ts'
const rule = compileScatter({ id: 'palm', revision: 1, mesh: 'leaf', surface: 'leaf', spacing: 0.25, seed: 16 }).value
const sources = { ground: { height: () => 0, normal: () => [0, 1, 0] } }
let reference
for (const n of [128, 64, 32]) {
  const ids = new Set()
  let raw = 0
  for (let x = 0; x < 128; x += n) for (let z = 0; z < 128; z += n) {
    const r = rule.place({ minX: x, maxX: x+n, minZ: z, maxZ: z+n }, sources)
    if (!r.ok) { console.log(n, r.error.code, r.error.context); continue }
    for (const item of r.value) ids.add(item.id)
    raw += r.value.length
  }
  console.log({ n, raw, unique: ids.size })
  if (n === 64) reference = ids
  if (n === 32) console.log(reference.size === ids.size && [...ids].every(id => reference.has(id)))
}
JS
```

</details>

<a id="area-8"></a>
## 8. 원경 및 대기 표현

| 번호 | 기술 | 현재 근거와 경계 | 도입할 합성 | 반례와 시험 |
| --- | --- | --- | --- | --- |
| 8.01 | Atmospheric Scattering | 기존. [대기 기능](../../../../packages/rendering/src/features/atmosphere/index.ts#L106)은 매질의 표와 주기적으로 만드는 하늘을 분리한다. | 매질과 태양 상태를 선언하고 같은 판의 하늘·태양광·환경광을 지면과 대표가 함께 읽는다. | 시각 고정, 태양 이동, 매질 교체에서 갱신 횟수와 하늘·지표 광량의 시간차를 잰다. |
| 8.02 | Rayleigh Scattering | 기존. [기체 밀도와 위상](../../../../packages/rendering/src/features/atmosphere/air.ts#L54)은 높이와 파장별 계수를 받는다. | 모든 창에서 공통 해발 기준과 RGB 계수를 사용한다. 뷰의 로컬 높이를 해발 고도로 쓰지 않는다. | 같은 고도에서 원점만 옮긴 뒤 색을 비교하고 기체 계수를 0으로 바꿔 기여를 분리한다. |
| 8.03 | Mie Scattering | 기존. [입자 산란·흡수·전방성](../../../../packages/rendering/src/features/atmosphere/index.ts#L47)이 분리돼 있다. | 넓은 영역의 입자층과 국소 안개의 농도 소유권을 나눠 중복 소광을 막는다. | 역광과 순광에서 태양 주위 밝기와 먼 능선의 대비를 같은 노출로 대조한다. |
| 8.04 | Aerial Perspective | 기존. [원근감 표](../../../../packages/rendering/src/features/atmosphere/aerial.ts#L75)와 [깊이 합성](../../../../packages/rendering/src/features/atmosphere/composite.ts#L38)이 있다. | 대표의 실제 표면까지 거리로 산란광과 투과율을 얻는다. 깊이가 비어 있는 하늘은 별도 경로를 유지한다. | 같은 깊이의 메시·대표 영상을 교체해 안개 경계와 이중 감쇠를 확인한다. 범위 밖 표식도 비교한다. |
| 8.05 | Volumetric Fog | 기존. [광선 적분](../../../../packages/rendering/src/features/fog/march.ts#L12)은 기본 32단계, 4km, 축별 1/3 크기의 보조 격자를 쓴다. | 동일 광원·구름·그림자를 공급하고 표본 정책을 고정한다. 전 해상도 대조군에는 `divisor: 1`을 선언한다. | 산등성이가 드러날 때 잔상과 빛샘을 측정하고 4km 밖의 대기 기여와 분리한다. |
| 8.06 | Height Fog | 기존. [지면 안개](../../../../packages/rendering/src/features/fog/ground.ts#L49)는 `terrain.height`와 `fog.amount`를 읽는다. | 뷰별 지면이 교체될 때 안개 기준 높이와 농도장이 같은 위치와 판을 읽게 한다. | 급경사와 골짜기의 경계 이동 전후 높이·광학 두께를 고정된 월드 지점에서 비교한다. |
| 8.07 | Hierarchical Shadow LOD | 부분. [캐스터](../../../../packages/rendering/src/features/shadow/casters.ts#L151)와 [그림자 갱신](../../../../packages/rendering/src/features/shadow/host.ts#L381)이 있다. | 빛 공간에서 받는 면과 투영 오차로 별도의 대표를 고른다. 대표는 실루엣과 투과 면적을 보존한다. | 낮은 해에서 화면 밖 나무가 화면 안 모래에 드리운 그림자를 원본과 비교한다. |
| 8.08 | Cascaded Shadow Maps | 기존. [태양 그림자 선언](../../../../packages/rendering/src/features/shadow/cascaded.ts#L29)은 1~6단이며 `distance`와 `reach`의 상한이 각각 20km다. | 근경은 현행 캐스케이드와 변경 영역을 쓴다. 더 먼 수광 영역은 별도 대표와 경계에서 합친다. | 마지막 경계, 해가 낮은 지점, 20~32km 구간에서 그림자의 유무·농도·갱신 지연을 분리한다. |
| 8.09 | Virtual Shadow Maps | 후보. [국소광 타일](../../../../packages/rendering/src/features/shadow/tiles.ts#L73)은 태양의 가상 주소·요청·상주 체계와 다르다. | 수광 영역으로 필요한 광원 페이지를 찾고 캐스터 변경으로 무효화한다. 완전한 부모나 기존 그림자로 연결한다. | 페이지 부족과 급회전에서 흰 구멍·오래된 그늘·페이지 재사용량을 현행 캐스케이드와 비교한다. |
| 8.10 | Distance Field Shadows | 후보. [기존 그림자 소비 지점](../../../../packages/rendering/src/features/shadow/mask.ts)은 거리장 생성·오차 자료를 제공하지 않는다. | 정적이고 두께가 충분한 물체에 한해 거리장과 보수적 오차를 준비한다. 얇은 잎과 이동체는 기존 경로를 유지한다. | 얇은 가지, 빈 아치, 비균일 배율, 낮은 태양에서 빛샘과 과도한 가림을 원본 깊이와 비교한다. |

### 원경에서 한 번만 계산해야 하는 것

[대기](../../../../packages/rendering/src/features/atmosphere/index.ts#L202)는 하늘을 기본 초당 8회, 네 부분으로 나누고 중간 결과를 보간한다. 지표의 기본 원근감 범위는 128km다. 해안 장면의 18km 설정과 지면 안개의 4km 적분은 서로 다른 범위다. 32km 시험에서는 지면에서 가장 먼 표식까지의 실제 광선 길이로 필요한 범위를 확인한다. 범위를 늘리면 [고정 크기 표](../../../../packages/rendering/src/features/atmosphere/air.ts#L19)의 거리별 표본 간격도 확인해야 한다.

[불투명 표면의 합성](../../../../packages/rendering/src/features/atmosphere/composite.ts#L38)을 풀어 쓰면 `L = L_fog + T_fog × (L_air + T_air × L_surface)`이다. 대표에 이미 안개가 적용돼 있으면 거리가 한 번 더 반영된다. 대표에는 표면의 속성과 깊이를 남기고 대기 합성을 같은 단계에서 한 번 수행한다. 성긴 수관 뒤로 하늘이 보이는 경우에는 피복과 배경의 기여를 분리한다. 부분적으로 비는 픽셀을 전부 앞면 깊이로 처리하면 숲이 짙은 판처럼 보인다.

그림자의 `distance`는 카메라에서 수광 범위가 끝나는 거리이고 `reach`는 태양 쪽 캐스터 깊이가 정확한 범위다. 둘을 더해 40km로 볼 수 없다. 먼저 고정된 광원에서 지역별 원경 대표의 가림과 현행 캐스케이드를 비교한다. 동적 편집으로 다시 그리는 면적이 크면 가상 페이지를, 고정된 큰 암벽의 장거리 가림이 주비용이면 거리장을 비교한다. 어느 쪽도 일곱 기술의 공통 선행 조건으로 두지 않는다.

## 두 API에서 원본 해상도를 지키는 조건

- **선택 오차**는 [현재 호스트](../../../../packages/rendering/src/features/terrain/host.ts#L187)의 `2 × tan(fov / 2) / renderSize[1]`을 따른다. 같은 화각에서 4K의 값은 FHD의 절반이다. 같은 픽셀 허용 오차에서 필요한 패치 수를 따로 잰다. `native` 정책은 첫 선택이 한도를 넘으면 `terrainPatches`로 거부한다. 이때 임의로 허용 오차를 늘리거나 원경을 지우지 않는다. 직교 카메라는 현행 선택기가 거부하므로 그림자용 직교 투영을 여기에 넣지 않는다.
- **작업 위치**는 WebGPU와 WebGL 2 모두 기존 호스트의 선택·가시 목록을 비교 기준으로 삼는다. WebGPU에서 영역 선별과 압축을 GPU로 옮기는 후보는 같은 입력에 대한 보수적 가시 집합과 비교한다. WebGL 2에서는 CPU의 영역별 선별과 인스턴스 묶음, 일반 텍스처의 대응표로 같은 소유권을 지킨다. 백엔드 한도가 모자라면 해당 조합의 실패를 명시한다.
- **화면과 비용**은 API별 1920×1080, 3840×2160에서 색·깊이·모션·복원·출력의 실제 크기를 각각 기록한다. 안개 적분, 그림자 지도와 대기 표 크기도 별도로 고정한다. `render.terrain.pixelError`, `render.terrain.patches`, `render.terrain.drawn.*`에 [필드 전송·재사용 표본 수](../../../../packages/rendering/src/features/field/host.ts#L89)를 붙인다. 표본 수를 GPU 바이트나 실행 시간으로 해석하지 않는다.
- **관측 누락**을 막기 위해 정지, 한 칸 이동, 급회전, 순간 이동, 먼 두 뷰, 보이지 않는 캐스터 편집을 따로 재생한다. 주 화면의 원본 고유 ID와 대표의 피복을 분리한다. 반사·그림자에서만 쓰인 배치가 [직접 보이는 메시 수](evaluation.ko.md#scale)에 섞이지 않게 한다. 표시할 수 없는 새 영역의 부모 대체 시간과 해상도별 실패도 남긴다.

## 이번에 확인한 범위

Node 24.18.0에서 다음 기존 검사 9개 파일의 **84건이 통과**했다. [창 이동과 늦은 공개](../../../../packages/rendering/tests/terrain-window.test.ts#L191), [필드 변경 이력](../../../../packages/rendering/tests/field.test.ts#L465), [먼 좌표](../../../../packages/rendering/tests/scene-camera.test.ts#L110), [캐스터 경계](../../../../packages/rendering/tests/shadow-cascades.test.ts#L147), [그림자 재사용](../../../../packages/rendering/tests/shadow-host.test.ts#L44) 등을 포함한다.

```sh
cd packages/rendering
node --import tsx --test --test-isolation=none --test-reporter=spec \
  tests/terrain-window.test.ts tests/terrain.test.ts tests/scatter.test.ts \
  tests/field.test.ts tests/atmosphere.test.ts tests/scene-camera.test.ts \
  tests/shadow-cascades.test.ts tests/shadow-host.test.ts \
  tests/graphics-final-frame-ground-grid.test.ts
```

검사 결과는 기존 CPU 계산과 테스트 장치에서의 동작에 관한 것이다. 다단 클립맵, 동시 독립 창, 원경 그림자의 새 표현, 목표 배치 규모와 두 API의 실제 GPU 화면·성능은 검증 전이다.
