# 실행 중인 멀티 월드 조작

`live-world` 명령은 실행 호스트가 발급한 세션 파일로 같은 관리 API에 연결한다. `world` 파일과 단일 시뮬레이션의 `--session`은 기존 명령으로 다룬다. Node.js 24에서 저장소 루트를 프로젝트로 열고, 호스트가 인쇄한 프로젝트 상대 경로를 `LIVE`에 넣는다. 예시의 `game@1`은 이름이 game이고 세대가 1인 실행을 가리킨다. 실제 주소는 먼저 목록에서 읽는다.

```sh
everlight list live-worlds --live "$LIVE" --json
everlight create live-world trial --from battle --seed 71 --live "$LIVE" --json
everlight start live-world trial@4 --live "$LIVE" --json
everlight pause live-world game@1 --live "$LIVE" --json
everlight step live-world game@1 --ticks 30 --live "$LIVE" --json
everlight inspect live-world game@1 --live "$LIVE" --json
everlight profile live-world game@1 --live "$LIVE" --json
everlight graph live-world game@1 --live "$LIVE" --json
everlight trace live-world game@1 --live "$LIVE" --json
```

저장 슬롯은 관리자 수명 동안 유지된다. `snapshot`의 JSON 응답에서 `value`는 다른 런타임의 `restore`에 넘길 수 있는 저장본이다. `fork`로 만든 실행은 수동으로 진행한다. 외부 효과는 `requests`에서 확인한다. 아래 `attack@5`는 생성 응답의 실제 주소로 바꾼다.

```sh
everlight snapshot live-world game@1 --slot before --live "$LIVE" --json
everlight fork live-world attack --from before --live "$LIVE" --json
everlight post live-world attack@5 --event attack --live "$LIVE" --json
everlight step live-world attack@5 --ticks 60 --live "$LIVE" --json
everlight requests live-world attack@5 --live "$LIVE" --json
everlight diff live-world --from before --to attack@5 --live "$LIVE" --json
printf '%s' '{"steps":60,"inputs":[{"step":0,"event":"attack"}]}' | everlight replay live-world --from before --file - --live "$LIVE" --json
everlight dispose live-world attack@5 --live "$LIVE" --json
everlight restore live-world game@1 --from before --live "$LIVE" --json
everlight forget live-world before --live "$LIVE" --json
```

`restore`와 `reset`은 세대를 바꾼다. 새 주소를 응답에서 읽고 `resume`, `stop`, `dispose`에 사용한다. 대상 이름만 주고 복원하면 새 실행을 등록하며 이미 있는 이름에는 실패한다. 연결은 `connect live-world 경로명 --from 발신자주소 --to 수신자주소`로 해당 수명에 한해 허용한다. `disconnect`도 같은 인자를 받는다. `context live-world --key language --value en`은 런타임 설정을 변경한다. 주소를 지정하면 해당 월드만 바뀌며 값을 생략하면 상속한다.

`everlight help step live-world`로 인자를 확인한다. `send live-world --file -`는 표준 입력에서 전체 WorldCommand를 읽는다. 구조화한 입력 값이나 별도 저장 파일에서 읽은 스냅샷을 전달할 때 유용하다. 조회에는 `--read-only`를 사용할 수 있다. 호스트는 루프백 주소에서만 연결되며 리다이렉트를 따르지 않는다. 세션 파일에는 제어 권한이 있으므로 버전 관리나 로그에 포함하지 않는다.

## 선언을 편집하고 연산 실행하기

`runtime.manage(session)`을 사용하는 호스트에서는 에디터와 같은 리비전, 월드 세대와 저장 슬롯을 사용한다. `observe`로 리비전과 세대를 먼저 읽는다. 아래 예제는 리비전이 0이고 전투 월드가 `game@1`일 때의 입력이다.

```sh
everlight observe live-world --live "$LIVE" --read-only --json
everlight apply live-world --file - --live "$LIVE" --json <<'JSON'
{
  "baseRevision": 0,
  "patch": [
    { "op": "replace", "path": "/instances/game/state", "value": "paused" },
    { "op": "replace", "path": "/instances/game/clock/hz", "value": 30 }
  ]
}
JSON
everlight execute live-world --file - --live "$LIVE" --json <<'JSON'
{
  "kind": "operation",
  "op": "world.step",
  "target": { "kind": "ref", "target": "world", "id": "game", "generation": 1 },
  "count": 10
}
JSON
everlight query live-world --file - --live "$LIVE" --read-only --json <<'JSON'
{
  "kind": "query",
  "op": "world.inspect",
  "target": { "kind": "ref", "target": "world", "id": "game", "generation": 1 }
}
JSON
```

`apply`가 성공하면 목표 상태와 주기를 함께 바꾼다. `execute`는 해당 월드를 딱 10틱 진행하고, `query`는 새 관측값을 읽는다. 개별 동사의 `--file`에는 변경·연산·조회 본문을 넣는다. `send live-world`의 범용 형식은 `{ "op": "runtime", "request": { "verb": "observe" } }`다. 오래된 리비전이나 세대를 받으면 최신 문서를 다시 읽어 편집 대상을 확인한다.

`everlight get schema runtime-request --json`으로 공통 요청 스키마를 조회한다. `runtime`, `runtime-change`, `runtime-operation`, `runtime-query`, `runtime-ability`도 같은 방식으로 조회할 수 있다. 라이브 호스트 없이 실행할 때는 `everlight run runtime --file room.runtime.json --program room.requests.json --json`으로 한 번의 호출에서 격리된 세션을 열고 닫는다.
