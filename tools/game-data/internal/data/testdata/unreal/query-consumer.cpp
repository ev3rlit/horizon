#include "TestDataCatalog.h"
#include "TestDataSchema.h"
#include "GameDataDefinition.h"
#include "GameDataSchema.h"
#include "Misc/AutomationTest.h"
#include "Misc/ScopeExit.h"
#include "UObject/StrongObjectPtr.h"
#if WITH_DEV_AUTOMATION_TESTS && WITH_EDITOR
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGeneratedConsumer, "GameData.Generated.Consumer", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGeneratedConsumer::RunTest(const FString&)
{
    auto* Definition = LoadObject<UGameDataCatalogDefinition>(nullptr, TEXT("/Game/Fixture/DA_GameCatalog.DA_GameCatalog"));
    if (!TestNotNull(TEXT("definition"), Definition)) return false;
    const auto* Schema = FGameDataSchemas::Find(TestData::SchemaFingerprint);
    TArray<UDataTable*> Tables; for (const auto& Source : Definition->Sources) Tables.Add(Source.Table.LoadSynchronous());
    auto Built = Schema->Build(*Definition, Tables);
    for (const auto& D : Built.Diagnostics) AddError(D.Message);
    if (!TestTrue(TEXT("built"), Built.Snapshot.IsValid())) return false;
    FGameCatalog Catalog(Built.Snapshot.ToSharedRef());
    auto A = Catalog.Items().Find(TEXT("a")); auto B = Catalog.Items().Find(TEXT("b")); auto C = Catalog.Items().Find(TEXT("c"));
    if (!TestTrue(TEXT("keys exist"), A.IsSet() && B.IsSet() && C.IsSet())) return false;
    TestEqual(TEXT("each ignores repeated elements in one record"), Catalog.Items().FindByTags(TEXT("x")).Count(), 2);
    TestEqual(TEXT("each is case-sensitive"), Catalog.Items().FindByTags(TEXT("X")).Count(), 2);
    TestTrue(TEXT("each source order"), Catalog.Items().FindByTags(TEXT("x")).ToArray()[0].IsSameRecord(A.GetValue()));
    TestEqual(TEXT("composite index"), Catalog.Items().FindByRarityPrice(FItemRarityPriceKey{TEXT("Rare"),10}).Count(), 2);
    TestEqual(TEXT("case-sensitive composite index"), Catalog.Items().FindByRarityPrice(FItemRarityPriceKey{TEXT("rare"),10}).Count(), 0);
    TestTrue(TEXT("unique composite index"), Catalog.Items().FindUniqueByBrandSku(FItemBrandSkuKey{TEXT("X"),2})->IsSameRecord(B.GetValue()));
    TestFalse(TEXT("missing unique index"), Catalog.Items().FindUniqueByBrandSku(FItemBrandSkuKey{TEXT("X"),999}).IsSet());
    TestEqual(TEXT("nullable index zero"), Catalog.Items().FindByDiscount(TOptional<int32>(0)).Count(), 1);
    TestEqual(TEXT("nullable index excludes null"), Catalog.Items().FindByDiscount(TOptional<int32>()).Count(), 0);
    TestTrue(TEXT("optional relation present"), B->Parent()->IsSameRecord(A.GetValue()));
    TestFalse(TEXT("optional relation absent"), A->Parent().IsSet());
    auto Children = A->Children().ToArray();
    TestEqual(TEXT("inverse count"), Children.Num(), 2);
    TestTrue(TEXT("stable relationship order first"), Children[0].IsSameRecord(B.GetValue()));
    TestTrue(TEXT("stable relationship order second"), Children[1].IsSameRecord(C.GetValue()));
    TestEqual(TEXT("empty relationship"), B->Children().Count(), 0);
    auto Materials = A->Materials().ToArray();
    TestTrue(TEXT("many-to-many authored order"), Materials[0].IsSameRecord(C.GetValue()) && Materials[1].IsSameRecord(B.GetValue()));
    TestTrue(TEXT("many-to-many inverse"), B->UsedBy().ToArray()[0].IsSameRecord(A.GetValue()));
    TestTrue(TEXT("cyclic relations keep record identity"), A->Materials().ToArray()[0].Materials().ToArray()[0].Materials().ToArray()[0].IsSameRecord(A.GetValue()));
    TestEqual(TEXT("upper-case relation target"), A->Category().Label(), FString(TEXT("Upper")));
    TestEqual(TEXT("lower-case relation target"), C->Category().Label(), FString(TEXT("Lower")));
    TestTrue(TEXT("relation orderBy"), A->Category().Items().ToArray()[0].IsSameRecord(B.GetValue()));
    TestEqual(TEXT("composite primary key"), Catalog.BuildingLevels().Find(FBuildingLevelKey{TEXT("farm"),3})->Cost().ToString(), FString(TEXT("25")));
    TestFalse(TEXT("composite boundary preserved"), Catalog.BuildingLevels().Find(FBuildingLevelKey{TEXT("farm"),31}).IsSet());
    auto SortedNulls = Catalog.Items().OrderBy([](const FItemRef& Row) { return Row.Discount(); }).ToArray();
    TestTrue(TEXT("nulls first and stable"), SortedNulls[0].IsSameRecord(A.GetValue()) && SortedNulls[1].Id().Equals(TEXT("d"),ESearchCase::CaseSensitive));
    TestEqual(TEXT("take exceeds count"), Catalog.Items().Take(100).Count(), 4);
    TStrongObjectPtr<UGameDataCatalogDefinition> Duplicate(DuplicateObject(Definition,GetTransientPackage()));
    Duplicate->Sources.Add(Definition->Sources[0]); auto Doubled = Tables; Doubled.Add(Tables[0]);
    auto Bad = Schema->Build(*Duplicate,Doubled);
    TestFalse(TEXT("duplicate key not published"),Bad.Snapshot.IsValid());
    TestTrue(TEXT("duplicate key diagnostic"),Bad.Diagnostics.ContainsByPredicate([](const auto& D){return D.Code==TEXT("UNREAL_KEY_CONFLICT");}));
    const int32 ItemSource=Definition->Sources.IndexOfByPredicate([](const auto& S){return S.Entity==TEXT("item");});
    auto* Row=Tables[ItemSource]->FindRow<FItem>(Definition->Sources[ItemSource].Rows[0].RowName,TEXT("test"));
    const FString OldCategory=Row->CategoryCode; ON_SCOPE_EXIT {Row->CategoryCode=OldCategory;};
    Row->CategoryCode=TEXT("missing");
    TStrongObjectPtr<UGameDataCatalogDefinition> Invalid(DuplicateObject(Definition,GetTransientPackage()));
    Invalid->Sources[ItemSource].ContentFingerprint=GameDataTableFingerprint(*Tables[ItemSource]);
    auto Missing=Schema->Build(*Invalid,Tables);
    TestFalse(TEXT("missing required relation not published"),Missing.Snapshot.IsValid());
    TestTrue(TEXT("missing relation diagnostic"),Missing.Diagnostics.ContainsByPredicate([](const auto& D){return D.Code==TEXT("REFERENCE_MISSING");}));
    return true;
}
#endif
