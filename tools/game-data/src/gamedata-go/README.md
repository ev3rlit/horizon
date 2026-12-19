# gamedata-go

`game-data generate --target go`가 만든 Go 패키지가 사용하는 클라이언트 SDK다. 생성 백엔드는 **GORM이 기본값**이다. `output.goBackend: gorm|catalog` 또는 생성 명령의 `--go-backend gorm|catalog`로 선택한다. 설정 파일의 출력 경로는 두 백엔드 모두 `output.go`다.

```yaml
output:
  go: ./gen/shopdb
  goBackend: gorm # 생략 가능
```

GORM 백엔드는 아래 `gormdb` 모듈을 사용한다. `catalog` 백엔드는 외부 의존성이 없고 Go 1.23 이상이 필요하며 실행 중에 파일이나 DB를 읽지 않는다. 데이터는 생성된 패키지 안의 Go 리터럴이다.

`generate --target go --overwrite`는 내용이 같은 생성 파일도 다시 쓴다. 스키마·데이터·컴파일 검증과 manifest 소유권 검사는 그대로 적용하며 직접 작성한 파일은 보존한다. `--check`·`--dry-run`과 함께 사용할 수 없다.

## Catalog 백엔드

기존 카탈로그 생성 API를 유지하려면 `goBackend: catalog`를 명시한다.

| 타입 | 용도 |
| --- | --- |
| `Catalog[K, V]` | 엔티티 컬렉션. `Get`, `MustGet`, `Contains`, `All`, `List`, `Where`, `First` |
| `List[T]` | 읽기 전용 목록. 관계 목록, 목록 필드, 인덱스 결과 |
| `Map[V]` | 원본 순서를 유지하는 읽기 전용 문자열 키 사전 |
| `Optional[T]` | null 허용 스칼라 |
| `Decimal` | 정확한 10진수. 비교 가능해서 키로 쓸 수 있다 |

```go
c := shopdata.NewShopCatalog()        // 호출마다 독립된 객체 그래프
egg, ok := c.Items().Get("egg")
for item := range c.Items().All() { _ = item }
children := egg.Children()            // gamedata.List[*shopdata.Item]
```

`Where`·`First` 조건 함수는 전체 순회한다. 키 조회와 스키마에서 생성한 `Find...By...`는 미리 만든 인덱스를 사용한다.

생성 코드와 SDK 버전은 같은 CLI 배포물에서 가져온다. 소비 모듈의 `go.mod` 예:

```text
require github.com/ev3rlit/everfense/tools/game-data/src/gamedata-go v0.0.0
replace github.com/ev3rlit/everfense/tools/game-data/src/gamedata-go => ../tools/bin/game-data/gamedata-go
```

## gormdb

GORM 생성 패키지가 사용하는 별도 모듈(`gamedata-go/gormdb`, Go 1.25 이상)이다. Catalog SDK는 외부 의존성이 없도록 분리했다. 기존 `output.gorm`은 별도 출력을 추가하는 호환 옵션으로 유지한다. `Open(models, seed, config)`는 독립된 인메모리 SQLite(pure Go `ncruces/go-sqlite3`)에 테이블·인덱스를 만들고 데이터를 적재한 뒤 읽기 전용 `*gorm.DB`를 반환한다. GORM을 쓰는 소비 모듈은 두 모듈을 모두 `require`·`replace`하고 `go mod tidy`를 실행한다.

스키마의 일반 `indexes`는 실제 SQL 인덱스로 생성한다. 단일·복합·유니크 인덱스와 펼친 값 객체 필드를 지원한다. 복합 인덱스의 열 순서는 선언 순서다. `Where`·`Joins`·`Count`의 실행 계획은 SQLite가 선택한다. JSON 목록의 `each: true` 인덱스는 SQL 인덱스를 생성하지 않으며 생성기가 `GORM_INDEX_EACH` 경고를 반환한다.

```go
db, err := shopdb.Open(nil)
if err != nil { return err }
pool, err := db.DB()
if err != nil { return err }
defer pool.Close()

var items []shopdb.Item
return db.Where("rarity = ?", shopdb.RarityRare).Find(&items).Error
```

```text
require github.com/ev3rlit/everfense/tools/game-data/src/gamedata-go/gormdb v0.0.0
replace github.com/ev3rlit/everfense/tools/game-data/src/gamedata-go/gormdb => ../tools/bin/game-data/gamedata-go/gormdb
```
