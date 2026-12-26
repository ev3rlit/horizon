# 검은 모래 지형의 실시간 렌더링 기준과 반례

[렌더링 v3 우선순위](development.ko.md) · [3D 주행 검증 조건](../../execution/v2/integration.ko.md) · [엔진 공동 개발](../../execution/v2/integration-prompt.ko.md) · [통합 후 데모](../../execution/v2/demo-prompt.ko.md) · [원 제안 제17장](../v1/proposal.ko.md)

능선에서 확인한 얕은 물길을 차로 직접 건널 수 있어야 한다. 검은 모래톱, 물길과 바위의 배치가 가까이서도 이어지고 바퀴가 물에 닿는 순간 반응해야 한다. 그동안 하늘과 구름이 여러 프레임에 걸쳐 완성되어도 운전이 끊기지 않는지 본다.

## 영상에서 관찰한 것과 새 레벨의 시험

참고 영상은 Lazy Luigi가 Death Stranding의 도입부에서 영감을 받아 만든 [BLACK SAND](https://www.youtube.com/watch?v=VH3x7Suqvrs)다. 아래 시각의 원본 화면을 브라우저에서 확인했다. 관찰한 화면과 Everlight에서 제안하는 구현을 구분한다. 영상만으로 내부 주기, 실제 GPU 비용이나 알고리즘을 추정하지 않는다.

| 원본의 관찰 지점 | 화면에서 확인한 관계 | 주행 중 검증할 항목 |
| --- | --- | --- |
| [0분 05초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=5s) | 검은 평원을 가르며 물길이 갈라지고 합쳐진다. 밝은 수면과 어두운 모래톱이 멀리서 경로를 드러낸다. | 능선에서 본 두 갈래의 합류점을 지도 없이 찾아 내려간다. 상공·근접·역방향 시점에 같은 분기와 합류가 있어야 한다. |
| [0분 27초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=27s)와 [0분 41초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=41s) | 돌출된 암석, 이끼 덮인 면과 작은 밝은 입자가 서로 다른 크기로 보인다. | 바위를 스치며 달릴 때 실루엣·이끼 경계·차량 가림이 유지되는지 본다. 정지한 지점에서도 젖은 면과 마른 면의 반사 차이를 확인한다. |
| [0분 55초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=55s) | 젖은 절벽의 밝은 모서리 아래로 계곡이 안개에 가려진다. | 카메라를 계곡 위아래로 이동한다. 안개가 전경 바위에 번지거나 깊이 경계가 따라오지 못하는지 본다. |
| [1분 09초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=69s) | 먼 산과 낮은 안개, 돌이 흩어진 어두운 평원, 이동체 뒤의 흔적이 함께 보인다. | 같은 경로를 저속·고속으로 통과한다. 지면의 떨림과 먼 암석의 갑작스러운 교체, 하늘 갱신 때의 프레임 지연을 분리한다. |
| [1분 32초](https://www.youtube.com/watch?v=VH3x7Suqvrs&t=92s) | 바퀴 바로 아래에서 물이 튀고 수면에는 어두운 반사가 남는다. | 한 바퀴만 먼저 닿는 대각선 진입을 만든다. 첫 접촉 위치, 물보라 발생점과 반사 위치를 따로 대조한다. |

[렌더링 제안서 제17장](../v1/proposal.ko.md)에 나온 검은 모래 평원·이끼 암석·빙하 하천·협곡을 한 구간에 연결한다. 실제 과제는 같은 공간을 어느 방향으로든 주행할 수 있는 원본 레벨 제작이다. 기존 장면의 자산·배치·카메라 경로를 그대로 옮기지 않는다. 전체 해양·폭풍·대륙 스트리밍은 후속 범위다.

## 통합 후 데모 03에서 조립할 순서

개발 중인 기능이 모두 `main`에 반영된 뒤 [통합본을 확인](../../execution/v2/integration.ko.md#데모-착수-조건)하고 실제로 이용 가능한 공개 연산과 아래 후보를 대조한다.

| 순서 | 기존 엔진에서 꺼내 쓸 부분 | 진행 조건 |
| --- | --- | --- |
| 1. 지형과 물길 | [지형 분석](../../ta/04-analysis.ko.md), [배수·경사·곡률](../../../../packages/rendering/src/features/terrain/flow.ts), [거리별 지형 상세도](../../../../packages/rendering/src/features/terrain/levels.ts) | 시드와 높이 자료로 분기·합류와 모래톱을 만든다. 수로 폭·표고·두 횡단선의 수심 단면을 저장하고 같은 좌표를 게임에서 조회한다. |
| 2. 표면과 바위 | [재질 합성 예](../../../../examples/rendering/terrain/ground.ts), [장면 인스턴스](../../../../packages/rendering/src/scene/index.ts) | 모래의 색 한 값으로 전부 칠하지 않는다. 경사·높이·젖음에 따라 거칠기, 잔자갈·밝은 모서리와 이끼 분포를 조절한다. 저각도에서 바위 실루엣과 바퀴 접지 그림자를 확인한다. |
| 3. 물과 접촉 | [수류와 거품](../../../../packages/rendering/src/features/water/flow.ts), [수면 질의](../../../../packages/rendering/src/features/water/query.ts), [반사](../../../../packages/rendering/src/features/water/mirror.ts) | 지도에 있는 수역과 수면 기준은 확정본에서 얻는다. 표시용 파형과 흐름은 같은 좌표에서 비교한다. 물에 들어간 바퀴 위치로 물보라를 내고 마른 모래에는 내지 않는다. |
| 4. 공기와 빛 | [대기](../../../../packages/rendering/src/features/atmosphere/index.ts), [구름 그림자](../../../../packages/rendering/src/features/cloud/shadow.ts), [구름 돔](../../../../packages/rendering/src/features/cloud/dome.ts), [지면 안개](../../../../packages/rendering/src/features/fog/ground.ts) | 하늘·구름의 완성 판과 지면·물·안개가 참조한 광학 깊이 판을 추적한다. 한 프레임 안에서 같은 공유 지도를 서로 다른 판으로 읽지 않는다. |
| 5. 실시간 통합 | [표시 그룹](../../../../packages/rendering/src/integration/group.ts)과 [주기 실행](../../../../packages/rendering/src/compile/schedule.ts) | 최초 표시, 정상 주행, 급회전, 프레임 공백, 정지 중 카메라 이동과 재개를 비교한다. [RD-01](development.ko.md)의 허용 범위 내에서만 실기를 실행한다. |

재사용할 것은 연산과 계약이다. 지형 자료, 마스크, 수로 배치와 차량은 게임에 둔다. 지형 분석을 렌더링 도구에서 수행한다면 결과를 좌표계·단위·경계·시드·버전이 있는 데이터로 내보낸다. 게임이 매 틱 렌더링 패키지나 GPU를 호출해야 하는 구조를 피한다.

## RD-00 실험 A · 같은 격자에서 바퀴가 다르게 잠기는 경우

두 실험 모두 저장소 루트에서 Node 24와 설치된 의존성을 사용한다. 먼저 `npm run build:core`로 공개 엔진 빌드를 갱신한다.

[엔진의 스칼라 Field](../../../../packages/engine/src/field/scalar.ts)와 [렌더링 직접 변환](../../../../packages/rendering/src/integration/binding.ts)은 선형 보간으로 연결할 수 있다. 그 격자를 [지형 질의](../../../../packages/rendering/src/features/terrain/query.ts)에 넣으면 기본 경로가 3차 보간을 한다. [근접 지형 그리기](../../../../packages/rendering/src/features/terrain/draw.ts)에도 3차 보간 경로가 있다. **같은 격자·같은 판이라는 사실만으로 같은 높이가 보장되지 않는다.**

`f3e3d7e7`, Node 24.18.0에서 아래 CPU 실험을 실행했다. 4×4 격자의 모든 행은 `[0, 0, 0.4, 0.4]` m다. (1.25, 1.5)에서 엔진의 높이는 0.1 m, 선형 래스터는 약 0.1 m, `groundOf`는 약 0.08125 m였다. 수면을 0.2 m로 두면 수심 차이는 **1.875 cm**다. 임시 판정선 0.11 m를 사이에 두고 결과가 갈린다. 이 값은 실제 게임의 수심 설정이 아니다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { axis, lattice, space, scalarField, compileField, point } from 'everlight-engine/field'
import { range } from 'everlight-engine/units'
import { fieldRaster } from '@everlight/rendering/integration'
import { groundOf, sampleRaster } from '@everlight/rendering/features'
const s = space('ford','m'), grid = lattice(s,axis(0,3,4),axis(0,3,4))
const h = compileField(scalarField(grid,'m',Array(4).fill([0,0,0.4,0.4]).flat(),{edge:'clamp'}))
const out = fieldRaster(h,{id:'bed',quantity:'height',components:['y'],
  port:{direction:'both',space:'ford',range:range('m',-1,1)},domain:{space:s,axes:['x','z']}})
assert(out.ok)
const p = h.read(point(s,1.25,1.5))
assert(p.ok)
const linear = sampleRaster(out.value,1.25,1.5,{filter:'linear'})
const cubic = groundOf(out.value).height(1.25,1.5)
assert(Math.abs(p.value.value-linear)<1e-6)
assert(Math.abs(cubic-0.08125)<1e-6)
assert(0.2-linear<0.11 && 0.2-cubic>0.11)
console.log(p.value,{linear,cubic,depthLinear:0.2-linear,depthCubic:0.2-cubic})
JS
```

**02에서 선택할 것**. 접촉 구역에 명시적인 공통 선형 표본 경로를 둘지, 같은 3차 보간을 게임과 지형에 제공할지 비교한다. 기존 필터 의미를 전역으로 바꾸지 않는다. 근접 변위·테셀레이션·삼각형 내부에서 생기는 오차는 CPU 표본과 분리해 측정한다. 장식용 미세 요철과 파도는 게임 수심 판정에서 분리한다. 모서리, 격자점, 셀 내부와 수역 안팎에서 표본을 대조한다. 제안 기준은 위 작은 격자의 CPU 표본 오차 ≤10⁻⁶ m, 주행 구역의 표시 지표와 기준 접점 간 높이 차이 ≤1 cm, 입수·이탈 분류 차이 0건이다.

[Field 격자 한도](../../../../packages/engine/src/field/scalar.ts)와 현행 단일 채널·동일 간격 제약을 지킨다. 예를 들어 129×129점, 간격 2 m이면 한 변 256 m인 시험 구역을 표현할 수 있다. 공동 03에서는 작은 격자로 접촉을 검증한다. 실제 지형 크기와 원경 상세도는 통합 후 지원하는 채널과 타일 처리 범위를 확인해 데모 02에서 정한다.

## RD-00 실험 B · 세 주기를 함께 켰을 때

코드의 기본 설정은 대기 하늘 8 Hz·4부분, 구름 그림자 8 Hz·6부분, 구름 돔 8 Hz·7부분이다. 세 주기를 계속 요구하고 갱신을 빠짐없이 끝내려면 초당 `8 × (4 + 6 + 7) = 136`부분이 필요하다. 60 fps에서 프레임당 두 부분이면 초당 120부분이므로 부족하다. `ceil(136 / fps)`는 평균 처리량을 맞추기 위한 하한이다. 각 부분의 장치 비용이나 완료 기한까지 보장하지 않는다.

[기존 스케줄러 시험 도구](../../../../packages/rendering/tests/graph-fixtures.ts)로 세 개의 독립된 64×64 주기를 구성했다. `f3e3d7e7`, Node 24.18.0에서 첫 1초를 제외하고 10초를 측정했다. 최초 완성은 정상 분할 예산 차감과 다르게 처리하므로 별도다. 아래는 실제 스케줄러와 **단순화한 패스**의 완료 수다. 실제 장면의 GPU 시간이나 공유 자원 의존성은 측정하지 않았다.

| 표시 요청/초 | 프레임당 부분 예산 | 10초간 차감 | 하늘 / 그림자 / 돔 완료 횟수 | 8 Hz 목표 |
| ---: | ---: | ---: | ---: | --- |
| 60 | 1 | 600 | 50 / 34 / 29 | 모두 미달 |
| 60 | 2 | 1,200 | 80 / 72 / 64 | 두 주기 미달 |
| 60 | 3 | 1,360 | 80 / 80 / 80 | 횟수 충족 |
| 60 | 4 | 1,360 | 80 / 80 / 80 | 횟수 충족 |
| 30 | 3 | 900 | 79 / 49 / 42 | 모두 미달 |
| 30 | 5 | 1,360 | 80 / 80 / 80 | 횟수 충족 |
| 24 | 6 | 1,360 | 80 / 80 / 80 | 횟수 충족 |

```sh
node --import tsx --input-type=module <<'JS'
import { compilePlan, createSchedule, cycle, extent, scheduleFrame, update } from './packages/rendering/src/index.ts'
import { color, documentOf, image, read, show, webgpu, write } from './packages/rendering/tests/graph-fixtures.ts'
const names = ['air','shadow','dome']
const doc = documentOf(...names.flatMap((id,i) => [
  color(id,{size:extent.fixed(64,64)}),
  cycle(id+'.update',{update:update.frequency(8),parts:[4,6,7][i],interpolate:true}),
  image(id+'.make',{cycle:id+'.update',writes:[write(id)]})
]),color('out'),image('use',{reads:names.map(id=>read(id,{blend:true})),writes:[write('out')]}),show('out'))
const plan = compilePlan(doc,webgpu)
for(const [fps,budget] of [[60,1],[60,2],[60,3],[60,4],[30,3],[30,5],[24,6]]) {
  let state = createSchedule(plan), charged=0
  const done = [0,0,0]
  for(let i=0;i<11*fps;i++){
    const frame = i+1
    const r = scheduleFrame(state,{frame,time:i/fps,delta:1/fps,budget,
      sizes:{render:[64,64],output:[64,64]}})
    state = r.state
    if(i<fps) continue
    for (const d of r.decisions) {
      charged+=d.charged
      if(d.completed===frame) done[names.indexOf(d.id.split('.')[0])]++
    }
  }
  console.log({fps,budget,charged,done})
}
JS
```

## 실제 주행에서의 선택 기준

**렌더링 01~03**에서 두 CPU 실험을 재현하고 필터·완료 기한과 대체 정책을 정해 기존 장면에서 검증한다. **데모 03**에서 실제 주행 시각별 요구·실행·보류·완료·입력 판과 표시 픽셀을 기록한다. 위 표의 부분 수를 그대로 전역 기본값으로 설정하지 않는다.

| 작업 | 우선할 시각 | 예산이 부족할 때 |
| --- | --- | --- |
| 지면 높이·수심·바퀴 접촉 | 게임의 고정 기한과 확정 판 | 밀린 진행을 기록한다. 화면을 위해 게임 틱을 생략하지 않는다. |
| 차량·카메라·근거리 물·물보라 | 첫 정상 표시 요청과 현재 표시 시각 | 접촉 사건은 한 번 전달한다. 카메라 이동, 물결과 반사 투영은 매 프레임 갱신한다. |
| 배수·수로·암석 배치 | 레벨 생성과 해당 지표 판 변경 | 정적 계산을 재사용한다. 시점별 가시성과 상세도 선택은 계속 갱신한다. |
| 하늘·구름 돔·구름 그림자 | 각 주기의 입력을 고정한 완성 시각 | 이전 완성본을 유지하고 늦어진 이유를 보고한다. 먼 환경의 주기·크기·분할을 한 조건씩 변경한다. |
| 지면 안개와 대기 합성 | 현재 뷰의 깊이·시점, 허용된 환경 완성 판 | 저해상도 결과를 확대할 때 바위 윤곽과 수면 경계의 번짐을 검사한다. |

[렌더링 04](development.ko.md#04의-완료와-중단)는 기존 장면을 사용한다. 실제 주행에서는 [데모 04](../../execution/v2/integration.ko.md#game-timing)의 한도 안에서 다음을 비교한다. 이 실험으로 후보 한도를 늘리지 않는다.

1. 품질 기준은 같은 API·해상도에서 동일한 논리 시각과 카메라를 사용한다. 60 Hz·1부분 참조는 고정 시각별 화면 비교용이다. 실기가 제한되면 미검증으로 남긴다. 분할의 효과는 **같은 8 Hz에서 한 번에 갱신할 때와 나누어 갱신할 때**를 별도로 대조해야 한다.
2. 동일 입력의 30초에 대해 125 ms마다 돌아오는 기한과 실제 완성 프레임을 각각 표시한다. 기한 전후의 프레임 간격과 평소 간격, p95·p99·최악값, 주기별 미완료 횟수, 포착한 입력부터 첫 게시까지의 시간을 비교한다. 8 Hz를 요청했지만 8 Hz로 완성하지 못한 경우를 드러낸다. 60 fps에서 125 ms는 7.5프레임이므로 고정된 8프레임마다 표본을 뽑지 않는다.
3. 프레임마다 어떤 갱신이 겹쳤는지, 실제로 차감한 부분 수와 제출·동기화 비용을 분리한다. 지면·수면·안개가 구름 그림자 입력을 공유할 때의 대기도 기록한다. 그림자와 돔의 갱신이 늦어져도 차량 접점과 즉각 반응을 희생하지 않는다.

**데모 05**에서는 지형 보간 하나, 수면 판 하나, 분할 중 입력 하나를 바꾼 반례를 독립 검사기로 검출한다. 두 API에서 근경·원경·물 접촉과 프레임 지연을 따로 판정한다. 타이머 결측을 제외하고도 알 수 있는 결과와 장치 시간이 필요한 결론을 구분한다.
