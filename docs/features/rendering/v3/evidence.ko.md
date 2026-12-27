# 렌더링 v3 · 01 분석과 재현 근거

[목차](README.md) · [진행 기록과 재현 명령](progress.ko.md) · [우선순위](development.ko.md) · [공동 01](../../execution/v2/integration-prompt.ko.md)

**물가에서 먼저 결정할 두 가지는 지면 보간과 어떤 판까지 늦춰도 되는지다.** 동일한 격자에서 수심 11 cm 판정이 뒤집힌다. 60 fps에서 기본 분할 세 주기를 모두 8 Hz로 돌리려면 초당 136부분이 필요하다. 프레임당 한 부분씩으로는 하늘·구름 그림자·구름이 각각 5.0·3.4·2.9 Hz로 완성됐다.

이번에 직접 실행한 것은 CPU·기록 장치 검사와 로컬 원자료 검산이다. 장치 관련 수치는 [이전 04](../../execution/measurements/quality.ko.md)와 [이전 05](../../execution/measurements/verification.ko.md)의 M1 Max 한 대에서 얻은 기록이다. 아래의 **02 쟁점**은 다음 단계의 결정 대상이다.

## RD-00 · 지면과 수심

[지형 실험](black-sand.ko.md)의 첫 명령을 실행했다. `compileField`로 만든 XZ 높이장의 미터 단위 표본을 [fieldRaster](../../../../packages/rendering/src/integration/binding.ts)로 보냈다. 4×4 격자의 각 행은 `[0, 0, 0.4, 0.4]`, 간격은 1 m, 경계는 clamp다. 수역 안에서 수위를 0.2 m로 두고 `max(0, 수위 − 지면)`을 계산했다. 11 cm는 보간 차이가 드러나도록 고른 시험 경계다.

| (x, z) = (1.25, 1.5) | 지면 m | 수심 m | 수심 > 0.11 m |
| --- | ---: | ---: | --- |
| 게임 Field 읽기 | 0.1 | 0.1 | 거짓 |
| `sampleRaster` 선형 | 0.10000000149 | 0.09999999851 | 거짓 |
| [groundOf.height](../../../../packages/rendering/src/features/terrain/query.ts) 3차 | 0.08125000121 | 0.11874999879 | 참 |

**독립 기대값.** `t = x − 1`이고 1 ≤ x ≤ 2일 때 선형 높이는 `0.4t`, 이 네 표본을 지나는 근접 3차 높이는 `0.4(0.5t + 1.5t² − t³)`다. 두 식은 표본점과 가운데에서 같고 x = 1.25·1.75에서 3차가 선형보다 각각 1.875 cm 낮고 높다. 전역 오프셋으로는 둘을 동시에 맞출 수 없다.

**근접 지형 대조.** 4×4는 질의용이다. [layoutOf](../../../../packages/rendering/src/features/terrain/levels.ts)는 한 패치에 8칸을 요구하는 아래 설정에서 4×4를 거부한다. 같은 경사를 9×9로 늘리자 `choosePatches`가 (1, 1)에 레벨 −3을 선택했다. 다섯 점 모두 위 수식과 10⁻⁶ m 이내였다. [terrain_point](../../../../packages/rendering/src/features/terrain/draw.ts)의 격자점 직접 읽기와 중간점 보간을 코드에서 확인했다. 이 검사는 패치 선택과 CPU 곡면까지만 검증한다. GPU 변위·세부 높이·삼각형 내부·거리 단계 전환은 미확인이다.

<details>
<summary>9×9 패치 선택과 다섯 지점의 독립 검산 명령</summary>

저장소 루트에서 공용 빌드 뒤 실행한다. 내부 함수는 패치 선택을 관찰하는 데만 사용한다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { axis, lattice, space, scalarField, compileField, point } from 'everlight-engine/field'
import { range } from 'everlight-engine/units'
import { fieldRaster } from '@everlight/rendering/integration'
import { groundOf, sampleRaster } from '@everlight/rendering/features'
import { layoutOf, createRelief, updateRelief, clearance, rangesOf, choosePatches } from './packages/rendering/src/features/terrain/levels.ts'
const s = space('ford','m'), options = {quads:8,refinement:3,closeDistance:0}
assert.equal(layoutOf({columns:4,rows:4,spacing:1},options),null)
const a = axis(0,8,9), row = [0,0,...Array(7).fill(0.4)]
const h = compileField(scalarField(lattice(s,a,a),'m',Array(9).fill(row).flat(),{edge:'clamp'}))
const out = fieldRaster(h,{id:'bed',quantity:'height',components:['y'],
  port:{direction:'both',space:'ford',range:range('m',-1,1)},domain:{space:s,axes:['x','z']}})
assert(out.ok)
const raster = out.value, layout = layoutOf(raster,options)
assert(layout)
const relief = createRelief(layout), eye = {x:1.25,y:1,z:1.5}
updateRelief(relief,raster,{x:0,y:0,width:9,height:9})
const patches = choosePatches(relief,rangesOf(relief,0.01),eye,
  {clearance:clearance(relief,eye,0),pad:0,limit:256})
assert(patches.some(p=>p.x===1 && p.z===1 && p.level===-3))
for (const x of [1,1.25,1.5,1.75,2]) {
  const h1 = h.read(point(s,x,eye.z)), h3 = groundOf(raster).height(x,eye.z)
  assert(h1.ok)
  const t = x-1, exact = 0.4*(0.5*t+1.5*t*t-t*t*t)
  assert(Math.abs(h3-exact)<1e-6)
  assert(Math.abs(h1.value.value-0.4*t)<1e-6)
  console.log(x,h1.value.value,h3,(h3-h1.value.value)*100)
}
JS
```

</details>

**02 쟁점.** 접촉의 기준 높이와 허용 오차를 먼저 정한다. 게임의 선형 보간을 선택하면 근접 지형을 맞출 경로가 필요하다. 3차를 선택하면 게임의 수심·접촉·경계 검사에도 동일한 연산을 제공해야 한다. [waterQuery.height](../../../../packages/rendering/src/features/water/query.ts)는 수역 밖이나 수위 부재 시 `null`을 반환하고 안에서는 흐름과 파동 변위를 반영한다. 파도가 있는 수면과 게임의 수심, 수역 밖과 내부의 깊이 0, 카메라 거리와 무관한 접지를 각각 검증할 입력이 필요하다.

## RD-00 · 하늘·구름 그림자·구름의 분할 예산

[두 번째 명령](black-sand.ko.md)은 [하늘](../../../../packages/rendering/src/features/atmosphere/index.ts)·[그림자](../../../../packages/rendering/src/features/cloud/shadow.ts)·[구름](../../../../packages/rendering/src/features/cloud/dome.ts)의 4·6·7분할을 각각 8 Hz로 둔 독립 64×64 주기 세 개와 공통 소비자를 사용한다. `compilePlan → createSchedule → scheduleFrame`을 실행하고 첫 1초를 제외한 10초간 `charged` 합과 `completed === frame` 횟수를 따로 셌다.

| 표시 fps | 예산 / 프레임 | 10초 공급 상한 | 실제 차감 | 하늘 완성 | 그림자 완성 | 구름 완성 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 | 1 | 600 | 600 | 50 | 34 | 29 |
| 60 | 2 | 1,200 | 1,200 | 80 | 72 | 64 |
| 60 | 3 | 1,800 | 1,360 | 80 | 80 | 80 |
| 60 | 4 | 2,400 | 1,360 | 80 | 80 | 80 |
| 30 | 3 | 900 | 900 | 79 | 49 | 42 |
| 30 | 5 | 1,500 | 1,360 | 80 | 80 | 80 |
| 24 | 6 | 1,440 | 1,360 | 80 | 80 | 80 |

**독립 기대값.** 세 주기 모두 10초에 80회씩 완성하려면 `80 × (4 + 6 + 7) = 1,360`부분이 필요하다. 일정한 프레임당 예산의 산술 하한 `ceil(136 / fps)`는 60·30·24 fps 순서로 3·5·6이다. [스케줄러](../../../../packages/rendering/src/compile/schedule.ts)는 최초 완성본을 예산 차감 없이 만들고 이후 대기와 선언 순서 등을 고려한다. 예산 1에서는 분할 수가 많은 구름이 가장 적게 완성됐다. 차감은 창 경계의 미완성 작업도 포함한다.

**02 쟁점.** 표의 하한이 실제 장면까지 보장하는 값인지, 먼 환경의 빈도나 분할을 낮출지 비교할 조건을 정한다. 의존 관계와 뷰 수요, 프레임 간격의 흔들림, 갱신 중 입력 변경에 따른 최장 지연은 이 표에서 확인할 수 없다. 실제 장면의 게시 이력은 RD-05에서 따로 본다.

## RD-01 · 장치 응답 중단 경로

[사고 기록](../v1/progress.ko.md#gpu-멈춤)에는 여러 헤드리스 Chrome과 밤 장면·구름 검사가 겹쳤다. 인과관계는 미확정이다. [gpu](../../../../examples/rendering/execution/measure/gpu.ts)는 임시 폴더에 `everlight-execution-gpu.lock`을 배타 생성하고 프로세스 목록을 검사한다. `call`과 `measure`에 제한 시간이 있다. 이 보호가 다른 모든 실기 진입점을 막는지는 미확인이다.

- **이번 재현** · [기록 장치 명령](progress.ko.md)의 `record`에서 컴퓨트 사용·대체 경로 모두 Field 0.2 → 0.8, 하늘 완료 번호 1·1·1·1·5·5, 평가 61회였다. `pixels=null`, 하늘 출력 배열은 비어 있다. CPU 기대는 초기 1회와 120 Hz × 0.5초의 합이다. 기록 장치와 호스트의 기존 해제·지연 쓰기 검사도 통과했다.
- **이전 실기** · 05가 단색 Field → 작은 하늘 → 셀 → 320×180 낮까지 직렬로 통과했다. 이번에는 브라우저와 장치를 열지 않았다.
- **02 쟁점** · 잠금 충돌은 신규 실행 0건, 시간 초과나 장치 손실은 다음 단계·재시도 0건을 모의 실패로 확인할 범위를 정한다. 실기는 한 담당자·잠금 하나·한 API·한 장면으로 제한하고 소형 25초, 시작 55초, 프레임 15초를 적용한다. 마지막 정상 프레임과 자원을 보존한다. 밤 장면과 전체 GPU 묶음은 계속 제외한다.

## RD-02 · 타이머의 귀속과 결측

[기존 자료 검산](progress.ko.md)의 제출 번호와 아래 원자료 판독으로 새 뷰 네 개의 첫 프레임을 하나씩 빼고 `4 × 30 = 120`건을 API별로 셌다. 모든 후속 프레임은 단일 제출이다. [day의 meter](../../../../examples/rendering/execution/measure/day.ts)는 새 표본이 마지막 제출 번호와 일치할 때만 사용하고 여러 제출이면 전체 시간으로 채택하지 않는다.

| 05 기본 낮 장면 | 후속 유효 | 결측 | 관측 번호가 현재 제출과 다름 |
| --- | ---: | ---: | ---: |
| WebGPU | 120 | 0 | 0 |
| WebGL 2 | 1 | 119 | 119 |

WebGL 2에서 일치한 표본은 첫 측정 뷰의 순번 2, 제출 34, 25.351666 ms 한 건이다. 이전 04의 **별도 160×90 진단** 31건에서 쿼리 합을 ms로 환산해 벽시계 시간을 빼면 10.274291~99.931208 ms다. 이전 문서의 상한 99.94 ms와 원자료의 소수 둘째 자리 반올림값 99.93 ms는 약 0.01 ms 다르다. 05의 119건에 같은 원인을 적용할 근거는 없다.

[Timer.begin·collect·evaluate](../../../../packages/rendering/src/device/webgl2/timer.ts)는 대기 4건에서 새 쿼리를 건너뛰며, 전체와 패스를 번갈아 측정해 중첩을 추정한다. `judgeOverlap`의 합/전체 비가 1.5 초과면 중첩, 1.25 미만이면 분리, 사이는 미정이다. `disjoint`는 대기를 무효화한다. [measuredFrame](../../../../packages/rendering/src/device/shared/timing.ts)은 시간 구간을 검사해 벽시계 +0.35 ms를 넘는 값을 기각한다. 이전 값만 남는 여러 경로를 원자료만으로 구별할 수 없다.

**02 쟁점.** 세션·장치 세대가 다른 동일 번호, 역순 도착, 다중 제출, 장치 손실에서 원래 제출 외 귀속은 0건이어야 한다. 유효와 사유별 결측의 합은 120이다. 타이머 번호를 바꾼 보관본 검사는 기각됐다. 세대 교체·역순 응답의 모의 주입은 남았다. 두 번 모두 ≥114/120이라는 [계획](development.ko.md)의 실기 목표는 이번에 판정하지 않았다. API 간 장치 속도 비교는 보류한다.

## RD-03 · 실제 자갈 재질과 16점 대조군

[실제 지면](../../../../examples/rendering/physical/materials.ts)의 물기·이끼 아래 [자갈](../../../../examples/rendering/materials/gravel.ts)은 좌표를 변형하고 흔들림 0.85를 적용한다. 큰 자갈은 크기 0.065·시드 300, 작은 자갈은 크기 0.0208·시드 310이다. [cells_find·cells_edge](../../../../packages/rendering/src/features/material/shaders/noise.ts)는 인접 후보에서 최근접 두 점을 구한 뒤 방향과 저장 거리에서 경계 기울기를 만든다.

[셀 검사](../../../../examples/rendering/execution/measure/cells.ts)의 `reference`는 간격 1, 흔들림 0, x 차이가 가장 큰 동률 없는 16점이다. 둘째 점은 x축 이웃이므로 두 벡터의 길이, 거리 차의 절반과 그 기울기를 직접 계산할 수 있다. 이번 `cells`는 16개 기대값과 출력 묶음 `[2,1]`을 만들었고 `passed=null`이다. 이전 05에서 두 API가 세 부동소수점 출력의 허용 오차 10⁻⁵를 통과했다.

**04에서 남긴 실제 재질 진단색을 다시 읽었다.** 320×180, (113, 148)에서 다음 값이 나온다. [진단 코드](../../execution/measurements/changes.json)와 아래 명령을 사용했다.

| 진단값 | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| `pixelprobe` 픽셀 크기·폭 R/G | 0.5271 / 0.7379 | 0.5271 / 0.7379 |
| `waterprobe` 물기 R | 0.9047 | 0.9047 |
| `waterprobe` 완화량 변환 A | 0.1294 | 0.9490 |
| `argsprobe` 최근접 방향 길이 / 저장 거리 변환 G | 0.5029 | 0.5029 |
| `argsprobe` 두 번째 방향 길이 / 저장 거리 변환 R | 0.5029 | 1.0000 |

`s/(1+s)` 변환과 8비트 진단색을 거친 값이다. 파일의 `.f32`만 보고 포화된 1.0000에서 원래 비를 역산할 수 없다. 05의 동일 API 04 대비 RGB `31 × 320 × 180 × 3 = 5,356,800`채널은 전부 일치했다. API 간 평균 절대 오차 3.58779, p99 54, 최대 103단계는 남았다. 최대점은 프레임 6의 (263, 140) 빨강이다. 04의 방향 벡터 후보는 API 간 평균을 0.09548로 낮췄으나 기존 WebGL 2 정지 화면을 약 2.957단계 바꿔 기각됐다.

**02 쟁점.** 160×90 대조와 320×180의 진단점·이웃에서 실제 좌표, 셀 ID 두 개, 벡터와 저장 거리, 경계 기울기, 물기와 조명을 양쪽 셰이더에서 손실 없이 비교할 순서를 정한다. 최초 불일치가 후보 선택·수치 계산·코드 생성·장치 중 어디인지는 미확인이다. 동률과 양쪽 인접 입력, 동일 API 보존 검사가 필요하다.

<details>
<summary>이전 04·05 원자료가 있는 경우에만 실행하는 타이머와 진단색 판독</summary>

```sh
node --input-type=module <<'JS'
import {readFileSync as read} from 'node:fs'
const A='artifacts/execution-04/evidence/', B='artifacts/execution-05/'
const json=p=>JSON.parse(read(p))
for(const api of ['webgpu','webgl2']){
  const frames=json(B+api+'-base.json').data.runs
    .filter(r=>r.role==='measure').flatMap(r=>r.sequence.slice(1))
  const good=frames.filter(f=>f.submissions.length===1 && f.submissions[0]===f.timed
    && f.observed===f.timed && Number.isFinite(f.gpu))
  console.log(api,frames.length,good.length,frames.filter(f=>f.observed!==f.submissions[0]).length)
  if(good.length===1) console.log(good[0].seq, good[0].timed, good[0].gpu)
  for(const name of ['waterprobe','pixelprobe','argsprobe']){
    const b=read(A+name+'-'+api+'-base.json.frames/gbuffer.albedo.f32')
    console.log(name,Array.from({length:4},(_,i)=>b.readFloatLE(4*(4*(148*320+113)+i)).toFixed(4)))
  }
}
const late=json(A+'diagnose-webgl2.json').stats.diagnostics
  .filter(r=>r[0]==='evaluate').map(r=>r[6]/1e6-r[3])
console.log(late.length,Math.min(...late),Math.max(...late))
JS
```

</details>

## RD-04 · 해상도와 비용

[day 설정](../../../../examples/rendering/execution/measure/day.ts)과 `mock base 1`은 320×180 한 뷰다. `half`는 160×90이다. [장면 선언](../../../../examples/rendering/physical/wide.scene.ts)의 크기만으로 전체 해상도에서 측정했다고 볼 수 없다. 이번에 예열·측정 각 31요청에서 명령은 4,716개씩이다. [05 실기](../../execution/measurements/verification.ko.md)의 후속 제출 / 유휴까지 p50은 WebGPU 6.235 / 28.520 ms, WebGL 2 7.195 / 36.630 ms다. 두 수치 모두 모니터 표시 간격을 알려 주지 않는다.

**02 쟁점.** 1280×720은 320×180의 16배, 1920×1080은 36배 픽셀이다. 뷰포트·장치 픽셀 비율·내부·출력 크기와 캡처 크기를 대조하고 해상도마다 예열 31, 측정 첫 4·후속 120, 별도 캡처 31을 독립 두 번 확보하는 조건을 정한다. 제출·동기화·장치·표시 간격·업로드를 따로 집계해야 한다. 고해상도 시간, 실제 상주량과 주행 성능은 미확인이다.

## RD-05 · 환경 갱신과 가까운 반응

[기록 장치 검산](progress.ko.md)의 `mock base 1` 두 실행에서 8 Hz·4분할 하늘은 최초 즉시 완성 후 순번 8·10·12·14에 한 부분씩 진행했다. 입력 채집 → 완성 순번은 0 → 0, 8 → 14, 16 → 22, 24 → 30이다. 예를 들어 21번 표시에서 마지막 완성본은 입력 8이므로 13프레임 전이다. 풍속이 바뀐 15번 이후의 입력을 처음 반영한 완성본은 22번으로 7프레임 늦다. 주기 시작, 작업 완료, 반영한 입력의 나이를 따로 확인했다.

[04 설정 비교](../../execution/measurements/quality.ko.md)에서 60 Hz·1분할 대비 30 Hz·1분할은 최대 1프레임 늦었다. 반사 너비 64에서 국소 최대 손실은 두 API 각각 91·29단계였다. 이 수치는 기존 낮 장면에 한정된다.

**02 쟁점.** 하늘 분할 중에는 입력을 고정하고 완성본만 바꿀 때 물 반사와 그림자가 어느 판을 허용할지 정한다. 카메라·바퀴·물보라는 입수 확정 직후의 첫 정상 표시 요청에서 따로 검증해야 한다. 같은 크기의 60 Hz 참조와 정지·이동 오차, 물가와 바위 윤곽 누락을 분리해 볼 조건이 필요하다. 고정된 입력의 이력이 같아도 실제 화면의 국소 손실은 미확인이다.

## RD-06 · 확정본과 두 뷰

**기존 연산을 쓸 수 있는 범위.** [지형 분석](../../../../packages/rendering/src/features/terrain/flow.ts)의 `drainageArea`와 `spreadArea`는 각각 최급경사 한 방향과 여러 방향의 집수 면적을 계산한다. `slopeRaster`·`curvatureRaster`·`wetnessRaster`는 모래톱과 바위의 재질 마스크 후보를 만든다. `lakeDepth`는 웅덩이를 채운 깊이이고 `wetnessRaster`는 지형 습윤 지수다. 흐르는 물의 수위와 바퀴가 남긴 젖음은 별도의 확정 입력이 필요하다.

[수류](../../../../packages/rendering/src/features/water/flow.ts)는 경사·수심에서 `slopeFlow`, 경로·폭에서 `pathFlow`를 구성한다. 같은 격자 위의 속도와 깊이는 `balanceFlow`로 마른 영역을 피해 보정할 수 있다. `rapidFoam`은 유속과 수심으로 급류의 거품을 추정한다. 바퀴 접촉으로 생긴 물보라를 이 값에서 추론하면 정지한 얕은 물에서의 입수를 놓친다. [반사](../../../../packages/rendering/src/features/water/mirror.ts)·[안개](../../../../packages/rendering/src/features/fog/ground.ts)는 화면에서 깊이와 채택 판을 확인할 소비자다. 이 경로의 조합과 화면 결과는 아직 검증하지 않았다.

| 재사용 경로 | 이번 확인 | 02에서 구분할 반례 |
| --- | --- | --- |
| [createWorldBinding·linkRendering](../../../../packages/rendering/src/integration/binding.ts) | 세대별로 Operation 결과와 Field를 게시하고 `pin`으로 완전한 입력을 고정한다. `fieldRaster`는 현재 미터 단위 XZ, 동일 간격, 선형·clamp, 한 채널을 전량 복사한다. | 지면만 새 판이고 수위·젖음이 이전 판인 경우, 변환 실패와 복원 전 세대 유입 |
| [openPresentation](../../../../packages/rendering/src/integration/presentation.ts) | `committedThrough`와 생산자 시각을 대조하며 같은 순번 재시도는 고정본을 유지한다. 완료 순번의 뷰 목록·순서를 바꾸면 `render.frameIdentity`다. | 새 요청의 두 카메라 순서 교체와 같은 요청 변조를 구분하고 복원 직후 첫 입력을 확인 |
| [createDisplayGroup](../../../../packages/rendering/src/integration/group.ts) | 뷰 수요를 모아 공유 작업을 한 번 실행한다. 기존 [그룹 검사](../../../../packages/rendering/tests/group.test.ts)는 두 번째 뷰 거절·불확실한 공유 제출·복구를 다룬다. | 명백한 제출 전 실패에서 성공한 형제와 공유 작업의 재제출 0건, 결과 불명에서 자동 재시도 0건 |
| [물](../../../../packages/rendering/src/features/water/query.ts)과 [지면](../../../../packages/rendering/src/features/terrain/query.ts) | 고정 좌표의 CPU 질의와 기존 지형·물 검사가 통과했다. | 입수 전후, 수역 밖, 중복 채집, 젖음 변경 중 분할, 물가에서 저장·재개, 모래톱·바위 가림 |

`record`의 여섯 요청에서 컴퓨트와 대체 경로 모두 물리 순번 0·15·16·19·21·60, 분할 진행 0·1·2·3·0·1, 완성 번호 1·1·1·1·5·5였다. [integration 검사](../../../../packages/rendering/tests/integration.test.ts)와 그룹 검사는 각각 통과했다. 한 확정본이 입수·물보라·두 뷰 제출·장치 완료·픽셀까지 이어지는 검사는 공동 02에서 고정 입력을 정한 뒤 진행한다. 새 레벨과 실제 주행 G1~G7은 [데모 단계](../../execution/v2/demo-prompt.ko.md)에 남겨 둔다.
