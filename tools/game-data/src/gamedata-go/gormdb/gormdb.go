// Package gormdb opens the read-only in-memory GORM databases used by code
// generated with game-data (`output.gorm`). It uses a pure Go SQLite driver
// (github.com/ncruces/go-sqlite3), so no cgo toolchain is required.
package gormdb

import (
	"context"
	"crypto/rand"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"net/url"

	sqlite "github.com/ncruces/go-sqlite3/driver"
	"github.com/ncruces/go-sqlite3/gormlite"
	"github.com/ncruces/go-sqlite3/vfs/memdb"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// BatchSize bounds rows per INSERT so large tables stay below SQLite limits.
const BatchSize = 100

// Open creates an isolated in-memory database, creates the tables of models,
// runs seed in one transaction and returns a *gorm.DB whose connections are
// read-only (PRAGMA query_only). Every call returns an independent database.
// Closing the underlying *sql.DB releases its memory.
//
// config may be nil. Its logger and naming strategy are used for queries.
func Open(models []any, seed func(*gorm.DB) error, config *gorm.Config) (*gorm.DB, error) {
	name := "gamedata-" + rand.Text()
	memdb.Create(name, nil)
	// A leading "/" shares the memory database between pooled connections.
	dsn := (&url.URL{Scheme: "file", OmitHost: true, Path: "/" + name, RawQuery: url.Values{"vfs": {"memdb"}}.Encode()}).String()
	cfg := &gorm.Config{}
	if config != nil {
		copied := *config
		cfg = &copied
	}
	if e := load(dsn, models, seed, cfg); e != nil {
		memdb.Delete(name)
		return nil, e
	}
	readOnly := dsn + "&" + url.Values{"_pragma": {"query_only(1)"}}.Encode()
	connector, e := (&sqlite.SQLite{}).OpenConnector(readOnly)
	if e != nil {
		memdb.Delete(name)
		return nil, e
	}
	pool := sql.OpenDB(releasing{connector, name})
	cfg.DisableForeignKeyConstraintWhenMigrating = true
	db, e := gorm.Open(gormlite.OpenDB(pool), cfg)
	if e != nil {
		pool.Close()
		return nil, e
	}
	return db, nil
}

func load(dsn string, models []any, seed func(*gorm.DB) error, cfg *gorm.Config) error {
	writer, e := gorm.Open(gormlite.Open(dsn), &gorm.Config{
		DisableForeignKeyConstraintWhenMigrating: true,
		SkipDefaultTransaction:                   true,
		CreateBatchSize:                          BatchSize,
		NamingStrategy:                           cfg.NamingStrategy,
		Logger:                                   logger.Discard,
	})
	if e != nil {
		return e
	}
	pool, e := writer.DB()
	if e != nil {
		return e
	}
	defer pool.Close()
	if e = writer.AutoMigrate(models...); e != nil {
		return fmt.Errorf("gamedata: create tables: %w", e)
	}
	if e = writer.Transaction(seed); e != nil {
		return fmt.Errorf("gamedata: load data: %w", e)
	}
	return nil
}

// InsertJoin inserts many-to-many join rows. fields are the join table's Go
// field names; their columns follow the database's naming strategy.
func InsertJoin(db *gorm.DB, table string, fields []string, rows [][]any) error {
	if len(rows) == 0 {
		return nil
	}
	values := make([]map[string]any, len(rows))
	for i, row := range rows {
		if len(row) != len(fields) {
			return errors.New("gamedata: join row width mismatch")
		}
		values[i] = make(map[string]any, len(fields))
		for j, f := range fields {
			values[i][db.NamingStrategy.ColumnName(table, f)] = row[j]
		}
	}
	return db.Table(table).CreateInBatches(values, BatchSize).Error
}

// releasing deletes the shared memory database when the pool is closed.
type releasing struct {
	driver.Connector
	name string
}

func (r releasing) Connect(ctx context.Context) (driver.Conn, error) { return r.Connector.Connect(ctx) }
func (r releasing) Close() error {
	memdb.Delete(r.name)
	if c, ok := r.Connector.(io.Closer); ok {
		return c.Close()
	}
	return nil
}
