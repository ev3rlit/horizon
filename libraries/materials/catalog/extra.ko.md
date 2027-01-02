# 추가 재질 25개와 광학 시편 87종

[02 설계와 대조 실험](../../../docs/features/procedural-material/catalog/optics.ko.md) · [제작 데이터](extra-samples.ts) · [함수 조립](extra.ts) · [편집과 전수 시험](extra.test.ts) · [장치 시험](../../../examples/rendering/materials/catalog/extra-transfer.gpu.ts)

각 재질의 첫 상태가 기본이다. 같은 가공 상태를 기본 이름과 상태 이름으로 열어도 같은 공개 함수를 가리킨다. 다른 상태는 `catalog.x.brass.handle@1`처럼 별도의 정의를 써서 한 파일 안에서 함께 편집할 수 있다. 표의 87개는 기본 25개와 그 대조군을 합한 수다.

| 군 | 재질 | 키 | 기본 상태와 변형 |
| --- | --- | --- | --- |
| X01 | 금 | `gold` | `cast`, `mirror`, `scratched`, `yellowPaint` |
| X01 | 은 | `silver` | `polished`, `brushed`, `rotated`, `tarnished` |
| X01 | 구리 | `copper` | `raw`, `oxidized`, `patinated`, `worn` |
| X01 | 황동 | `brass` | `satin`, `handle`, `recess`, `crossGrain` |
| X01 | 티타늄 | `titanium` | `anodized`, `bare`, `thick`, `rotated` |
| X02 | 무색 판유리 | `pane` | `clear`, `crossed`, `handled` |
| X02 | 착색 유리 | `tinted_glass` | `thin`, `thick` |
| X02 | 연마 유리 | `frosted_glass` | `etched`, `smooth`, `handled` |
| X02 | 유리병 | `bottle` | `empty`, `thick`, `filled` |
| X03 | 불투명 원석 | `rough_stone` | `veined`, `bare`, `split` |
| X03 | 무색 컷 보석 | `cut_gem` | `brilliant`, `fixedIndex`, `shallow` |
| X03 | 유색 투명석 | `colored_gem` | `ruby`, `clear`, `deep` |
| X03 | 내포물 석영 | `included_quartz` | `near`, `far`, `clear` |
| X03 | 반투명 옥 | `jade` | `carved`, `thin`, `cloudy`, `polished` |
| X04 | 얕은 물막 | `water_layer` | `wet`, `dry`, `draining` |
| X04 | 잔물결 수면 | `ripples` | `shallow`, `deep`, `calm` |
| X04 | 탁한 물 | `turbid_water` | `silt`, `clear`, `opaqueSilt`, `deep` |
| X04 | 기름막 | `oil_layer` | `slick`, `thin`, `bare` |
| X04 | 용기 속 착색 액체 | `liquid_in_glass` | `filled`, `low`, `empty`, `liquidOnly` |
| X05 | 불투명 사출물 | `molded` | `injected`, `pigmented`, `worn` |
| X05 | 투명 아크릴 | `acrylic` | `clear`, `smoked`, `glassControl` |
| X05 | 반투명 실리콘 | `silicone` | `sealed`, `reversed`, `edge` |
| X05 | 탄성체 | `elastomer` | `relaxed`, `compressed`, `cracked` |
| X05 | 코팅 수지 | `coated_resin` | `sealed`, `bare`, `cracked` |
| X06 | 피부 | `skin` | `balanced`, `dark`, `fair`, `dry`, `wet`, `edge`, `smooth`, `wrinkled` |

## 손잡이 황동을 바꾸고 다시 쓰기

`catalogVariants('brass')`로 가공 상태를 고른다. 바탕 간격 `pitchM`, 두 번째 무늬 간격 `detailM`, 기복 `depthM`은 m, `direction`과 `crossAngle`은 rad다. `oxide`는 틈의 산화, `contact`는 손이 닿는 부분의 광택에 영향을 준다. 바탕을 그대로 두고 두 값 중 하나만 바꿔 확인할 수 있다.

```ts
import { createMaterialGraph, materialPalette, materialPrimitives, materialTransferSampler } from '@everlight/rendering/material'
import { openCatalogEntry } from './index'

const file = openCatalogEntry('brass', 'handle')
const graph = createMaterialGraph({ source: file, functions: materialPrimitives, palette: materialPalette })
const change = graph.apply({ op: 'set', as: 'material', input: 'oxide', value: 0.1 })
if (!change.ok || !change.value.valid) throw new Error('Invalid finish')
const material = graph.save()
const result = graph.inspect('material', 'value', {
  width: 32, height: 32, extentM: material.catalog!.extentM!,
})
if (!result.ok) throw new Error(JSON.stringify(result.error))
const at = materialTransferSampler(material.catalog!.optics!, result.value)
const { paths, coverage, roughness } = at(16 * 32 + 16, { direction: [0.3, 0, -1] })
```

`graph.apply({ op: 'inline', as: 'material' })`로 바탕과 세부 무늬, 색, 단면, 가공을 펼친다. `primary`, `secondary`도 펼치면 [PH와 공유하는 함수](art-patterns.ts)의 내부까지 바꿀 수 있다. `graph.undo()`는 직전 판을 복원한다. `material`의 `profile`, `coverage` 출력은 각각 기복과 표면 처리의 마스크다. 표면의 기하 피복과 광학 투과는 별도로 계산한다.

## 형상과 빛을 연결하는 법

- `file.catalog.optics`에는 바깥층 순서와 매질 영역이 저장된다. `materialTransferSchema`가 단위·범위·영역 이름을 확인한다. `regions`의 뒤쪽 영역이 앞쪽 영역을 대체한다. 빈 병은 외피와 공기, 찬 병은 그 안에 수위로 자른 액체까지 둔다. 두 경계가 같은 위치에 닿으면 광선 앞뒤의 매질만 한 번 바꾼다.
- `materialTransferSampler`는 굽기 결과에서 색과 노출 금속도를 읽는다. 단일 광선은 `evaluateMaterialTransfer`, 같은 기하에 여러 광선을 쏠 때는 `compileMaterialTransfer`로 준비한다. 좌표와 거리, 수위는 m, 박막은 nm, 흡수와 산란은 m⁻¹이다. 기본 광선은 (0, 0, 1)에서 −Z 방향이다. RGB 순으로 650·550·430 nm를 각각 추적한다.
- 반사와 투과의 합에서 빠진 양은 흡수·산란·미해결 경로로 분리한다. 기본 상한은 파장마다 512개 경로와 깊이 24다. 큰 가중치를 먼저 추적하고 10⁻⁸ 미만의 가지와 예산을 넘긴 잔량은 `remaining`으로 기록한다. `inScattered`는 외부 광원이 매질에서 유입한 빛이다. `diffuseMaterialLight`는 산란에 배정한 양을 같은 연결 구역의 보이는 면에만 나눈다.
- `moveMaterialBoundary`는 확정된 `SurfaceState`의 면적당 질량을 밀도로 나누거나 `WaterQuery`의 높이·법선을 읽거나 수위를 적용한다. 시뮬레이션의 갱신은 호출자가 맡는다. 밀도가 0인 물막에서는 영역을 제거한다. 파동 경계는 측정 위치의 접평면으로 근사한다.
- `materialGlassParameters`는 지원되는 단층을 기존 유리 경로에 연결한다. 그 외에는 [장치 예제](../../../examples/rendering/materials/catalog/extra-transfer.scene.ts)처럼 `materialTransferPixel`로 배경 위치와 투과량을 계산한다. 배경의 Z 좌표와 광선이 굴절 없이 만나는 XY 위치를 함께 준다. 잔량이 0.005를 넘거나 배경을 벗어난 광로는 거절한다. `materialTransferMaps`로 네 장을 만들고 `rasterFeature`·`fieldHost`로 전달한다. `materialTransferPass`는 세 파장별 위치에서 배경을 각각 읽고 표면광, 산란광과 합성한다.

## 검증 범위

```sh
node --import tsx --test packages/rendering/tests/material-optical-transfer.test.ts libraries/materials/catalog/extra.test.ts
node --import tsx --test examples/rendering/materials/catalog/extra-transfer.gpu.ts
```

첫 명령은 87개 상태의 저장·열기·펼침·원복·CPU 표본과 광학 응답, 평행판의 해석해, 전반사·분산·흡수·산란·가공 대조, 두 장치 계획을 검사한다. 두 번째 명령은 각 상태의 중심 표면과 CPU 광로를 한 줄씩 사용한다. 32×87 격자에서 두 백엔드가 읽은 결과를 채널별로 비교한다. 실기 보고에는 해당 명령의 결과와 장치 정보를 별도로 남긴다.

**적용 한계.** 각 시편의 조성·색·크기와 광학 상수는 제작에 사용한 가정값이다. 황동 합금의 실측 조성, 파장별 정밀 기준, 채널별 독립 시편 검증은 남아 있다. 병은 구형 외피, 보석은 볼록한 면 집합, 내포물은 내부 구로 표현한다. 배경 전송은 광로의 가중 중심과 다섯 표본을 써서 근사한다. 장치 시험은 CPU에서 구한 광로의 업로드 및 배경 합성을 측정한다. 임의의 메시 안에서 조밀한 파장별 다중 산란을 실시간으로 추적하는 성능은 이 시험으로 판정할 수 없다.
