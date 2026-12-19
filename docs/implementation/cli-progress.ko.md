# Everlight Verb-First CLI 개발 기록

## 2026-12-20 KST · A · 엔티티 조회와 명령 서비스

- `packages/cli/src/{protocol,registry,service,discovery,argv,cli,main,node,input,core,program,index}.ts`와 `tests/service.test.ts`를 추가했다. `src/core.ts`에서 저장소의 공개 진입점과 신뢰된 작품 라이브러리만 가져온다. 입력에서 코드를 실행하지 않는다. 권한과 프로젝트 검증은 서비스가 맡으며 로컬 호스트가 4 MiB와 표준 입력 대기 한도를 적용한다.
- 아래 명령으로 타입 검사, 프로세스와 서비스 10건, 명령 예시의 동등성과 기존 검사기 대조를 통과했다. `artifacts/cli/phase-a.log`. 추가 리소스의 등록·해제, 잘못된 옵션, 없는 ID, 다른 프로젝트, 권한 거부와 두 번째 엔티티를 확인했다. 쓰기와 세션은 아직 제공하지 않는다. 코어 요청 없음.
- 다음은 B의 완결된 선언 검사와 헤드리스 실행이다. 검증 보고서와 전달 모드가 구분되고 선언·IR 재생에서 엔진과 상태, 출력 및 오류가 일치해야 한다.

```sh
./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json
node --import tsx --test packages/cli/tests/*.test.ts
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

## 2026-12-20 KST · 시작 상태와 비교 기준

- 헌법, CLI 개발 프롬프트, 피처 문서와 45장 제안서, 명령 예시를 읽었다. HEAD `c9c1d0f`, 기존 변경 782개 경로, 추적 파일 98개 변경, 스테이징 없음. `packages/cli/`와 이 기록은 없었다. 상태와 기준 실행은 무시되는 `artifacts/cli/baseline/`에 보관했다. 코어, 루트 설정, 기존 테스트, 작품과 월드는 읽기 전용이다.
- 기본 셸의 Node 22 대신 `export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"`를 사용했다. Node 24.18.0, npm 11.16.0. 아래 세 번 모두 성공했다. 두 선언의 5.5초 상태는 heat 40, insulation 0, warmth 40, speed 3.2, cold 1회였다. 5초에는 40, 20, 60, 4, cold 0회였다.

```sh
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5s --trace
```

- `packages/cli/tsconfig.json`, `tests/{process,inspect.test}.ts`를 먼저 추가했다. `node --import tsx --test packages/cli/tests/*.test.ts`의 초기 5개 실패 원인은 진입점 부재다. `artifacts/cli/baseline/red.log`에 남겼다.
- 다음은 읽기 전용 명령 서비스와 CLI다. 새 리소스가 등록·해제될 때 탐색과 실행이 함께 바뀌고 기존 검사기, 서비스, 프로세스가 같은 상태를 내야 한다. 코어 변경 요청은 아직 없다.
