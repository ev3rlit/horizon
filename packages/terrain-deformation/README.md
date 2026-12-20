# @everlight/terrain-deformation

눈·진흙·모래 위에 발을 디디거나 바퀴가 지나갔을 때 달라지는 지면 높이와 압축도를 계산합니다. 단위는 미터, 초, 뉴턴, 파스칼입니다. Y가 위쪽이고 XZ가 수평면입니다. TypeScript 선언을 포함한 ESM 패키지이며 런타임 의존성이 없습니다.

```sh
npm install ./everlight-terrain-deformation-0.1.0.tgz
```

## 발을 디디고 높이 읽기

```js
import { DeformationField } from '@everlight/terrain-deformation'

const field = new DeformationField({
  material: 'snow',
  cellSize: 0.01,
  baseHeight: (x, z) => 12,
})

field.apply({
  brush: 'boot', foot: 'left',
  x: 0, z: 0, yaw: 0,
  width: 0.136, length: 0.306,
  normalForce: 790, duration: 0.22,
})
const heel = field.sample(0, -0.1)
console.log(heel.height, heel.normal, heel.compaction)

field.advance(1)
console.log(field.heightAt(0, -0.1))
```

`apply`는 현재 시각의 접촉 하나를 누적합니다. `duration`은 그 접촉이 지속된 시간입니다. `advance(dt)`는 **프레임마다 한 번만** 호출합니다. 좌우 발이나 여러 바퀴를 처리해도 시계는 하나입니다. 지속 하중에는 매 프레임 `duration: dt`를 넣으세요. 보행 애니메이션에서 한 걸음의 전체 접촉 시간을 알고 있다면 발이 닿는 순간 한 번만 넣습니다.

- `heightAt(x, z)`는 원래 높이에 변형량을 더합니다. `baseHeight`의 기본값은 0입니다. 기존 엔진이 직접 높이를 관리한다면 `displacementAt(x, z)`만 더하세요.
- `sample(x, z)`는 `height`, `displacement`, `normal`과 `compaction`(0~1)을 돌려줍니다. `displacement = plastic + elastic + rim`입니다. 바닥이 눌리면 음수, 옆으로 밀린 재료가 쌓이면 양수입니다. 법선에는 원래 지형의 기울기도 포함됩니다.
- `clear()`는 자국과 퇴거 통계를 지웁니다. 시계는 유지됩니다. `stats`로 보관 타일 수, 상태 배열 바이트 수, 예산 초과로 밀려난 타일 수를 읽습니다.

## 접촉 입력

| 항목 | 의미 |
| --- | --- |
| `x`, `z` | 접촉 중심의 월드 좌표. 월드 원점을 옮기는 엔진은 로컬 좌표를 먼저 절대 좌표로 바꿉니다. |
| `width`, `length` | 폭과 길이 전체. 두 값 모두 격자 간격의 3배 이상입니다. |
| `normalForce` 또는 `pressurePa` | 둘 중 하나만 지정합니다. 힘은 접촉 가중치의 면적 적분으로 나눕니다. 직접 준 압력에는 형상별 가중치를 곱합니다. |
| `duration` | 정지 접촉 또는 이동 구간 전체에 걸린 시간. 하중이나 시간이 0이면 무시합니다. |
| `brush` | 기본 `'ellipse'`. 원형은 폭과 길이를 같게 둡니다. `'boot'`는 발볼·아치·뒤꿈치·밑창 무늬를 구분하고 `foot: 'left'`로 좌우를 반전합니다. `'tire'`는 홈과 빗살을 남깁니다. |
| `yaw` | +Z에서 +X 방향으로 재는 라디안. 생략하면 이동 방향, 정지 시 0입니다. |
| `from` | 이전 중심 `{ x, z }`. 직진하는 타이어는 셀별 접촉 시간을 적분하고, 옆으로 미끄러지거나 다른 형상이 움직이면 경로를 나누어 전체 시간을 배분합니다. 순간이동이나 공중 이동에는 주지 않습니다. |
| `slip` | −1~1. 양수면 진행축 앞쪽에, 음수면 뒤쪽에 더 많은 재료가 쌓입니다. |

```js
const wheel = { brush: 'tire', width: 0.21, length: 0.24, normalForce: 2800 }
field.advance(1 / 30)
field.apply({ ...wheel, from: { x: 2, z: 4 }, x: 2, z: 4.45, duration: 1 / 30, slip: 0.4 })
```

`apply`는 재질의 항복 압력을 넘는 셀이 있을 때 `true`를 반환합니다. 어떤 물체가 지면에 닿았는지, 어느 층이 금속이나 바위인지는 호스트가 판정합니다. 재질이 바뀌는 구간은 영역별로 필드를 구분하세요.

## WebGPU 렌더러 연결

```ts
import { DeformationField } from '@everlight/terrain-deformation'
import { createDeformationMap, deformationWGSL } from '@everlight/terrain-deformation/webgpu'

export async function groundPass(device: GPUDevice, field: DeformationField, source: string) {
  const map = await createDeformationMap(device, field, 768)
  const module = device.createShaderModule({ code: source + deformationWGSL(1, 0) })
  // source의 정점 함수가 아래 deformationAt을 사용합니다.
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'terrain' },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
  })
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: map.entries(0),
  })
  return {
    prepare(encoder: GPUCommandEncoder, x: number, z: number) {
      return map.encode(encoder, x, z)
    },
    bind(pass: GPURenderPassEncoder) {
      pass.setPipeline(pipeline)
      pass.setBindGroup(1, group)
    },
    destroy() { map.destroy() },
  }
}
```

`deformationWGSL(group, firstBinding)`은 연속된 바인딩 3개를 사용합니다. `map.entries(firstBinding)`을 같은 그룹에 연결하세요. 아래 함수는 `source`의 정점·프래그먼트 단계에서 공통으로 쓸 수 있습니다.

```wgsl
let d = deformationAt(worldXZ);
let y = baseHeight + d.x;
let n = normalize(baseNormal + vec3f(d.y, 0., d.z) * baseNormal.y);
let compaction = d.w;
```

1. 시계를 전진시키고 물리 접촉을 넣은 뒤, 그림자와 본 화면 렌더 패스 전에 `map.encode(encoder, cameraX, cameraZ)`를 한 번 호출합니다.
2. 같은 프레임의 정점과 재질 계산이 같은 맵을 참조합니다. `d.yz`는 변형량의 음의 X·Z 편미분입니다. 법선에 한 번만 더하세요. 컬링 범위에는 위아래로 `maxDepth`만큼 여유를 둡니다. 밑창보다 성긴 메시에서는 실루엣이 단순해집니다.
3. 다음 `encode` 호출 전에 호스트가 명령 버퍼를 제출합니다. `map.destroy()`는 GPU 리소스만 정리합니다. 기기를 다시 만들 때 같은 CPU 필드로 새 맵을 만들 수 있습니다.

넓은 월드에서는 `deformationAtOffset(localXZ)`도 쓸 수 있습니다. `encode`에는 월드 좌표를 그대로 주고, 셰이더에는 그 기준점에서 잰 미터 단위의 상대좌표를 넘깁니다. 큰 절대좌표 두 개를 먼저 `f32`로 바꾸면 뺄셈 전에 정밀도를 잃습니다. CPU에서 기준점을 빼거나 카메라 기준으로 만든 정점을 사용하세요. 예를 들어 `encode(encoder, 465000.125, -513000.725)`를 호출했다면 그 지점에서 동쪽(+X)으로 5cm 떨어진 셀은 `deformationAtOffset(vec2f(.05, 0.))`로 읽습니다.

## 재질과 계산 범위

`materials`에서 기본값을 가져와 `{ ...materials.sand, recovery: 30 }`처럼 바꿀 수 있습니다. 수치는 게임용 예시입니다.

| 재질 | 항복 압력 Pa | 저항 Pa·s | 최대 깊이 m | 소성 비율 | 재분배 비율 | 장기 하중 반감기 s | 탄성 하중 반감기 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `snow` | 1600 | 16500 | 0.160 | 0.86 | 0.18 | 240 | 0.32 |
| `mud` | 2400 | 19400 | 0.140 | 0.69 | 0.64 | 52 | 2.4 |
| `sand` | 4800 | 24700 | 0.078 | 0.94 | 0.78 | 14 | 0.16 |

CPU는 접촉 영역에만 `max(압력 − yieldPa, 0) × duration / resistance`를 누적합니다. 소성과 탄성 하중은 각각 `recovery`와 `rebound`에 따라 감소합니다. 각 하중 `q`를 `1 − exp(−q)`로 바꾸고 `plasticity` 비율로 섞어 `maxDepth`를 곱합니다. 반복할수록 더 눌릴 여유가 줄어듭니다. 새 소성 침하 부피의 `redistribution`만큼 주변으로 밀고 나머지는 다짐으로 처리합니다. 융기도 `maxDepth`로 제한합니다. 가장자리가 포화되거나 타일이 퇴거되면 부피 보존을 보장하지 않습니다. 유체·입자 이동이나 차량 역학은 다루지 않습니다.

- CPU 보관 단위는 32×32셀, 타일당 16 KiB입니다. `maxTiles` 기본값 512는 상태 배열 8 MiB입니다. 예산이 차면 가장 오래전에 수정한 타일부터 재사용합니다. 한 번의 접촉과 가장자리가 닿는 모든 타일을 담을 수 있게 예산을 잡으세요. 더 긴 반감기 기준 24회가 지난 유휴 타일도 회수됩니다. 영구 저장은 하지 않습니다.
- GPU는 한 단계의 이동식 창을 씁니다. `resolution`은 128~2048의 64 배수이고 한 변은 `cellSize × resolution`입니다. 경계 근처는 `map.radius`의 82%부터 부드럽게 사라집니다. 다시 접근하면 보관 중인 자국을 복구합니다.
- 변경된 하중 타일만 전송합니다. 첫 컴퓨트 패스가 높이와 압축도를 계산하고 두 번째 패스가 인접 셀의 기울기를 합쳐 RGBA16F로 출력합니다. 경과 시간으로 직접 복원량을 구하므로 이전 프레임의 반정밀도 값을 다시 누적하지 않습니다. 768²에서 이 두 텍스처와 하중 버퍼는 합계 18 MiB입니다. `encode`가 반환하는 `uploadedTiles`와 `computedTiles`로 프레임별 비용을 확인하세요.
- 한 번의 접촉은 이동 중간 표본을 포함해 최대 2,097,152개 격자 후보를 검사합니다. 긴 이동은 실제 경과 시간에 비례해 여러 구간으로 나누세요. 입력 오류는 `RangeError`로 알립니다.
