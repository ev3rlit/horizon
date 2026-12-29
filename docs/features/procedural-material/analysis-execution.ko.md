# 절차적 머티리얼 01 · 실행과 베이킹

[01 Ultra 분석 요약](analysis.ko.md) · 2026-12-27 · `ae3583aa3897` · [제안서 23~29장](proposal.ko.md#23-operation-실행-분류) · [MapSynth의 표면과 실행 계약](mapsynth.ko.md#everlight-제안서-보강안)

**기존 실행 계획으로 평면 필드의 작성·재사용·다시 읽기를 시험할 수 있다.** 같은 입력을 바꿔 보니 갱신 정책에 따라 재계산 횟수가 달랐다. 한 장을 타일로 나누면 같은 경계 높이에서 기울기가 달라졌고, 원본에서 두 갈래로 만든 마스크를 바꿔 끼우면 업로드가 누락됐다. 이 세 동작을 먼저 구분해야 직접 평가와 베이킹의 품질과 비용을 비교할 수 있다.

## 한 선언에서 어디까지 갈 수 있는가

| 경로 | 현재 확인한 동작 | 콘크리트 시편에서 확인할 조건 |
| --- | --- | --- |
| CPU 표본 | [`SpatialField`](../../../packages/rendering/src/features/field/node.ts#L5-L27)는 1~4성분, 지면·입체 공간을 구분한다. [`evaluateField`와 `rasterizeField`](../../../packages/rendering/src/features/field/evaluate.ts#L68-L112)는 점별 평가와 지정 높이의 XZ 단면을 제공한다. 격자 간격이 표본 폭이다. | 좌표와 폭을 일치시켜 **같은 연산의 값**을 비교한다. [CPU 참조 렌더러의 장면 입력](../../../packages/reference/src/scene.ts#L7-L26)은 RGB 반사율 배열이다. 이 입력만으로 법선·거칠기·높이를 포함한 PBR의 참값을 얻을 수 없다. |
| 직접 평가 | [재질 노드](../../../packages/rendering/src/features/material/node.ts#L10-L29)는 WGSL 식과 의존성을 담는다. [`field.slot`](../../../packages/rendering/src/features/material/field.ts#L227-L230)은 공간 필드의 스칼라 값을 [기울기와 소실 분산이 0인 상수](../../../packages/rendering/src/features/material/shaders/field.ts#L9-L22)로 읽는다. | 수분 마스크 값은 이렇게 전달할 수 있다. 높이만 넘기면 경사 정보가 빠진다. [표준 텍스처 경로](../../../packages/rendering/src/features/material/surface.ts#L355-L371)처럼 경사 출처를 하나로 정하고 법선과 높이를 중복 적용하지 않는지 본다. |
| 굽기와 읽기 | [`bakeField`](../../../packages/rendering/src/features/field/declare.ts#L238-L322)는 지면 필드를 영속 텍스처에 쓰는 이미지 패스와 선형 조회 슬롯을 선언한다. 입체 입력은 거부한다. [`hostField`](../../../packages/rendering/src/features/field/host.ts#L229-L274)는 CPU에서 원래 연산을 평가한다. | CPU 재평가값과 GPU의 보간·양자화된 텍셀을 구분한다. GPU 결과는 [`readback`](../../../packages/rendering/src/host/execute.ts#L74-L83)으로 읽는다. [최종 표면](../../../packages/rendering/src/features/material/shaders/matter.ts#L168-L184)에서 이미 빠진 높이와 필터 적용 전 거칠기를 어느 지점에서 내보낼지 02에서 정한다. |

## 그래프와 갱신 주기

[계획 컴파일러](../../../packages/rendering/src/compile/plan.ts#L133-L164)는 읽기·쓰기와 순환을 검사한 뒤 [관측되는 출력부터 거슬러](../../../packages/rendering/src/compile/plan.ts#L783-L809) 필요한 패스를 남긴다. `pass.image`는 [장치와 출력 조건](../../../packages/rendering/src/compile/plan.ts#L763-L778)에 따라 fragment 또는 compute로 실행한다. 여러 층이나 색상 출력 한도가 걸린 경우 compute 가능 여부를 확인한다. [구현 선택](../../../packages/rendering/src/compile/select.ts#L72-L90)은 선언 순서상 지원되는 첫 후보를 쓰고, 후보가 없으면 거부한다. [계획 시험](../../../packages/rendering/tests/plan.test.ts#L253-L358)에는 WebGL 2에서 compute 전용 후보 거부, 필수 생산자 누락, 5개 출력의 픽셀당 40바이트가 시험 프로필의 32바이트를 넘는 사례가 있다. 따라서 여러 PBR 채널을 한 번에 쓰는 안과 나눠 쓰는 안의 성립 조건을 별도로 확인해야 한다.

**수분을 0 → 1 → 1로 바꾼 결과**를 아래에 재현했다. [두 장치 프로필](../../../packages/rendering/tests/graph-fixtures.ts#L30-L57) 모두 소비자가 없으면 `unused`, 읽기를 붙이면 `fragment → readback`이다. [기록 장치](../../../packages/rendering/tests/host-kit.ts#L177-L195)에서 compute를 켜고 끈 두 경우 모두 굽기 명령의 누적 횟수는 기본 `once`에서 1·1·1, `onDemand`에서 1·2·2였다. 해제 후 남은 핸들은 각 0개다. **실제 픽셀과 장치 시간은 측정하지 않았다.**

```sh
(cd packages/rendering && node --import tsx --input-type=module <<'JS'
import { bakeField, fields, gridOf } from './src/features/index.ts'
import { compilePlan, render, pass, update } from './src/index.ts'
import { webgpu, webgl, documentOf } from './tests/graph-fixtures.ts'
import { setup, run } from './tests/host-kit.ts'
const area = gridOf({size:[1,1], spacing:1/512})
const id = 'field.test.wet.map'
for (const policy of [undefined,update.onDemand()]) {
  const bake = bakeField('test.wet', fields.input('wet'), {area,range:[0,1],slot:true,precision:'full',update:policy})
  const doc = render.define('trial',bake,documentOf(pass.readback('export',{from:id,to:'data'})))
  for (const caps of [webgpu, webgl])
    console.log(caps.backend,compilePlan(bake,caps).culled[0].reason,compilePlan(doc,caps).passes.map(p=>p.method))
  for (const compute of [true,false]) {
    let wet=0
    const kit=setup({recording:{compute}, modules:[{id:'input',inputs:{wet:()=>wet}}]})
    try {
      const v = await kit.view({document:doc})
      console.log(policy?.kind ?? 'once',compute,[0,1,1].map((w,i)=>{wet=w;run(v,1,i);return kit.work(id).length}))
    } finally {kit.renderer.dispose();console.log(kit.device.live.length);kit.device.dispose()}
  }
}
JS
)
```

[갱신 판정](../../../packages/rendering/src/compile/schedule.ts#L499-L562)과 [분할 게시 시험](../../../packages/rendering/tests/schedule.test.ts#L115-L169)을 재사용할 수 있다. 정적 골재와 변하는 수분을 서로 다른 주기에 두고, 여러 프레임에 걸쳐 만든 채널은 처음 읽은 입력 판으로 함께 게시하는 안을 검토한다. [프레임 예산](../../../packages/rendering/src/compile/schedule.ts#L379-L435)은 실행할 부분의 개수다. 이 값으로 GPU 밀리초 상한을 보장할 수 없다.

## 경계와 분기 편집

아래는 [MapSynth 비교에서 제안한 경사면 분할](mapsynth.ko.md#everlight-제안서-보강안)을 Everlight CPU 격자에서 재현하고 같은 원본에 서로 다른 편집을 가한 결과다.

| 입력 | 관찰 | 판정 |
| --- | --- | --- |
| 높이 `h=x`인 폭 1 m 경사면, 간격 1/512 m | [양끝을 포함](../../../packages/rendering/src/features/field/raster.ts#L49-L66)해 전체 513열, 좌우 각 257열이다. 경계 x=0에서 높이는 모두 0이지만 x 기울기는 전체 1, 왼쪽 0.5, 오른쪽 0.5다. 왼쪽에 오른쪽 이웃 한 열을 더하면 1로 돌아온다. | [중앙차분에서 바깥 좌표를 경계에 고정](../../../packages/rendering/src/features/field/raster.ts#L203-L225)한 결과다. 이 한 표본 여유는 해당 차분에만 유효하다. 필터 연쇄·밉·반복 경계는 각각 필요한 이웃 범위를 계산하고, 전역 연결 영역이나 순서 있는 퇴적은 별도로 비교한다. |
| 원본 → A → B. A와 B는 같은 원본의 서로 다른 한 칸에 각각 1을 더한 결과다. | A와 B의 첫 편집 위치 값 차이는 1이지만 [`changedRegion(B,A)`](../../../packages/rendering/src/features/field/raster.ts#L111-L155)는 `null`이다. [업로드 경로](../../../packages/rendering/src/features/field/host.ts#L89-L115)에서 프레임별 전송 면적은 263169·1·0텍셀, 쓰기 명령은 누적 1·2·2회였다. | 동일 계보와 같은 버전 번호로 두 분기를 구분하지 못했다. 후보 전환 때 직계 변경임을 증명할 수 없으면 전체 갱신하는 안과 후보별 자원을 분리하는 안을 비교한다. 연속 편집의 [부분 업로드](../../../packages/rendering/tests/field.test.ts#L200-L214)는 유지해야 한다. |

```sh
(cd packages/rendering && node --import tsx --input-type=module <<'JS'
import { fields, gridOf, rasterizeField, rasterGradient, sampleRaster, editRaster, changedRegion, fieldHost, rasterFeature } from './src/features/index.ts'
import { setup, run } from './tests/host-kit.ts'
const d = 1/512
const ramp = (size,x) => rasterizeField(fields.coordinate('x'),gridOf({size:[size,1],spacing:d,center:[x,0]}))
const base = ramp(1,0)
for (const r of [base,ramp(.5,-.25),ramp(.5,.25),ramp(.5+d,-.25+d/2)])
  console.log(r.columns,sampleRaster(r,0,0),rasterGradient(r,0,0)[0])
const edit = x => editRaster(base,{x,y:0,width:1,height:1},v=>v+1)
const a=edit(1), b=edit(2)
console.log(a.data[1] - b.data[1],changedRegion(b,a))
let next=base
const kit=setup({modules:[fieldHost({rasters:{mask:()=>next}})]})
try {
  const v=await kit.view({document:rasterFeature('mask',{size:[513,513]})})
  for (const [i,r] of [base,a,b].entries()) {
    next=r
    run(v,1,i)
    console.log(kit.all('writeTexture').length,v.inspect().metrics['render.field.uploaded'] ?? 0)
  }
} finally {kit.renderer.dispose();kit.device.dispose()}
JS
)
```

## 캐시와 측정의 경계

- [계획 캐시](../../../packages/rendering/src/compile/plan.ts#L56-L84)는 문서와 장치 역량을 키로 최대 32건을 보존한다. [파이프라인](../../../packages/rendering/src/host/pipelines.ts#L15-L63)과 [장치 저장소](../../../packages/rendering/src/host/storage.ts#L53-L99)는 사용자가 모두 놓으면 해제된다. 재질 후보를 바꿀 때 계획 재사용, 셰이더 재사용, 완성된 타일의 재사용을 따로 센다.
- [지면 창](../../../packages/rendering/src/features/terrain/window.ts#L227-L267)은 같은 공간의 두 격자를 함께 게시하고 [전송 대기열](../../../packages/rendering/src/host/uploads.ts#L75-L105)은 행 단위로 나눠 쓰며 저장소 세대를 검사한다. 원문 28장의 가상 텍스처에는 여전히 페이지 선택·퇴거·낮은 해상도 대체·재진입 시 복원 검증이 필요하다. 늦게 끝난 이전 후보의 타일이 새 판을 덮는 경우도 포함한다.
- [`inspectRender`](../../../packages/rendering/src/host/inspect.ts#L48-L107)에서 `frame`과 `gpuFrame`을 대조하고 [유효 시간 판정](../../../packages/rendering/src/device/shared/timing.ts#L16-L61)을 따른다. [WebGL 2 제출 전체 시간](../../../packages/rendering/tests/submission-timing.test.ts#L41-L61)을 개별 재질 비용으로 귀속하지 않는다. 미측정은 `null`로 유지한다. 메모리는 자원 명세 기반 추정치이며, [전송 바이트와 파이프라인 적중](../../../packages/rendering/src/host/view.ts#L1051-L1061)도 따로 기록한다.

## 기존 회귀 시험

저장소 루트에서 아래 명령을 실행해 121개 통과, 실패·건너뜀 각 0개를 확인했다. 위의 두 재현 코드는 이 수에 포함하지 않는다. 실기 WebGPU·WebGL 2, 전체 PBR 베이킹, EMSS, 장치별 비용과 상주량 검증은 남아 있다.

```sh
(cd packages/rendering && node --import tsx --test tests/field.test.ts tests/plan.test.ts \
  tests/schedule.test.ts tests/terrain-window.test.ts tests/inspect.test.ts \
  tests/submission-timing.test.ts tests/periodic.test.ts tests/device-recording.test.ts)
```
