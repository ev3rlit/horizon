# 여러 장치에서 같은 점프 의도 받기

## 키보드와 게임패드를 Jump에 연결하기

<!-- everlight {"key":"mapping","keywords":["semantic input","keyboard","gamepad","의미 입력","입력 매핑","점프"],"apiRefs":["everlight-engine/input#compile","everlight-engine/input#open","everlight-engine/device#keyboard","everlight-engine/pattern#pressed"]} -->

캐릭터가 움직일 때 스페이스바와 게임패드 아래쪽 버튼으로 점프를 요청해 보세요. 두 장치를 `Jump` 하나에 연결하면 게임에서는 같은 사건으로 점프 가능 여부를 판단합니다. 아래 선언을 `input.json`으로 저장하세요.

```json
{
  "kind": "semanticInput",
  "version": 1,
  "actions": [{ "id": "Jump", "type": "boolean", "aggregate": "any" }],
  "contexts": [
    {
      "id": "Character",
      "priority": 10,
      "active": true,
      "mappings": [
        { "id": "jumpKey", "from": "keyboard.Space", "to": "Jump", "trigger": { "op": "pressed" } },
        { "id": "jumpPad", "from": "gamepad.South", "to": "Jump", "trigger": { "op": "pressed" } }
      ]
    }
  ]
}
```

먼저 등록된 채널과 매핑을 확인하고 각각 가상 신호를 보내세요. 파일로 실행한 두 명령은 서로 독립된 세션에서 끝납니다. 두 결과 모두 `actionId`가 `Jump`이고 `phase`가 `triggered`인 사건이 하나 있어야 합니다.

```sh
everlight get input-channel --device keyboard
everlight describe input-channel gamepad.South
everlight get schema semantic-input --json
everlight validate input -f input.json
everlight inspect input-mapping Character -f input.json
everlight inject input keyboard.Space --raw --player p1 --value true -f input.json --json
everlight inject input gamepad.South --raw --player p1 --value true -f input.json --json
```

타입스크립트에서는 `device.keyboard(device.Key.Space)`와 `device.keyboard('Space')`가 같은 채널을 가리킵니다. 외부 문자열은 `device.source`의 결과를 확인한 뒤 사용하세요. [선언 검증 시험](../../../tests/semantic-tools.test.ts)에서 타입스크립트, JSON, YAML과 캔버스가 같은 계획을 만드는 과정을 확인할 수 있습니다.

## 편집 전후의 사건과 원인 비교하기

<!-- everlight {"key":"session","keywords":["semantic input","remap","replay","입력 편집","재생","입력 추적"],"apiRefs":["everlight-engine/input#Session.edit","everlight-engine/input#Session.injectRaw","everlight-engine/input#Session.advance","everlight-engine/input#replay"]} -->

에디터의 `?sample=semantic-input`에서 위 파일을 열고 미리보기와 적용을 차례로 실행하세요. 가상 키를 누르고 놓으면 같은 시간 구간에서도 두 사건을 각각 확인할 수 있습니다. 매핑을 바꾼 뒤에는 적용된 판본과 발생 시각을 함께 비교하세요. 선언이 유효하지 않거나 다른 편집으로 기준판이 바뀌면 마지막으로 적용된 판본이 유지됩니다.

실행 중인 세션은 로컬 소유자가 명령 레지스트리에 `inputResources(host)`를 연결하고 요청을 허용한 경우에만 조회합니다. 아래 예시는 소유자가 `local`의 1세대를 연결했고 현재 판본이 1일 때 사용합니다. 별도로 실행한 CLI가 에디터에 자동으로 접속하지는 않습니다.

```sh
everlight inspect input-plan --session local --generation 1
everlight preview input --session local --generation 1 --base 1 -f input.json
everlight edit input --session local --generation 1 --base 1 -f input.json
everlight inject input keyboard.Space --raw --value true --player p1 --sequence 1 --at-us 1000 --session local --generation 1
everlight trace input --session local --generation 1 --json
everlight record input --session local --generation 1 --kind semantic --output jump.json
everlight replay input jump.json --kind semantic --session local --generation 1
```

실행 중인 세션에 주입할 때는 마지막으로 확정한 시각 이후의 마이크로초와 다음 순번을 지정하세요. 소유자가 그 시각까지 `advance`를 호출하면 사건이 공개됩니다. 주입에는 명령 권한과 세션의 허용 정책이 모두 필요합니다. 파일 저장에는 추가로 작업공간 쓰기 권한과 새 파일 이름이 필요합니다.

입력 표본이 없어도 게임이 처리할 시각까지 `advance`를 호출하세요. 세션은 주입으로 유지 중인 입력의 `authorize`를 평가 시각에 다시 확인합니다. 허용이 끝나면 해당 입력의 기여를 제거합니다. 같은 동작을 물리 버튼으로도 유지하고 있다면 버튼을 놓을 때까지 동작이 유지됩니다. 복원과 원시 재생에는 소유자가 권한 정책을 다시 제공해야 합니다. 기록에 남은 거절은 재생할 때도 적용됩니다.

세션을 열 때 기록과 추적을 허용해야 해당 내용을 볼 수 있습니다. 원시 기록으로 매핑을 다시 평가하려면 기록이 시작된 선언을 사용하세요. 의미 기록은 입력 해석을 다시 실행하지 않고 사건의 순서와 수명을 검사합니다. `trace input`에 `--export prometheus` 또는 `--export otlp`를 붙이면 로컬 지표만 내보냅니다. 시간 누계는 Prometheus에서 초, OTLP에서 밀리초입니다. 측정 표본이 없는 입력 지연은 내보내지 않습니다.
