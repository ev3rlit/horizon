# Graphics v2 01 Ultra · 표면·빛·대기에서 다시 쓸 수 있는 계산

[전체 분석](execution-analysis.ko.md) · [문제 01·02·03·05·06](execution-proposal.ko.md#problems) · [화질 대조](execution-validation.ko.md#native)

**표면은 원본 격자까지, 광원은 같은 표본의 반사 변환까지 공유할 수 있다.** 안개에서는 그림자 탐색을 생략해도 되는 곳부터 판별할 수 있다. 이 경계는 서로 다르다. T4가 식마다 필요한 입력을 노출하면 T1은 변경을 전파하고 T2는 소비자가 필요한 영역을 구한다. T3는 유효한 값을 공급하고 T5는 누락된 곳을 평가한다. 이 절차의 채택 여부는 T7로 저장·조회 비용과 직접 계산 비용까지 비교한 뒤 판정한다.

## 1. 데모의 실제 입력부터 구분한다

공용 소스 링크는 `main`의 `a5979b3c` 기준이다. 아래 데모 경로는 `44408579:examples/rendering/demos/` 밑이다. 두 판의 `features/{material,terrain,fog,shadow,cloud,lighting}`와 `examples/rendering/water`를 비교하면 차이는 `cloud/layer.ts`와 `lighting/sky.ts`에 있다. 마지막 절에 재현 절차를 적었다.

| 장면과 호출 위치 | 실제로 합성하는 기능 | 비용 비교에서 분리할 변수 |
| --- | --- | --- |
| D01 · `studio/coast.ts:202–215`, `scene.ts:24–35,79–100` | `frame.geometry`가 있는 구름 경로에서 `skyLighting`에 기상 4Hz·그림자 4Hz·돔 2Hz, 그림자 4분할과 대기 누적 옵션을 준다. | 가상화 활성 여부가 하늘 갱신 설정까지 바꾼다. 형상 실행 방식만 바꿀 때에는 이 입력들도 고정해야 한다. |
| D04 · `light.ts:110–135` | 같은 환경에서 카메라 두 개를 사용한다. B의 화각, 바람 방향, 제출 순서, 거부와 갱신 예산을 바꿀 수 있다. | 같은 시각에서 A와 B의 월드 요청 교집합, 각자의 깊이·투영·이력과 실패를 구분한다. |
| D19·D20 · `expedition/index.ts:167–192`, `expedition/waterline.ts:42–47` | D19는 구름이 있는 `skyLighting`과 `river`를 쓴다. D20은 `riverAndMist`에 `groundFog`와 `mediumMarch`를 직접 실어 `scene.ts:53`에서 추가한다. | D20에는 구름 없이도 체적 그림자가 있다. `mode.fog`만 조사하면 이 호출을 놓친다. 두 장면의 강은 시간과 픽셀 폭을 읽는 별도 `material_surface`다. |
| D08 · `coast.ts:57–123,142–152` | `shoreInput(false)`에 지형·물·기상을 지정해 [수면 장면](../../../../examples/rendering/water/stage.ts#L81)을 만든다. `glacialShelf`에서 거울을 교체하고 `temporalResolve`를 넣는다. [구름 네 기능](../../../../examples/rendering/water/shore.ts#L14)을 직접 합친다. | 파고 조작은 바람파·너울·포말을 바꾼다. `weather.wind`는 [6, 0, 3]으로 유지된다. 대기 바람 변경은 별도 입력을 써야 한다. |
| D05 · `light.ts:349–407`, `scene.ts:79` | `strip`·`key`·`edge` 직사각형 광원, 프로브와 `clusteredLights()`를 쓴다. | 직사광과 프로브 갱신 비용을 분리한다. 세 면광원의 크기, 방향, 거리와 광도를 유지한다. |

[main의 skyLightingSchema](../../../../packages/rendering/src/features/lighting/sky.ts#L12)는 `weatherHz`와 `domeHz`를 받지 않는다. D01의 옵션 그대로 호출하면 `render.unknownParameter`가 나온다. 통합할 때 갤러리의 스키마와 기능 전개를 함께 연결하고, D08처럼 개별 기능을 합성한 결과에도 같은 분석을 적용해야 한다.

<a id="surface"></a>
## 2. 문제 01·06 · T4가 재질을 언제 나눌 수 있는가

`inlet/ground.ts:14–116`의 `ground(lush)`는 `point.world → field.fbm/ridged/cells → surface.of → surface.layers → defineMaterial → terrainMaterial` 순이다. [terrainMaterial](../../../../packages/rendering/src/features/terrain/index.ts#L282)은 그리기 집합을 바꾼다. [terrain.draw](../../../../packages/rendering/src/features/terrain/draw.ts#L283)의 조각 셰이더는 경사, 위치, dx·dy와 표본 폭으로 `material_surface`를 호출해 색·법선·물성·모션을 기록한다. 지연 조명 단계에서 지형의 이 계산은 이미 끝났다.

**재현 결과** · 건조와 초지의 생성 모듈 ID는 각각 `estuary.surface.0fmntvyl`과 `estuary.surface.0jecz2ju`다. 달라진 것은 풀 색상 상수 세 줄이다. 둘 다 `noise_fractal` 호출 8곳 중 7곳이 층 분기 앞에 있다. 분기 전 옥타브 상한은 4+8+8+5+6+6+6 = 43, 눈까지 포함하면 50이다. 자갈의 셀 탐색은 별도다. 실제 격자 조회 횟수는 표본 폭과 마스크에 따라 달라진다. 이 조작은 국소 강수나 젖은 모래의 갱신을 검증하지 않는다.

[Node](../../../../packages/rendering/src/features/material/node.ts#L12)는 결과 종류, 입력, 식 문자열, 모듈·유니폼, 미분과 역할을 가진다. [print](../../../../packages/rendering/src/features/material/node.ts#L142)는 현재 범위와 바깥 범위의 같은 식을 재사용하고, 미분을 분기 앞으로 꺼내며 윗층을 마스크가 양수일 때만 계산한다. [defineMaterial](../../../../packages/rendering/src/features/material/define.ts#L17)은 이 시점에 함수 본문과 모듈을 만든다. 출력 모듈의 해시만 비교하면 색 세 줄의 변경으로 격자 전체가 다른 것으로 보인다.

### 원본에서 실행 계획까지 연결하는 방법

1. `print`로 넘기기 전에 기존 노드와 인수 순서를 따라 표를 만든다. 행은 `원본 호출 경로, 결과 종류, 연산과 판, 입력 행, 좌표·단위, 읽는 슬롯과 판, 미분·분기·효과, 정밀도`를 가진다. 기존 내장 함수가 제공하는 정보를 쓴다. 의미를 모르는 사용자 WGSL은 직접 평가한다. 최종 문자열을 역해석해 효과가 없다고 추측하지 않는다.
2. 같은 수식·인수·슬롯 구현·표본·실행 범위이면 기존 공통식 제거를 확장한다. 상수는 장치와 동일한 반올림·정의역을 증명할 때 접는다. `surface.below()`는 실제 아랫층을 치환한 뒤 비교한다. [절차 재질의 호출 원본](../../procedural-material/contract.ko.md#L53)은 출처와 편집 관계에 쓰고 캐시 주소·실행 이력은 별도 실행 계획에 둔다.
3. [격자 난수](../../../../packages/rendering/src/features/material/shaders/noise.ts#L36)는 정수 격자 좌표와 유효 시드로 결정된다. T3 키는 생성식 판·격자계·정수 페이지·시드·포맷·장치 세대를 구분한다. 옥타브와 인스턴스 시드, [simplex의 비스듬한 격자](../../../../packages/rendering/src/features/material/shaders/noise.ts#L94)를 반영한 실제 꼭짓점 주소를 쓴다. 음수 좌표와 월드 셀 경계도 같은 주소 규칙을 따른다.
4. T2의 지형 범위로 후보 페이지를 찾고 왜곡·이웃 꼭짓점을 포함한다. 왜곡 상한을 모르면 접근한 실제 주소를 확인하고 누락 시 원래 함수로 즉시 계산한다. 모든 3차원 옥타브를 미리 저장하면 재사용이 드문 미세 격자에서 메모리와 대역폭이 급증한다. T5는 재사용이 높은 옥타브의 저장·조회와 직접 해시를 같은 입력으로 비교한다.
5. [표본 폭](../../../../packages/rendering/src/features/material/shaders/field.ts#L18)은 카메라 픽셀 각도, 거리와 투영 면적에 의존한다. [좌표 왜곡](../../../../packages/rendering/src/features/material/shaders/field.ts#L216)은 위치와 기저 양쪽을 바꾼다. [옥타브 필터](../../../../packages/rendering/src/features/material/shaders/noise.ts#L149)의 가중치, 가려진 능선의 평균, 사라진 경사 분산을 원래 표본에서 계산하고 [최종 거칠기](../../../../packages/rendering/src/features/material/shaders/matter.ts#L172)에 전달한다.

**반례** · `width/spacing`이 0.9에서 0.45로 바뀌면 [표시 가중치](../../../../packages/rendering/src/features/material/shaders/noise.ts#L111)는 0에서 0.84375로 바뀐다. 같은 월드 위치에서도 FHD에서 사라진 결이 4K에서 되살아날 수 있다. 저장해 둔 최종 높이·법선·거칠기를 두 뷰가 무조건 공유하면 틀린다. 반대로 풀 색상만 바꾼 경우 암석 격자와 셀 난수는 다시 만들 이유가 없다.

<a id="volume"></a>
## 3. 문제 02 · T2와 T3가 체적광의 탐색을 줄이는 조건

[mediumMarch](../../../../packages/rendering/src/features/fog/march.ts#L60)는 기본 3×3 블록에서 가까운 깊이와 먼 깊이를 번갈아 고른다. 광선 끝은 표면 또는 4,000m 범위다. 32개 구간의 끝은 `end × ((i+1)/32)²`이고 블록별 시작 오프셋은 16종이다. 짧은 광선도 32번 매질을 묻는다. 기본 단일 뷰에서 FHD는 640×360×32 = 7,372,800회, 4K는 1280×720×32 = 29,491,200회의 매질 평가가 된다. 이는 기존 보조 격자의 수식이다. 이번 변경에서 블록 크기를 키우거나 표본을 줄이지 않는다.

- **빈 매질** · [groundFog](../../../../packages/rendering/src/features/fog/ground.ts#L59)는 `(높이 − 기준 지면 − depth) / falloff > 8`에서 0이다. D20은 `follow=0, base=0, depth=3, falloff=21`이므로 월드 높이가 **171m를 초과**하는 구간 전체를 제외할 수 있다. 171m 자체는 제외할 수 없다. 지형 추종이면 해당 경로의 보수적인 지면 최고점이 필요하다. 다른 매질을 합치면 모든 기여가 0임을 다시 증명한다.
- **빈 차폐 영역** · 매질이 있어도 [가시성](../../../../packages/rendering/src/features/shadow/cascaded.ts#L335)은 그림자 거리 밖에서 1이다. 거리 안에서는 캐스케이드가 겹칠 수 있다. 기본 부드러운 그림자는 캐스케이드마다 [차폐물 탐색](../../../../packages/rendering/src/features/shadow/cascaded.ts#L356)과 [필터 비교](../../../../packages/rendering/src/features/shadow/cascaded.ts#L325)를 각각 기본 16회 수행한다. 매질 평가량 전체에 이 수를 곱한 값은 실측 비용으로 쓸 수 없다.
- **기존 상한 재사용** · [litBounds](../../../../packages/rendering/src/features/shadow/cascaded.ts#L80)는 기본 꺼짐이다. 활성화하면 최종 역깊이 지도에서 R32F 최댓값을 만든다. [skipLit](../../../../packages/rendering/src/features/shadow/bounds.ts#L63)의 범위·반경·높이·원뿔 조건이 모두 맞을 때만 1을 돌려준다. 정적 지도 캐시, 지형과 동적 차폐물까지 반영된 같은 캐스케이드 판이 필요하다. 비용에는 상한 생성과 추가 읽기도 포함한다.
- **빛의 합성** · 고체 차폐가 없어도 [sun_incident](../../../../packages/rendering/src/features/lighting/slots.ts#L69)의 대기 일사량과 구름 투과율은 남긴다. 화면의 그림자 마스크는 표면 위치와 법선을 사용한다. 안개는 서로 다른 위치와 태양 방향을 사용하므로 이 마스크를 광선 전체에 복사할 수 없다.

T5는 유효 구간만 모으더라도 각 구간의 원래 순번·폭·표본 위치를 유지한다. 앞에서부터 `share = through × (1 − exp(−extinction × width))`를 적용하고 투과율·산란광·가중 평균 거리까지 원래 순서로 누적해야 [후속 평활과 깊이 복원](../../../../packages/rendering/src/features/fog/march.ts#L115)이 같은 결과를 낸다. 빈 타일의 출력도 유효한 무산란 값과 거리를 써야 한다.

**02에서 비교할 방법** · 첫 후보는 절두체 격자를 빈 구간과 차폐 상한을 찾는 색인으로 쓴다. 두 번째 후보는 셀에 입사광도 저장한다. 후자는 서로 다른 위치의 조명을 보간하므로 얇은 그림자·빛줄기·캐스케이드 경계에서 오차가 생긴다. 셀의 월드 영역·투영과 깊이 분할·광원·차폐·구름의 판을 대조하고, 회전·컷·가림 해제나 불확실한 경계에서는 원래 표본을 평가한다. 시선별 위상 함수와 경로 누적은 분리한다.

<a id="light"></a>
## 4. 문제 03 · 면광원 세 개에서 중복되는 것

[지연 직접광](../../../../packages/rendering/src/features/lighting/deferred.ts#L48)은 빈 깊이를 거르고 표면을 한 번 복원한다. [clusteredLights](../../../../packages/rendering/src/features/lighting/lights.ts#L110)는 기본 16×9×24개 셀에 256개 광원의 후보 비트를 기록한다. 범위와 방향으로 이미 거른다. [목록 밖 광원과 화면 밖 좌표](../../../../packages/rendering/src/features/lighting/lights.ts#L209)는 보수적으로 허용한다. [local_unshadowed](../../../../packages/rendering/src/features/lighting/lights.ts#L42)도 각크기와 거칠기를 보고 작은 광원 근사와 면적 적분을 섞는다.

| 원래 계산 | 합성할 후보 | 깨지기 쉬운 조건 |
| --- | --- | --- |
| [area_rectangle](../../../../packages/rendering/src/features/lighting/area.ts#L149)에서 법선과 시선으로 기저를 만든다. [area_specular](../../../../packages/rendering/src/features/lighting/area.ts#L106)도 기저와 변환을 요구한다. | T4가 같은 표본에서 기저를 한 번 구하고 [LTC 변환표](../../../../packages/rendering/src/features/lighting/brdf.ts#L236)를 실제로 쓰는 거칠기별로 조회해 재사용한다. 후보 면광원이 없으면 이 준비도 생략한다. | 기본층과 코트의 거칠기는 다르다. 정면에서 기저를 고르는 분기까지 유지한다. 드라이버가 이미 제거한 연산은 별도 이득으로 세지 않는다. |
| 사각형 모서리를 실제 지평선에서 자른 뒤 변환된 반사 공간에서도 [다각형을 적분](../../../../packages/rendering/src/features/lighting/area.ts#L59)한다. | T2의 깊이와 광원 범위로 타일 후보를 줄인다. 모든 꼭짓점이 각 단계의 같은 쪽임을 확인한 경우만 절단 분기를 단순화한다. | 중심 하나로 판정하면 모서리의 빛을 잃는다. [얇은 면의 뒤쪽, 피하 산란, 코트](../../../../packages/rendering/src/features/lighting/area.ts#L130)는 각자 기여 조건이 다르다. |
| [local_light](../../../../packages/rendering/src/features/lighting/lights.ts#L83)는 낮은 비트부터 합하고 `(other + sum) × 0.002`와 비교해 그림자 조회 여부를 정한다. | T5가 목록을 압축해도 원래 순서를 보존한다. [프로브의 조명](../../../../packages/rendering/src/features/lighting/probes.ts#L142)에도 같은 함수를 연결하되 해당 시점의 후보를 준다. | 순서가 바뀌면 부동소수점 합뿐 아니라 그림자 분기가 바뀔 수 있다. 카메라의 후보를 프로브에 강제하면 화면 밖 광원이 사라진다. |

D05는 광원 수와 형태를 보존해 재질별 반사 띠를 대조한다. [Rally 07의 별도 광학 계약](architecture.ko.md#L49)은 도장·유리 등 두 번째 소비자를 선택하는 근거다. 동일한 형상과 마감 판에서 실행 계획만 교체한다. 광학 자체를 바꾼 전후 비교로 실행 최적화의 이득을 판정할 수 없다.

<a id="cloud"></a>
## 5. 문제 05·06 · 구름은 어떤 시점까지 공유하는가

| 값 | 현재 수명과 입력 | T3가 다시 쓸 수 있는 조건 |
| --- | --- | --- |
| 기상 난수 격자 | [weatherGradients](../../../../packages/rendering/src/features/cloud/weather.ts#L17)는 선택적으로 512×1344 RGBA32F, 10.5 MiB를 보관한다. 층 0·7·21·33과 주기 64·128·256에 맞춘다. | 생성식과 정수 주소가 같으면 공유한다. 지원 범위 밖의 사용자 층은 기존 직접 계산을 쓴다. D08의 노이즈와 저장 원리는 같아도 해시·기저가 다른 값은 섞지 않는다. |
| 기상 지도 | [cloud.map](../../../../packages/rendering/src/features/cloud/layer.ts#L255)은 카메라와 가장 가까운 반복 위치를 고른다. main에는 이 패스 전용 갱신 주기가 없다. 데모 판은 `weatherHz`가 양수이면 `cycle`과 `update.frequency`를 적용한다. | 텍셀 번호에 월드 반복 위치와 [누적 이동량](../../../../packages/rendering/src/features/cloud/host.ts#L34), 기상 입력 판을 연결한다. 두 뷰가 같은 텍셀에 다른 위치를 요구하면 서로 다른 값이다. 바람 자체가 같아도 경과 시간에 따라 이동량이 달라진다. |
| 태양 방향 투과율·하늘 반사 | [cloud.shadow](../../../../packages/rendering/src/features/cloud/shadow.ts#L71)와 [cloud.dome](../../../../packages/rendering/src/features/cloud/dome.ts#L66)은 분할 갱신과 보간을 사용한다. | 포착 영역·태양·기상 판과 이전/다음 완료본·보간 계수를 기록한다. [구름 그림자 필터](../../../../packages/rendering/src/features/cloud/shadow.ts#L159)의 이웃을 포함한다. 다른 주기의 소비자도 해당 시각의 동일한 조명 입력을 쓰게 한다. |
| 화면 구름 | [cloudView](../../../../packages/rendering/src/features/cloud/view.ts#L41)는 기본 `divisor=1`, `stride=3`이다. 3×3 중 한 위치를 순환 추적하고 [이전 위치와 벽 깊이](../../../../packages/rendering/src/features/cloud/view.ts#L223)를 대조한다. | 그림자 지도와 별도로 뷰·해상도·투영·이력 세대를 구분한다. 컷은 해당 뷰만 초기화한다. 가림 해제·급변한 풍향에서는 부적합한 이력을 거부하고 원래 품질의 새 표본을 채운다. |

**두 API의 실행 후보** · FHD와 4K에서 주 장면·깊이·표면·HDR·화면 이력을 각각 원본 픽셀 격자로 유지한다. WebGPU는 가시 타일과 유효 페이지를 압축한 뒤 선택한 목록을 처리할 수 있다. WebGL 2는 호스트에서 증명할 수 있는 경계와 래스터 패스, 텍스처 조회를 우선한다. GPU 깊이를 읽어 오느라 매 프레임 기다려야 한다면 원래 패스와 비교한다. 미분이 필요한 식은 2×2 이웃과 원래 보간을 확보한 조각 단계에 남긴다. 빈 하늘 타일도 구름·안개에는 유효할 수 있다. 모르는 범위, 퇴거 직후, 목록 초과에는 원래 평가와 기록을 보장한다.

## 6. 원자료 대조와 남은 판단

다음 코드는 제품을 바꾸지 않고 기존 선언을 펼친다. Node.js 24.18.0과 저장소의 `tsx`를 사용했다. 첫 블록은 main과 갤러리 각 루트에서, 둘째 블록은 갤러리 루트에서 실행한다. 구현별 패스 **선언 수**와 생성 함수의 **호출 위치 수**를 센다.

```sh
node --import tsx --input-type=module <<'NODE'
import { skyLighting } from './packages/rendering/src/features/lighting/sky.ts'
for (const opt of [{}, {litBounds:true}, {weatherHz:4,shadowHz:4,domeHz:2,shadowParts:4,aerialPrefixes:true}]) {
  try {
    const doc = skyLighting(opt)
    const f = doc.features.find(v => v.id === 'shadow.cascaded')
    console.log(doc.features.length, f.implementations.map(b => [b.id,
      b.passes.filter(p => /^shadow\.(farPeaks|peaks)/.test(p.id)).length]))
  } catch (e) { console.log(e.data.code, e.data.path) }
}
NODE
```

두 판 모두 기본값은 13개 기능, 상한 패스 0개다. `litBounds:true`를 주면 기본 캐스케이드 2개에 상한 2단계가 붙어 `compute`·`host` 구현에 각각 4개가 선언된다. 셋째 입력은 main에서 `sky.lighting.parameters.weatherHz` 거부, 갤러리에서 13개 기능과 상한 패스 0개다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'NODE'
import { ground } from './examples/rendering/demos/inlet/ground.ts'
const [a, b] = [true, false].map(x => ground(x).modules[0])
for (const m of [a, b]) {
  const rows = m.code.split('\n')
  const n = rows.filter(s => s.includes('noise_fractal('))
  console.log(m.id, n.length, n.filter(s => s.startsWith('  let ')).length,
    n.reduce((t, s) => t + Number(s.split(',')[4]), 0))
}
console.log(a.code.split('\n').filter((s,i) => b.code.split('\n')[i] !== s))
NODE
```

main에서 아래 기존 시험 5파일 41건이 통과했다. [공통식·미분](../../../../packages/rendering/tests/material.test.ts#L46), [그림자 경계](../../../../packages/rendering/tests/shadow-bounds.test.ts#L25), [광원·프로브](../../../../packages/rendering/tests/lighting.test.ts#L66), [광원과 기상 합성](../../../../packages/rendering/tests/sky-lighting.test.ts#L63), [구름](../../../../packages/rendering/tests/cloud.test.ts)을 다룬다.

```sh
node --import tsx --test packages/rendering/tests/{material,lighting,shadow-bounds,sky-lighting,cloud}.test.ts
```

이 결과는 소스와 기록 장치의 근거다. 새 캐시·타일 실행·입사광 보간을 구현하거나 실기 GPU에서 화질과 비용을 측정하지 않았다. 02에서 **격자 주소와 페이지 예산, 노드별 의존성의 표현 위치, 안개 상한과 보간의 허용 조건, 타일별 목록 구성 비용과 직접 평가의 전환 기준**을 정해야 한다. 각 대안은 원본 해상도별로 냉간·상주·퇴거 직후의 작업량, 추가 바이트, 전체 시간과 최악 경계 오차를 함께 대조한다.
