# Everlight Game Data

[시간과 게임 데이터 가이드](../../docs/guides/language/time-and-data.ko.md) · [게임 선언 가이드](../../docs/guides/language/composition.ko.md) · [실제 작품 설정](../../works/data/game-data.yaml) · [Go SDK](src/gamedata-go/README.md)

저장소 루트에서 Node.js 24와 Go 1.26.3으로 실행합니다. 다른 폴더에서 실행할 때는 설정과 출력에 해당 작업 폴더 기준 경로를 지정합니다.

```sh
npm run -s game-data -- --help
npm run -s game-data -- schema inspect --config works/data/game-data.yaml --entity work --format json
npm run -s game-data -- validate --config works/data/game-data.yaml --scope data --format json
npm run -s game-data -- bundle --config works/data/game-data.yaml --output artifacts/catalog.json
npm run -s game-data -- bundle --config works/data/game-data.yaml --output artifacts/catalog.json --check
npm run data:go
npm run data:go -- --check
npm run test:game-data
```

## 구현 경계

- Everfense `0d31b7da5f6542e3d7353b48b2b77a32c88e9a1b`의 `tools/game-data`에서 원본 Go 명령, 매퍼, 선언 스키마, SDK 모듈 두 개와 테스트에 쓰이는 입력을 가져왔습니다. Go 모듈 이름과 생성 코드의 import 경로도 유지합니다.
- `cmd/everlight-data`와 `internal/everlight`는 `bundle` 출력을 추가합니다. 다른 명령은 `internal/cli.Run`으로 전달합니다. `internal/data/everlight_bundle.go`만 원본 매퍼의 내부 값과 링크를 Everlight 문서로 내보냅니다. 빌드 시 `scripts/game-data.mjs`가 로컬 Go SDK 경로를 전달합니다.
- 기존 웹 SDK는 `packages/engine/src/game-data/declaration.ts`에서 `Catalog`와 `loadCatalogs`로 제공합니다. `openCatalogs`와 쿼리 함수는 새 전송 문서에 적용합니다. Go·TS가 공유하는 [번들 형식](../../docs/schemas/bundle.schema.json)은 입력 선언의 버전과 별도로 관리합니다.
- 클라이언트의 조회 결과는 변하지 않는 원본 행입니다. 복합 키, 역방향 관계, 값 객체 안의 관계, 다대다 순서, 추상 컬렉션의 동일 객체 참조를 테스트합니다. `int64`, `uint64`, `decimal`은 문자열로, enum은 선언의 멤버 이름으로 전달합니다.
- 설정과 입력은 신뢰하는 프로젝트에서 선택합니다. 독립 실행 파일, 빌드 캐시, 원본 C# 호스트와 게임 엔진 플러그인은 복사하지 않았습니다. .NET·Unity·Unreal 전용 호스트를 요구하는 원본 통합 테스트는 해당 환경에서만 실행됩니다. 웹용 데이터 빌드에는 필요하지 않습니다.

## 변경과 검증

업스트림을 갱신할 때는 세 개의 Everlight 전용 경로와 원본을 구분하고, `go.mod`와 `go.sum`을 함께 검토합니다. `go test ./...`는 중첩 모듈을 검사하지 않습니다. `npm run test:game-data`는 루트와 두 SDK 모듈을 각각 검사하고 Go → TypeScript 전송 및 작품 재생성 검사를 이어서 수행합니다. `node scripts/game-data.mjs --test -v`로 건너뛴 원본 테스트의 조건과 입력 형식별 결과를 확인할 수 있습니다.
