# Everlight Verb-First CLI

Node.js 24에서 Studio와 데몬 없이 게임 선언을 검사하고 재생한다. 저장소 루트의 개발 진입점은 `node --import tsx packages/cli/src/main.ts`다. 배포 패키지의 실행 파일 이름은 `everlight`다.

```sh
node --import tsx packages/cli/src/main.ts get resources --json
node --import tsx packages/cli/src/main.ts get verbs --resource entity --json
node --import tsx packages/cli/src/main.ts describe resource entity --json
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

`value.status.values.speed`는 3.2이고 `value.outputs`에 cold 한 건이 있다. `value.spec`은 선언, `value.status`는 실행 결과다. `explain component Scout.speed -f works/expedition.compose.yaml`로 의존하는 값과 쓰기 규칙을 확인한다.

## 명령 형식

`everlight <verb> <resource> [id] [arguments] [options]`로 호출한다. `--help`, `inspect --help`, `inspect entity --help`에서 실제 등록된 명령을 확인할 수 있다. JSON 단일 응답은 `protocolVersion`, `requestId`, `ok`와 `value` 또는 `error`를 포함한다. 실패 종료 코드는 1이다. 기본 텍스트 출력에서 오류는 stderr에 기록한다.

## 빌드와 소비

```sh
npm --prefix packages/cli run check
npm --prefix packages/cli test
npm --prefix packages/cli run build
node artifacts/cli/dist/everlight.mjs get resources --json
node packages/cli/tests/consumer.mjs
```

빌드는 `artifacts/cli/`에만 출력한다. 저장소 안에서 빌드된 실행 파일은 기존 `dist/core`의 공개 export를 사용한다. 독립 검사는 로컬 엔진과 CLI tarball을 빈 임시 디렉터리에 오프라인 설치한다. 코어 소스, CLI 소스, tsx, React와 렌더러가 소비자 프로젝트에 필요하지 않다.
