# Graphics v2 · 01 원본 FHD와 4K에서 늘어나는 작업

[전체 분석](execution-analysis.ko.md) · [기존 GPU 로그 재계산](execution-analysis-evidence.ko.md) · [실기 인수 조건](execution-validation.ko.md#native)

**4K에서 캐시를 늘리기 전에 이미 살아 있는 자원의 수명부터 봐야 한다.** D08의 첫 프레임에 기록된 저장소는 FHD 488.39 MiB에서 4K 1,388.17 MiB로 늘었다. 4K에서 구름·시간축 이력 네 종류만 506.25 MiB다. 각 이력에 어떤 뷰·시점이 필요한지 증명해야 한다. 일괄 보관이나 정밀도 축소를 기본값으로 잡을 근거는 없다.

모든 결과는 Node.js 24.18.0에서 기존 렌더러를 [기록 장치](../../../../packages/rendering/src/backend.ts)로 실행한 것이다. WGSL 컴퓨트 지원과 GLSL 래스터 경로를 각각 선택했다. **셰이더를 실기에서 돌리지 않았다.** 제출 명령과 저장소 계획까지의 근거다. 드라이버 메모리·대역폭·발열·FPS·화질의 검증 상태는 모두 미측정이다. 04의 실기 한도를 사용하지 않았다.

<a id="cost"></a>
## 1. 화면 격자에 따르는 비용

| 한 프레임의 항목 | FHD 1920×1080 | 4K UHD 3840×2160 | 해석 |
| --- | ---: | ---: | --- |
| 픽셀 수 | 2,073,600 | 8,294,400 | 두 축 모두 내부 배율 1, 60Hz이면 각각 초당 124,416,000 / 497,664,000 출력 위치 |
| 16×16 타일 후보 | 8,160 | 32,400 | `ceil(W/16) × ceil(H/16)`. 분할 크기 비교용 예시다. FHD의 마지막 행은 8줄만 유효하다. |
| 깊이 1장 + G-buffer 4장 | 47.46 MiB | 189.84 MiB | 깊이 4 + 색 4 + 법선 8 + 물성 4 + 모션 4 B/픽셀. [실제 형식](../../../../packages/rendering/src/features/frame/resources.ts) |
| HDR 버퍼 1장 | 15.82 MiB | 63.28 MiB | RGBA16F 8 B/픽셀. 한 번 읽고 한 번 쓰는 논리량은 이 값의 두 배다. |
| D08 구름과 시간축 이력 | 126.56 MiB | 506.25 MiB | `cloud.picture, cloud.pictureDistance, temporal.color, temporal.surface`가 각각 RGBA16F 두 벌이다. |
| D08 그림자 두 배열 | 128 MiB | 128 MiB | `shadow.cascades, shadow.still` 각각 2048² × 4층 × 4 B. 화면과 다른 좌표계다. |
| 기본 안개 광선 / 최대 반복 위치 | 230,400 / 7,372,800 | 921,600 / 29,491,200 | [mediumMarch](../../../../packages/rendering/src/features/fog/march.ts)의 기존 각 축 ⅓, 광선당 32회. 실제 유효 밀도·그림자 조회 수와 구분한다. |
| 기본 구름 추적 격자 | 640×360 | 1280×720 | [cloudView](../../../../packages/rendering/src/features/cloud/view.ts#L41)의 기존 stride 3 순환 표본이다. 화면 구름과 이력은 원본 크기다. |
| 하이브리드 가시성 버퍼 1회 초기화 | 15.82 MiB / 최대 32회 | 63.28 MiB / 최대 127회 | 갤러리 `geometry/raster.ts:32–38,62–78`에서 깊이·소유자 각 u32. 65,536개 실행 스레드별 최대 반복은 `ceil(픽셀/65536)`이다. |

위 행들은 장면과 수명이 달라 합산할 수 없다. 60Hz는 프레임당 16.67ms라는 비교 기준이다. 4K 수행 시간이 FHD의 네 배가 된다고 예측하지 않는다. 패킹·형상·그림자는 해상도 외의 요인에도 좌우된다. 4K RGBA16F 버퍼 전체를 매 프레임 한 번 읽고 한 번 쓰면 60Hz 논리량은 약 7.96 GB/s다. 실제 외부 메모리 트래픽은 타일 내부 보관·압축·재사용에 따라 달라진다.

<a id="road"></a>
## 2. 같은 장면으로 300프레임씩 실행

`main a5979b3c`의 [주행 장면](../../../../examples/rendering/graphics/scene.ts#L68)은 지형·메시·해석적 표면, 대기·그림자·시간축 AA를 합성한다. [시간표](../../../../examples/rendering/graphics/route.ts#L1)는 시드 371, 60Hz, 예열 60장, 정지 60장, 46m/s 이동 120장, 정지 60장이다. 150번에 바람이 바뀐다. `taa`의 입력·출력 배율은 모두 1이고 `retain=false`다. [Height](../../../../examples/rendering/graphics/route.ts#L22)에는 2160이 없어서 JavaScript에서 직접 입력했다. 4K 메뉴·타입·브라우저 지원 확인은 별도다.

| 계획 | 높이 | 선언 패스 / 자원 | 풀 바이트 | MiB | 성공한 프레임 |
| --- | ---: | ---: | ---: | ---: | ---: |
| WGSL | 1080 | 110 / 99 | 277,058,422 | 264.22 | 300 |
| WGSL | 2160 | 110 / 99 | 1,015,260,022 | 968.23 | 300 |
| GLSL | 1080 | 87 / 83 | 277,052,262 | 264.22 | 300 |
| GLSL | 2160 | 87 / 83 | 1,015,253,862 | 968.22 | 300 |

- 네 경우 모두 원본 표면 크기, [기존 그림자 읽기·실행 검사](../../../../examples/rendering/graphics/evidence.ts#L6)와 300장 시간표가 통과했다. 각 실행 내 기록된 풀 크기는 일정했다. `cloud.map, cloud.trace, volume.march, lighting.direct, toneMapping`은 매번 300장, `cloud.shadow`는 40장에서 실행 또는 부분 실행으로 표시됐다. 패스의 표본 수나 비용은 이 횟수만으로 알 수 없다.
- 예열 뒤 240장에서 구름 그림자·하늘·구름 돔·환경 조명의 완료 횟수는 32 / 32 / 32 / 8이다. 바람 변경 시점 이후에 포착한 입력을 처음 완료한 프레임은 각각 151 / 153 / 155 / 155다. 이미 서로 다른 갱신 주기를 쓴다. **시각이 달라진 기상장 전체를 고정하면 이 반응이 달라진다.** 주소 계산·정적 격자와 현재 시각의 조명 결과를 구분해 적중을 세야 한다.
- 4K의 원본 크기 자원을 개별 합산하면 1,094,860,800 B다. [재사용되는 물리 슬롯](../../../../packages/rendering/src/host/report.ts#L85)에는 `gbuffer.normal ↔ temporal.moving`과 `shadow.noisy ↔ lighting.occlusion ↔ temporal.marks`가 있다. 이 두 묶음만으로 단순 합계의 중복이 132,710,400 B다. [풀 집계](../../../../packages/rendering/src/host/view.ts#L1251)는 저장소의 형상과 복제 수를 센다. 시점별 풀 합계와 개별 항목의 합을 구분한다.

<a id="scenes"></a>
## 3. D01–D20의 해상도 진입 경로를 각각 확인

갤러리 `44408579`에서 `examples/rendering/demos/gallery.ts`의 19개 장면을 `demo.create() → player.frame`에 직접 넣었다. 2개 경로 × 2개 크기 × 19개 = 76회 모두 기록됐다. 주 장면의 깊이·색·복원·표시, 출력과 장치 표면 크기를 확인했다. D04는 A의 자원과 두 뷰의 전체 캔버스만 이 시험에서 확인한다. D07은 첫 입력 배율 ⅔를 명시적으로 1로 덮었다. 나머지 18개는 기본 배율이 1이었다. D13은 따로 4개 조합을 확인했다.

| 장면 | WGSL FHD MiB | WGSL 4K MiB | GLSL FHD MiB | GLSL 4K MiB | 첫 장 실행 패스 WGSL / GLSL |
| --- | ---: | ---: | ---: | ---: | ---: |
| D01 | 263.76 | 967.76 | 263.75 | 967.76 | 76 / 61 |
| D02 | 130.70 | 439.20 | 130.70 | 439.20 | 62 / 43 |
| D03 | 130.35 | 438.84 | 130.34 | 438.84 | 62 / 43 |
| D04 | 121.00 | 378.08 | 120.97 | 378.05 | 74 / 59 |
| D05 | 198.38 | 696.72 | 198.38 | 696.72 | 74 / 51 |
| D06 | 198.63 | 696.97 | 198.62 | 696.96 | 74 / 51 |
| D07 | 193.71 | 692.05 | 193.71 | 692.05 | 64 / 45 |
| D08 | 488.39 | 1388.17 | 488.39 | 1388.17 | 157 / 140 |
| D09 | 130.55 | 439.04 | 130.54 | 439.03 | 62 / 43 |
| D10 | 130.43 | 438.93 | 130.42 | 438.92 | 62 / 43 |
| D11 | 130.43 | 438.93 | 130.42 | 438.92 | 62 / 43 |
| D12 | 130.43 | 438.93 | 130.43 | 438.92 | 62 / 43 |
| D13¹ | 85.28 | 215.80 | 85.28 | 215.80 | 7 / 7 명령 |
| D14 | 130.43 | 438.93 | 130.42 | 438.92 | 62 / 43 |
| D15 | 130.38 | 438.88 | 130.38 | 438.87 | 62 / 43 |
| D16 | 130.34 | 438.84 | 130.34 | 438.84 | 62 / 43 |
| D17 | 130.34 | 438.84 | 130.34 | 438.84 | 62 / 43 |
| D18 | 130.43 | 438.93 | 130.42 | 438.92 | 62 / 43 |
| D19 | 295.64 | 999.64 | 295.63 | 999.64 | 76 / 61 |
| D20 | 223.13 | 737.29 | 223.12 | 737.28 | 67 / 48 |

- `44408579:examples/rendering/demos/runtime.ts:24–44`는 긴 변을 2560으로 제한한다. 16:9에서 목표가 4K여도 최대 2560×1440이다. 위 시험은 이 UI를 거치지 않았다. 브라우저가 가져오는 스캔 이미지와 D01의 `outcrop` 가상화 페이지도 주입하지 않았다. **D01 행은 기본 장면의 값**이다. 가상화의 실측은 [별도 보관 자료](execution-analysis-evidence.ko.md)에서만 인용한다.
- D04는 `player.ts`가 A의 `inspect()`를 돌려준다. A의 원본 사각형은 960×1080, 1920×2160이다. [렌더러의 풀](../../../../packages/rendering/src/host/renderer.ts#L28)은 여러 뷰가 함께 쓰며 위 값은 A의 보고 시점에 읽은 수치다. 두 배를 곱해 두 뷰의 메모리를 만들거나 A의 패스 수로 전체 비용을 대변하지 않는다.
- ¹ D13은 `main`의 [Passage 장면](../../../../examples/passage/scene.ts#L139)을 [기존 시험의 로더](../../../../examples/passage/render.test.ts#L13)로 열었다. 96초와 96+1/24초의 첫 제출 7개, 두 번째 5개의 래스터·컴퓨트 명령을 확인했다. `figure, figureDepth, negative, film`은 원본 크기, `clouds`는 기존 각 축 절반이다. [실제 진입점](../../../../examples/passage/main.ts#L32)은 폭 2560 상한과 [2.32 화면비](../../../../examples/passage/main.ts#L340)를 쓴다. 16:9 자원 생성만 확인했으며 구도 보존과 갤러리의 도보·탑승 연결은 미검증이다.
- D08에서 `water.depth, water.shape, water.lift, water.bed, water.window`의 개별 용량은 4K 합계 221.48 MiB다. 고정 그림자, 반사·수면의 후속 읽기, 이력 보관이 동시에 있다. 새 페이지를 할당하기 전에 같은 프레임의 마지막 소비자와 다음 프레임 이력 수명을 구분한다.

## 4. 02에서 예산을 정할 때 비교할 양

1. 각 장치에서 기준판의 가장 큰 동시 사용량을 먼저 잰다. 필수 표면·이력, 공유 페이지, 수신 중인 페이지, 업로드 대기와 GPU가 읽는 이전 세대를 시간축 위에 놓는다. 서로 다른 시각의 최대치를 더하지 않는다. 장치 한도는 단일 버퍼·바인딩·텍스처 축·동시 결합 수와 총 가용량으로 나눠 기록한다.
2. 추가 캐시의 여유는 같은 시점의 장치 예산에서 이미 예약한 물리 저장소와 복구에 필요한 공간을 제외해 계산한다. 자주 쓰여도 상주 비용과 판정·조회·무효화·재생성 비용이 직접 평가를 넘으면 저장을 선택하지 않는다. 캐시가 가득 차면 안전하게 회수할 수 있는 결과부터 반환하고 원래 계산을 실행한다.
3. 화면 분할은 전체 좌표·지터·미분, 이웃 필터, 전역 노출 환산, 반사 광선과 앞뒤 깊이를 유지할 수 있을 때만 후보가 된다. 특히 화면 반사는 타일 경계를 넘는다. 증명하지 못한 경우 전체 크기 경로를 유지하고 해당 장치의 한도를 보고한다. FHD와 4K 모두 주 장면과 표시 1:1, 같은 효과·정밀도·LOD·원본 AA를 인수 조건으로 둔다.

<a id="reproduce"></a>
## 5. 재현 명령

각 블록은 저장소 루트의 새 셸에서 실행한다. Node.js 24.18.0과 각 작업 트리에 준비된 의존성을 사용한다. 기존 경로를 관찰하며 저장소의 구현을 수정하지 않는다.

<details>
<summary>주행 1,200프레임과 기상 판 일치 검사</summary>

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { createRecordingDevice } from './packages/rendering/src/backend.ts'
import { driving } from './examples/rendering/graphics/scene.ts'
import { evidence, cadence } from './examples/rendering/graphics/evidence.ts'
for (const compute of [true, false]) for (const h of [1080, 2160]) {
  const d = createRecordingDevice({compute})
  const road = await driving(d, h, 'taa', false)
  const rows = [], counts = {}, sizes = new Set()
  try {
    for (let k = 0; k < 300; k++) {
      await road.prepare(k)
      road.draw(k)
      const r = road.view.inspect()
      rows.push(evidence(road.view, h, 'taa', k))
      const native = [h * 16 / 9, h]
      assert.deepEqual(d.surfaceSize, native)
      for (const id of ['scene.depth', 'gbuffer.albedo', 'gbuffer.normal', 'gbuffer.material',
        'gbuffer.motion', 'scene.color', 'scene.resolved', 'display.color', 'temporal.color']) {
        assert.deepEqual(r.resources.find(x => x.id === id).size.slice(0, 2), native)
      }
      for (const p of r.passes) if (['ran', 'part'].includes(p.state))
        counts[p.pass] = (counts[p.pass] ?? 0) + 1
      sizes.add(rows[k].bytes)
      if (k === 0) console.log(JSON.stringify({compute,h,passes:r.passes.length,resources:r.resources.length,
        buffers:r.resources.filter(x=>x.size[0]===native[0] && x.size[1]===h).map(x=>[x.id,x.estimatedBytes,x.lifetime,x.sharedWith])}))
      d.clear()
    }
    assert.ok(cadence(rows).pass)
    console.log(JSON.stringify({compute,h,sizes:[...sizes],cycles:cadence(rows).stats,counts}))
  } finally { road.close() }
  assert.deepEqual(d.live, [])
}
JS
```

</details>

<details>
<summary>갤러리 19개 기본 장면의 76개 첫 제출</summary>

```sh
cd .worktrees/graphics-v1-demos
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { createRecordingDevice } from './packages/rendering/src/backend.ts'
import { demos,code } from './examples/rendering/demos/gallery.ts'
import { player } from './examples/rendering/demos/player.ts'
for (const demo of demos) for (const compute of [true,false]) for (const h of [1080,2160]) {
  const d = createRecordingDevice({compute}), size = [h*16/9,h]
  const p = player(d,size)
  try {
    const value = demo.create()({time:1/60,dt:1/60,keys:new Set()})
    const result = await p.frame({...value,scale:[1,1]},0,1/60)
    const r = result.report, expected = [size[0]/(value.secondary?2:1),h]
    assert.deepEqual(r.renderSize,expected)
    assert.deepEqual(r.outputSize,expected)
    assert.deepEqual(d.surfaceSize,size)
    assert.ok(result.passes>0)
    for (const id of ['scene.depth','scene.color','scene.resolved','display.color'])
      assert.deepEqual(r.resources.find(x=>x.id===id).size.slice(0,2),expected)
    console.log(code(demo.id),Number(compute),h,r.metrics['render.resource.allocated.bytes'],
      result.passes, r.execution.warnings.length, value.scans??false, value.scale?.join('/')??'1')
  } catch(e) { console.log(code(demo.id),Number(compute),h,'ERROR',String(e).slice(0,140)) }
  finally { p.close(); assert.deepEqual(d.live,[]); d.dispose() }
}
JS
```

D08 세부 용량은 위 `const r = result.report` 뒤에 `console.table(r.resources.map(x => [x.id, x.size, x.format, x.estimatedBytes, x.sharedWith]))`를 넣어 확인한다. `ERROR` 출력, 경고, 크기 불일치가 한 건이라도 있으면 해당 행은 재현 실패다.

</details>

<details>
<summary>main Passage의 두 시점, 네 조합</summary>

```sh
cd examples/passage
TSX_TSCONFIG_PATH=tsconfig.json node --import tsx --input-type=module <<'JS'
import { runnerImport } from 'vite'
import { createRecordingDevice } from '../../packages/rendering/src/backend.ts'
import { createRenderer } from '../../packages/rendering/src/host/index.ts'
import config from './vite.config.ts'
const { module: s } = await runnerImport('./scene.ts',{configFile:false,resolve:config.resolve})
for (const compute of [true,false]) for (const h of [1080,2160]) {
  const device = createRecordingDevice({compute}), film = s.production()
  const renderer = createRenderer({device,modules:[film.module]})
  try {
    const v = await renderer.view({id:'intro',document:s.plan,world:s.world,
      camera:film.lens(96),size:[h*16/9,h]})
    for (const [from,to] of [[-1,96],[96,96+1/24]]) {
      device.clear()
      await film.drawAt(v,from,to)
      const r = v.inspect()
      console.log(compute,h,r.renderSize,r.outputSize,r.metrics['render.resource.allocated.bytes'],
        device.commands.filter(c=>['compute','raster'].includes(c.kind)).length,r.execution.warnings,
        r.resources.map(x=>x.id+'='+x.size.slice(0,2).join('x')).join(' '))
    }
  } finally { renderer.dispose() }
}
JS
```

</details>
