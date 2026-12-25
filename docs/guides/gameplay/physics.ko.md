# 벽과 기둥 사이에서 이동하기

[이동 선언](../../schemas/controller.schema.json)은 평면에서 원판 하나가 지나갈 수 있는 공간을 나타낸다. 발을 디딜 높이와 속도, 체력 소모는 호출하는 쪽이 정한다. 이동은 게임 상태나 시간을 바꾸지 않는다. 두 위치만 주면 화면 없이도 이동 결과와 첫 접촉을 조사할 수 있다.

## 통로 조립하기

갑판에 있는 원통과 난간, 이동식 칸막이를 묶는다. 작업이 끝나면 원통을 치우고 칸막이를 옮긴다. 표준 출력을 `deck.controller.json`으로 저장한다.

```js
import assert from 'node:assert/strict'
import { quantity, convert } from 'everlight-engine/units'
import {
  space,
  point,
  controller,
  slide,
  enclosure,
  post,
  block,
  obstacles,
  removeObstacle,
  replaceObstacle,
  compileControllerResult,
} from 'everlight-engine/physics'

const deck = space('Deck', 'm')
const at = (x, z) => point(deck, x, z)
const fittings = obstacles(
  block('screen', at(2, 1), at(2, 4)),
  post('drum', at(1, 3), quantity('m', 0.45)),
)
const shift = obstacles(
  enclosure('rail', at(0, 0), at(8, 6)),
  fittings,
  removeObstacle('drum'),
  replaceObstacle(block('screen', at(3, 1), at(3, 5))),
)
const visitor = controller('Visitor', deck, convert(quantity('cm', 25), 'm'), slide(4), shift)
const plan = compileControllerResult(visitor)
assert.ok(plan.ok)
const { open, cast, move } = plan.value
assert.deepEqual(open(at(1, 3)), { ok: true, value: true })
const first = cast(at(1, 2), at(5, 4))
assert.ok(first.ok && first.value)
assert.equal(first.value.fraction, 0.4375)
assert.deepEqual(first.value.contacts[0].normal, [-1, 0])
assert.deepEqual(first.value.contacts[0].point, at(3, 2.875))
const path = move(at(1, 2), at(5, 4))
assert.ok(path.ok)
assert.equal(path.value.state, 'slid')
assert.equal(path.value.legs.length, 2)
assert.deepEqual(path.value.position, at(2.75, 4))
assert.deepEqual(path.value.legs[0].hit, first.value)
console.log(JSON.stringify(visitor, null, 2))
```

- `block`은 두 꼭짓점 사이의 닫힌 직사각형이다. 두께가 0이어도 접촉하며 모서리에서는 원판 반지름만큼 둥글게 돌아간다. `post`는 원이고 `enclosure`는 안에 머물러야 할 직사각형이다. 경계를 스치거나 경계에서 멀어지는 이동은 허용한다. 여러 울타리를 쓰면 모든 울타리 안에 동시에 들어가야 한다. 편집 후 남은 울타리 사이에 원판이 들어갈 공통 구간이 없으면 `controller.clearance`로 거부한다. 장애물 때문에 통로가 끊기는지는 실제 이동으로 검사한다.
- `obstacles`는 다른 묶음·배열과도 합성된다. 같은 ID를 다시 쓸 때는 `replaceObstacle`로 교체한다. 편집 순서와 원래 선언의 경로는 `plan.value.steps`에 남는다. `controllerResult`는 조립할 때 이미 실패한 부품을 그대로 전달한다.
- 길이는 [단위 식](../language/units.ko.md)으로 조립한다. [공간 필드](../world/field.ko.md)와 같은 좌표계와 점을 쓴다. 좌표와 반지름의 절댓값은 최대 10¹²다. 반지름이 0 이하이거나 중심에서 경계까지의 차이를 구별할 정밀도가 부족하면 컴파일 또는 질의 중에 오류 데이터를 돌려준다.
- `open`은 원판을 놓을 수 있는지를, `cast`는 처음 진입하는 접촉 또는 `null`을 반환한다. 시작점이 이미 겹치면 `cast`와 `move`는 `controller.overlap`으로 거부한다. `error.context.id`와 `source`에 장애물과 원문 위치가 담긴다. `error.path`는 입력에서 고칠 위치다.
- `stop()`은 첫 접촉에 멈춘다. `slide(n)`은 남은 변위를 접선에 투영하며 최대 `n`번 방향을 바꾼다. 기본값은 6이고 1부터 32까지 허용한다. `arrived`는 목표 도달, `slid`는 방향을 바꾼 뒤의 이동 완료, `blocked`는 정지, `limit`은 방향 전환 횟수가 소진돼 마지막 접촉에 멈춘 상태다. `distance`는 실제 구간 길이의 합이다.
- 각 구간의 `hit.fraction`은 그 구간에서 **요청한** 변위 안의 비율이다. `hit.position`은 원판 중심이고 `contacts[].point`는 장애물과 맞닿은 점이다. 동시에 닿으면 ID, 법선 순서로 보고한다. 직선 구간 전체를 검사하며 충돌한 뒤 원호를 따라 회전하거나 다른 물체를 밀지 않는다. 공간 안의 이동하는 물체 사이 충돌은 다루지 않는다.

YAML을 생성할 때 같은 점과 좌표계를 여러 번 재사용한다면 `yaml`의 `stringify(visitor, { aliasDuplicateObjects: false })`로 기록한다. 엔진은 선언을 읽을 때 별칭을 따라가지 않는다. JSON과 YAML에서 삭제·교체할 ID의 자동완성은 그 단계까지 존재하는 장애물만 보여 준다. 정의로 이동하면 가장 최근에 해당 ID를 추가하거나 교체한 위치가 열린다.

## 같은 경로를 파일로 검사하기

다음 요청을 `cross.yaml`로 저장한다.

```yaml
from: { space: { id: Deck, unit: m }, x: 1, z: 2 }
to: { space: { id: Deck, unit: m }, x: 5, z: 4 }
```

```sh
everlight-inspect --schema=controller
everlight-inspect deck.controller.json
everlight-inspect deck.controller.json --input=cross.yaml
```

입력 없이 검사하면 `controller.obstacles`에 남은 두 장애물이 나타난다. `--input`을 주면 `movement`에 두 구간과 마지막 위치가 나온다. `--ir`은 편집 전·후 부품을 모두 담은 직렬화 가능한 선언을 반환한다. `--inspector`로 [표시할 값](../tools/inspection.ko.md)을 고를 수 있다. 3차원 구와 구의 첫 접촉에는 [공간 질의](../language/domains.ko.md)를 사용한다.

## 이동 기록에서 장애물 찾기

`everlight-engine/review`의 `reviewer().validate(doc)`는 마지막에 남은 형상과 편집 순서를 반환한다. `reviewer().preview({ ...doc, move })`에 `{ from, to }`를 주면 `controller.movement`에서 이동 결과와 각 접촉의 원문 범위를 읽을 수 있다. `doc`에는 파일 이름 `name`과 형식 `format`, 원문 `text`를 넣는다. `contact.source.start.offset`부터 `end.offset` 직전까지가 최종 장애물 선언이다. 어느 편집에서 교체했는지는 `steps`의 `source`와 `previous`로 확인한다.

프로젝트 CLI에서도 `everlight preview source -f deck.controller.json --move cross.yaml --json`으로 같은 결과를 읽는다. `everlight explain controller -f deck.controller.json --input cross.yaml --json`이 돌려주는 설명과 `controller` 값이 같다. 막힌 곳에서 출발하면 `controller.overlap`의 첫 진단은 `cross.yaml`의 `from`, 다음 진단은 장애물의 원문을 가리킨다. 요청 좌표에만 문제가 있는 경우에는 그 입력 파일만 표시한다.

## Studio에서 걸어 볼 경로 정하기

**선언 검사**에서 이동 선언을 열고 **검사 실행**을 누른다. 평면도에서 가로는 X, 아래쪽은 Z다. 출발과 목표 좌표는 입력란에서 바꾸거나 **출발** 또는 **목표**를 선택하고 지도 위를 누른다. 처음 제안한 위치에는 장애물이 있을 수 있다. **경로 검사** 전까지는 이동하지 않는다.

회색 점선이 요청한 변위다. 민트색 선은 실제로 진행한 구간이며 주황색 점은 접촉 당시 원판의 중심이다. **접촉** 목록은 장애물 표면의 좌표와 법선을 보여 준다. 접촉을 선택하면 해당 원문이 선택된다. **장애물 편집**의 **이전** 버튼으로 교체 또는 삭제 직전 형상도 찾을 수 있다. **여기서 출발**을 누르면 마지막 위치를 다음 이동의 출발점으로 사용한다. 이 과정은 선언 원문과 열린 월드를 바꾸지 않는다.
