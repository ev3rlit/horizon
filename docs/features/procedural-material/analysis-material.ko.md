# 재질 선언을 저장하고 다시 합성하면 무엇이 남는가

[01 분석 요약](analysis.ko.md) · [실행한 코드](verification/analysis.probe.mts) · [콘크리트 원본](../../../examples/rendering/materials/concrete.ts) · [MapSynth 대조군](mapsynth.ko.md#everlight)

**이미 있는 재질 함수를 다시 합성하려면 `defineMaterial`을 호출하기 전의 `Surface`가 필요하다.** 저장할 때는 함수 호출과 입력을 남기는 방법이 가장 작았다. 선언을 깊게 펼친 JSON은 같은 중간 결과를 여러 번 담고, 다시 읽은 뒤에는 생성되는 셰이더까지 달라질 수 있다. 아래 수치는 이 차이가 나타난 한 사례다.

## 1. 한 시편에 대조군을 차례로 더했다

[기존 예제](../../../examples/rendering/materials/all.ts)는 바위·이끼·모래·자갈·금속·콘크리트 함수를 같은 `Surface`로 다룬다. [날씨 예제](../../../examples/rendering/materials/weather.scene.ts#L24-L61)에서는 바위에 이끼를 얹은 뒤 수분과 눈을 적용한다. 이 두 경로에서 가져온 공개 함수로 다음 대조군을 만들었다. [실제 선언](verification/analysis.probe.mts#L37-L58)과 같은 순서다.

```ts
const a = concrete({ seed: 7 })
const b = surface.with(a, {
  color: color.scale(surface.color(a), 0.9),
  roughness: field.curve(surface.roughness(a), [[0, 0], [0.88, 0.78431], [1, 1]]),
})
const l = surface.layers(b, layer(
  concrete({ seed: 27 }),
  field.smooth(surface.relief(surface.below()), 0.45, 0.15),
))
const wet = surface.wet(l, field.input('weather.rain'))
const material = defineMaterial('concrete', wet)
```

- **A · 기존 표면**. [기공과 균열](../../../examples/rendering/materials/concrete.ts#L38-L70)은 바탕색·상대 높이·차폐에 공유된다. 거칠기는 주로 큰 얼룩을 따른다. 0.5 m는 얼룩의 첫 옥타브 크기, 3 mm는 입자의 첫 옥타브 크기, 30 mm는 기공 배치 셀 간격이다. `cells.distance`는 셀 단위이고 반경 계수 상한 0.13은 이 간격에서 명목상 3.9 mm다. 실제 단면의 구멍 크기와 밀도에는 면 위치와 완화 함수도 관여한다.
- **B · 색과 거칠기만 변경**. A의 생성문 전체가 같은 순서로 남고 `matter_paint`와 `matter_polish`를 더한다. 색 배율과 곡선은 구조 보존을 확인하기 위해 고른 시험값이다. MapSynth의 분위수 보정을 재현한 값은 아니다. [`field.curve`](../../../packages/rendering/src/features/material/field.ts#L280-L335)는 증가하는 x가 필요하다. 같은 값 0.88을 서로 다른 두 출력에 대응시키면 거절했다. 공간적으로 일정한 거칠기의 분포를 바꾸려면 위치에 따라 달라지는 원인이 필요하다.
- **L · 구조가 다른 상층 추가**. 아래층의 낮은 부분을 골라 시드 27인 콘크리트를 덮는다. `surface.below()`는 [층을 쌓을 때](../../../packages/rendering/src/features/material/surface.ts#L373-L389) 직전 결과로 치환된다. 단독으로 내보내면 거절된다. `share`는 입력 마스크다. [실제 피복률](../../../packages/rendering/src/features/material/shaders/matter.ts#L92-L140)은 두 높이·깊이·경사와 픽셀 폭에도 의존한다. 이 시험은 재합성 가능성을 확인했다. 실제 미장 벽의 박리를 모델링한 후보 C는 아직 없다.
- **W · 동적 입력 추가**. `wet`은 L과 그 거칠기에서 추정한 다공성을 함께 읽는다. [물의 효과](../../../packages/rendering/src/features/material/shaders/matter.ts#L142-L166)는 바탕색·거칠기·경사·차폐·젖음에 걸친다. 고인 물은 위를 향한 면에 의존한다. 수평 시편의 결과를 수직 벽으로 그대로 옮길 수 없고, 시간에 따른 수분 축적은 외부 상태가 필요하다.

## 2. 같은 선언의 네 가지 저장 크기

[측정 코드](verification/analysis.probe.mts#L150-L213)는 공백 없이 직렬화한 UTF-8 바이트를 센다. 공유 노드는 자바스크립트 객체 동일성으로 셌다. 비교용 참조표는 각 노드를 한 번 기록하고 인수를 앞선 노드 번호로 바꾼 `{root, items}`다. 제품 형식으로 등록하지 않았다.

| 시편 | 공유 노드 수 | 중첩 JSON · B | 참조표 · B | 컴파일된 `Material` JSON · B | WGSL 본문의 `noise_fractal` 호출 수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 105 | 51,727 | 11,204 | 4,659 | 6 |
| B | 115 | 260,003 | 12,398 | 5,155 | 6 |
| L | 223 | 572,108 | 24,106 | 8,960 | 12 |
| W | 227 | 1,144,820 | 24,729 | 9,302 | 12 |

호출 원본을 따로 재면 `wall@1` 하나를 담은 `program`은 83 B다. 방과 재질 두 호출을 담은 [`rendering.source` 원본](verification/analysis.probe.mts#L68-L104)은 176 B다. 두 값 모두 함수 정의, 공통 셰이더, 월드·카메라, 엔진 코드가 외부에 있다. `Material`에도 공통 모듈 본문은 포함되지 않는다. [원문 30장](proposal.ko.md#30-저장-용량-목표)의 용량을 판단할 때는 새로 배포해야 하는 사용자 정의 함수, 참조한 공유 코드, 생성 맵·밉과 작업 중 메모리를 따로 세야 한다. **이 수치로 100 KiB 목표 달성이나 GPU 비용을 판정할 수 없다.**

### 저장 전후 셰이더가 달라진 이유

| W를 다시 만드는 방법 | `matter_cover` | `noise_fractal` | 재질 모듈 코드 · B |
| --- | ---: | ---: | ---: |
| 원본 객체 | 1 | 12 | 8,686 |
| 중첩 JSON을 다시 읽음 | 2 | 18 | 12,326 |
| 참조표를 다시 읽음 | 1 | 12 | 8,686 |

1. [`surface.wet`의 기본값](../../../packages/rendering/src/features/material/surface.ts#L390-L407)은 같은 L을 본체와 `surface.roughness(L)`에서 두 번 가리킨다. 일반 JSON을 읽으면 두 객체로 갈라진다.
2. [코드 생성기](../../../packages/rendering/src/features/material/node.ts#L113-L184)는 같은 객체를 재사용하며 일반 표현식은 같은 범위에서 생성된 문자열로도 합친다. `matter_cover`는 별도 분기와 내부 범위를 만든다. 두 번째 객체는 상층을 다시 출력한다. 결과 본문으로 만든 [모듈 ID](../../../packages/rendering/src/features/material/define.ts#L17-L39)도 바뀐다.
3. A·B·L은 각각 일반 JSON으로 왕복해도 같은 `Material`을 얻었다. W에서는 `structuredClone`, 참조표 왕복, 원본 호출 재전개가 모두 원래 `Material`을 복원했다. 다공성을 상수로 고정한 별도 실험에서는 두 번째 읽기가 사라진다. 다공성을 고정하면 재질 의미도 바뀌므로 원본을 보존하는 해결책으로 쓸 수 없다.

[기존 단순 층 시험](../../../packages/rendering/tests/material.test.ts#L31-L57)과 [렌더 문서 왕복 시험](../../../packages/rendering/tests/document.test.ts#L91-L113)은 계속 통과한다. 이번 반례는 **다시 참조되는 층의 중간 그래프**에서 발생했다. 생성문 개수는 정적 관찰값이다. 드라이버 최적화 이후 실행 횟수와 픽셀 차이는 측정하지 않았다.

### 공통 등록부에 전체 그래프를 반환하면 한도에 걸린다

[`library.expand`](../../../packages/engine/src/composition/library.ts#L180-L225)는 호출 입력과 전개 결과를 모두 검사한다. [공통 선언 순회](../../../packages/engine/src/declarations.ts#L1-L63)는 기본 깊이 64, 방문 수 250,000을 두고 공유 값을 등장할 때마다 센다. [대조 실험](verification/analysis.probe.mts#L106-L128)에서 A를 그대로 반환하는 등록 함수는 통과했다. W를 반환하면 `feature.expand`의 원인이 `declaration.limit`였다. 같은 함수를 신뢰하는 등록부 안에서 `defineMaterial`까지 적용해 얕은 결과를 반환하거나, 작은 인수만 전개해 호스트에서 합성하면 통과했다.

첫 경로는 기존 렌더 문서에 즉시 합류한다. 두 번째는 호스트가 `Surface`를 다시 조합할 기회를 준다. 두 경로 모두 호출 내부의 각 기공·균열을 다른 도구가 독립적으로 편집하려면 **원본의 인수와 중간 산출물 사이의 대응**이 더 필요하다. 선언 제한을 완화해도 중복 저장과 출처 문제는 남는다.

## 3. 어디에서 표면 정보를 읽을 것인가

| 위치 | 현재 값과 동작 | 합성·굽기 때 주의할 점 |
| --- | --- | --- |
| [`Field`](../../../packages/rendering/src/features/material/shaders/field.ts#L8-L55) | 값, 월드 공간의 m당 기울기, 필터가 제거한 경사의 평균제곱 `lost`를 운반한다. [노이즈](../../../packages/rendering/src/features/material/shaders/noise.ts#L108-L171)는 픽셀 폭에 따라 안 보이는 옥타브를 분산에 반영한다. | 같은 수식이라도 공간 도함수와 필터 결과까지 같아야 교체할 수 있다. 예를 들어 현행 `field_subtract(x,x)`는 값·기울기는 0, `lost`는 두 입력의 합이다. `lost>0`일 때 상수 0으로 접으면 다른 결과다. 이는 소스 식에서 얻은 반례이며 화면 차이는 미측정이다. |
| [`Matter`](../../../packages/rendering/src/features/material/shaders/matter.ts#L8-L42) | 상대 높이 `relief`, 깊이 `depth`(m), 세부 경사를 합친 `slope`와 기본 거칠기를 갖는다. | `surface.relief`로 읽은 기울기는 합성 경사를 `max(depth, 10⁻⁶)`으로 나눠 얻는다. 디테일 법선을 더했다면 높이 스칼라의 미분과 다를 수 있다. 물리 높이, 독립 법선, 방향 기준과 영점을 구분한다. |
| [`matter_finish`](../../../packages/rendering/src/features/material/shaders/matter.ts#L168-L183) | 법선을 만들고 `(roughness⁴ + lost)`를 포화시켜 네제곱근을 취한 뒤 안티앨리어싱을 적용한다. [최종 `Surface`](../../../packages/rendering/src/features/material/contract.ts#L54-L83)는 높이·깊이를 빼고 한 모델과 매개변수를 저장한다. | 고유 거칠기와 화면의 필터링 결과를 분리해야 한다. 이 시점의 법선만으로 절대 변위를 복원할 수 없다. [지형 재질](../../../packages/rendering/src/features/terrain/projected.ts#L10-L42)은 내부 `print(surface, 'matter')`로 같은 층을 이웃에서도 평가한다. 최종 변환 전 값을 꺼내는 선례다. |
| [텍스처에서 다시 읽기](../../../packages/rendering/src/features/material/surface.ts#L170-L195) | `texture.channel('height','r')`와 `field.slot`은 기울기가 0이다. `texture.height`는 [주변 표본으로 경사를 복원](../../../packages/rendering/src/features/material/shaders/mapping.ts#L143-L162)하며 `lost`는 0이다. `texture.slope`는 [밉에서 짧아진 법선](../../../packages/rendering/src/features/material/shaders/mapping.ts#L127-L142)으로 분산을 추정한다. | [`surface.standard`](../../../packages/rendering/src/features/material/surface.ts#L345-L370)는 높이 수준과 노멀 맵을 쓴다. 같은 경사를 높이와 법선에서 두 번 더하거나 필터 분산을 거칠기와 법선 밉에서 이중 반영하지 않는지 비교한다. |

**단위와 축의 대조군.** `quantity('cm', 0.6)`을 m로 변환하면 0.006이다. [현행 단위표](../../../packages/engine/src/units/catalog.ts#L6-L31)는 `mm`를 받지 않는다. `surface.of`의 숫자 깊이는 6과 0.006을 모두 허용한다. 6 mm를 뜻하는 제작 입력은 변환 없이 넘기면 1,000배 차이가 난다. 흑백 두 텍셀을 한 칸으로 줄인 [밉 계산](../../../packages/rendering/src/scene/images.ts#L10-L46)에서 첫 채널은 `color` 188, `data` 128이었다. 색 공간은 조명 비교 전에 고정해야 한다.

[MapSynth Y 반전 실험](mapsynth.ko.md)에서는 방향을 뒤집어도 기울기 크기 통계가 같았다. 이 엔진의 [UV 기저](../../../packages/rendering/src/features/material/shaders/mapping.ts#L28-L36)는 접선 부호를 반영하고 높이는 v가 감소하는 쪽을 표본으로 택한다. 같은 경사판에서 +u·−v 방향과 반전 배치의 기저를 기록하고, 기하 법선·높이 유래 경사·추가 노멀·최종 음영 법선을 순서대로 대조할 수 있다. [기존 두 API 화면 시험](../../../packages/rendering/tests/gpu/material-surfaces.test.ts#L93-L334)은 후속 실기 검증의 출발점이다.

## 4. 변경을 어디까지 전파하는가

- **구조와 값**. `gain`을 0.9에서 0.7로 바꾸면 리터럴과 모듈 ID가 바뀐다. 강우량은 [컨텍스트 확정값을 읽는 시험용 호스트](verification/analysis.probe.mts#L310-L366)가 `field.input`에 전달한다. 두 기록 장치에서 0 → 0.5 → 1이 실제 래스터 명령의 유니폼에 기록됐다. 뷰를 연 뒤 세 프레임 모두 같은 계획 객체를 유지하고 파이프라인을 추가로 만들지 않았다. 1.2는 거절되어 직전 값이 유지됐다.
- **읽기와 분기**. 상층의 마스크를 0으로 해도 `wall.absent` 공급자가 없으면 두 프로필 모두 뷰를 열 때 `render.missingInput`이다. [의존성 수집과 화면 미분](../../../packages/rendering/src/features/material/node.ts#L118-L185)은 분기와 별개다. 완전히 제거한 변형, 런타임 마스크가 0인 변형, 이미지 연산을 굽는 변형의 비용을 구분한다.
- **시드 범위**. 단일 `fbm`은 정수 1,000,000을 받는다. [기존 콘크리트](../../../examples/rendering/materials/concrete.ts#L3-L50)는 균열에 `seed+10`을 주고 곁가지에 다시 4를 더한다. 999,986은 성공하고 999,987은 실패했다. 이 상한은 이 예제의 현재 식에서만 나온다. 재질 함수별로 파생 시드의 유효 범위와 판본을 확인해야 한다. 새 층을 중간에 추가해도 다른 층의 배치가 바뀌지 않는지도 별도 검사가 필요하다.
