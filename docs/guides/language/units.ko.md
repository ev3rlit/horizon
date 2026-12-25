# 단위가 있는 계산

`everlight-engine/units`에서 거리와 시간으로 속도를 계산한다. `per`가 만든 식은 JSON으로 보관하거나 다음 연산의 입력으로 쓸 수 있다. `measureResult`가 선언 전체를 검사하고 단위가 붙은 값 또는 오류를 돌려준다.

```js
import assert from 'node:assert/strict'
import { meters, grid } from 'everlight-engine/streaming'
import { duration } from 'everlight-engine/time'
import { distance, elapsed, per, times, convert, quantity, measureResult } from 'everlight-engine/units'

const speed = per(distance(meters(100)), elapsed(duration('5s')))
const copy = JSON.parse(JSON.stringify(speed))
assert.deepEqual(measureResult(copy).value, quantity('m/s', 20))
assert.deepEqual(measureResult(convert(speed, 'km/h')).value, quantity('km/h', 72))

const length = measureResult(times(speed, elapsed(duration('4s'))))
assert.ok(length.ok)
assert.equal(grid(meters(length.value.value)).size, 80)

const gravity = per(quantity('N', 12), convert(quantity('g', 3000), 'kg'))
assert.deepEqual(measureResult(gravity).value, quantity('m/s2', 4))
```

`distance`는 격자에서 쓰던 양의 `Meters`, `elapsed`는 게임 시간의 `Seconds`를 받는다. 부호가 있는 변위나 음의 속도는 `quantity('m', -2)`, `quantity('m/s', -3)`으로 표현한다. 시간은 기간으로 계산한다. 날짜와 시간대가 필요한 경우 [게임 시계](time-and-data.ko.md)를 이용한다.

## 연산과 변환

- 길이와 시간처럼 더할 수 있는 값은 `sum`과 `difference`의 두 입력 단위를 맞춘다. 미터에 센티미터를 더하려면 `sum(distance(meters(1)), convert(quantity('cm', 50), 'm'))`로 선언한다. 온도는 아래에서 측정값과 변화량을 구분한다.
- `convert`는 같은 물리량 사이에서만 허용된다. 길이 `m·cm·km`, 시간 `s·ms`, 질량 `kg·g`, 속도 `m/s·km/h`, 각도 `rad·deg`, 온도 `degC·K`를 지원한다.
- 단위를 더 큰 눈금으로 바꿀 때는 두 눈금의 비율로 나눈다. 예를 들어 `10.8 km/h ÷ 3.6 = 3 m/s`다. 계산식·신호의 허용 범위·게임 실행에서 같은 순서로 환산한다. 부동소수점 오차를 허용한다는 이유로 포트의 경계를 넓히지 않는다. 이전에 생성한 게임의 곱셈 명령은 그대로 실행된다. 선언에서 다시 빌드하면 일부 값의 마지막 자릿수가 달라질 수 있다.
- `times`와 `per`는 아래 식의 양쪽 곱셈 순서와 역방향 나눗셈을 지원한다. `m/s2`는 m/s²이다. 예를 들어 거리를 속도로 나누면 시간이다. 표의 단위로 먼저 변환한다.

| 첫째 인수 | 둘째 인수 | 곱 |
| --- | --- | --- |
| `m/s` | `s` | `m` |
| `m/s2` | `s` | `m/s` |
| `m/s2` | `kg` | `N` |
| `Hz` | `s` | `ratio` |

온도 측정값을 제외하면 같은 단위끼리 나눌 때 `ratio`를 얻고 `ratio`를 곱하거나 나누어 크기를 조절할 수 있다. `normalized`는 중간값을 포함해 0 이상 1 이하라는 보장이 필요할 때 쓴다. `remap`은 입력과 출력의 의미를 함께 지정하는 선형 변환이다. 두 구간의 폭이 양의 유한수여야 하며 입력이 범위를 벗어나면 거부한다. 시작과 끝은 출력 구간의 양 끝값으로 정확히 옮긴다.

```js
import assert from 'node:assert/strict'
import { quantity, range, accelerationRange, remap, measureResult } from 'everlight-engine/units'

const gravity = x => remap(quantity('normalized', x), range(0, 1), accelerationRange(2, 20))
assert.deepEqual(measureResult(gravity(0.5)).value, quantity('m/s2', 11))
const invalid = measureResult(gravity(1.5))
assert.equal(invalid.error.code, 'unit.normalized')
assert.deepEqual(invalid.error.path, ['source', 'value'])
```

## 기온과 온도차

`celsius(0)`은 0 °C, `kelvin(273.15)`는 273.15 K를 나타낸다. 두 눈금의 기준점은 273.15만큼 떨어져 있고, 1 °C의 변화는 1 K의 변화와 같다. [NIST SI 지침 8.5절](https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-8)에 따라 변화량에는 기준점 이동을 적용하지 않는다. 문서에서는 온도차를 `deltaK`로 보관한다.

```js
import assert from 'node:assert/strict'
import { celsius, kelvin, temperatureDelta, difference, sum, convert, measureResult } from 'everlight-engine/units'

const rise = difference(celsius(8), celsius(-12))
const forecast = sum(celsius(-5), rise)
assert.deepEqual(measureResult(rise).value, temperatureDelta(20))
assert.deepEqual(measureResult(convert(forecast, 'K')).value, kelvin(288.15))
const tooCold = measureResult(difference(kelvin(2), temperatureDelta(3)))
assert.equal(tooCold.error.code, 'unit.absoluteZero')
```

같은 눈금의 두 측정값을 빼면 부호가 있는 온도차를 얻는다. 여기에 비율을 곱하거나 측정값에 더할 수 있다. 두 측정값을 더하거나 측정값을 직접 배율로 조절하면 `unit.operation`으로 거부한다. `convert`로 두 눈금을 맞춘 뒤 빼야 한다. 측정값과 구간의 양 끝은 절대 영도(0 K, −273.15 °C) 이상이어야 한다. [신호 연결](signals.ko.md)도 같은 검사와 환산식을 사용한다.

[공간 필드의 `sample`](../world/field.ko.md)도 단위 식을 만든다. 예를 들어 `convert(sample(air, here), 'K')`는 해당 위치의 기온을 보간한 뒤 켈빈으로 읽는다.

## 제작 파일 검사

다음을 `cruise.yaml`로 저장해 `everlight-inspect cruise.yaml`을 실행하면 `value`에 `{ "kind": "quantity", "unit": "m/s", "value": 20 }`이 들어간다. `--ir`은 검증한 원식을 출력한다.

```yaml
kind: per
left: {kind: quantity, unit: m, value: 100}
right: {kind: quantity, unit: s, value: 5}
```

[JSON Schema](../../schemas/measure.schema.json)와 `everlight-inspect --schema=measure`는 문서 구조를 설명한다. `measureResult`와 검사기는 피연산자 간의 관계도 검사한다. 잘못된 단위 합산은 `unit.mismatch`, 다른 물리량으로의 변환은 `unit.conversion`, 지원하지 않는 곱셈이나 나눗셈은 `unit.operation`이다. 분모가 0이면 `math.divideByZero`가 `right`를 가리킨다. 계산은 JavaScript 유한수로 진행하고, 산술 결과가 무한대로 넘치면 `math.nonFinite`를 반환한다. 부호 있는 0은 직렬화 전후를 맞추기 위해 0으로 통일한다.
