package gormdb

import (
	"strings"
	"sync"
	"testing"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type owner struct {
	ID    string   `gorm:"column:id;primaryKey;autoIncrement:false"`
	Pets  []*pet   `gorm:"foreignKey:OwnerID;references:ID"`
	Clubs []*club  `gorm:"many2many:owner_clubs;foreignKey:ID;joinForeignKey:OwnerID;references:ID;joinReferences:ClubID"`
	Tags  []string `gorm:"column:tags;serializer:json;type:text"`
}
type pet struct {
	ID      int32   `gorm:"column:id;primaryKey;autoIncrement:false"`
	OwnerID *string `gorm:"column:owner_id"`
	Owner   *owner  `gorm:"foreignKey:OwnerID;references:ID"`
}
type club struct {
	ID string `gorm:"column:id;primaryKey;autoIncrement:false"`
}

func open(t *testing.T) *gorm.DB {
	t.Helper()
	a := "a"
	db, e := Open([]any{&owner{}, &pet{}, &club{}}, func(tx *gorm.DB) error {
		if e := tx.Omit(clause.Associations).Create(&[]owner{{ID: "a", Tags: []string{"x"}}, {ID: "b"}}).Error; e != nil {
			return e
		}
		// Zero keys must be stored as given, not replaced by auto increment.
		if e := tx.Omit(clause.Associations).Create(&[]pet{{ID: 0, OwnerID: &a}, {ID: 7}}).Error; e != nil {
			return e
		}
		if e := tx.Create(&[]club{{ID: "c"}}).Error; e != nil {
			return e
		}
		return InsertJoin(tx, "owner_clubs", []string{"OwnerID", "ClubID"}, [][]any{{"a", "c"}, {"b", "c"}})
	}, nil)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		if pool, e := db.DB(); e == nil {
			pool.Close()
		}
	})
	return db
}

func TestOpenLoadsAndQueries(t *testing.T) {
	db := open(t)
	var owners []owner
	if e := db.Preload("Pets").Preload("Clubs").Order("id").Find(&owners).Error; e != nil {
		t.Fatal(e)
	}
	if len(owners) != 2 || len(owners[0].Pets) != 1 || owners[0].Pets[0].ID != 0 || len(owners[1].Clubs) != 1 || owners[0].Tags[0] != "x" {
		t.Fatalf("%+v", owners)
	}
	var p pet
	if e := db.Joins("Owner").Where("Owner.id = ?", "a").First(&p).Error; e != nil || p.Owner == nil || p.Owner.ID != "a" {
		t.Fatalf("join: %v %+v", e, p)
	}
	var n int64
	if e := db.Model(&owner{}).Where("EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)", "x").Count(&n).Error; e != nil || n != 1 {
		t.Fatalf("json column: %v %d", e, n)
	}
}

func TestOpenIsReadOnlyAndIsolated(t *testing.T) {
	db := open(t)
	if e := db.Create(&club{ID: "new"}).Error; e == nil || !strings.Contains(strings.ToLower(e.Error()), "readonly") {
		t.Fatalf("write accepted: %v", e)
	}
	if e := db.Exec("DELETE FROM clubs").Error; e == nil {
		t.Fatal("delete accepted")
	}
	other := open(t)
	var n int64
	other.Model(&club{}).Count(&n)
	if n != 1 {
		t.Fatal("databases are not isolated")
	}
	// Pooled connections share the same memory database.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var c int64
			if e := db.Model(&owner{}).Count(&c).Error; e != nil || c != 2 {
				t.Errorf("concurrent read: %v %d", e, c)
			}
		}()
	}
	wg.Wait()
}

func TestOpenReportsSeedErrors(t *testing.T) {
	if _, e := Open([]any{&club{}}, func(tx *gorm.DB) error { return tx.Create(&[]club{{ID: "x"}, {ID: "x"}}).Error }, nil); e == nil {
		t.Fatal("duplicate key accepted")
	}
	if e := InsertJoin(nil, "t", []string{"a"}, [][]any{{1, 2}}); e == nil {
		t.Fatal("width mismatch accepted")
	}
}
