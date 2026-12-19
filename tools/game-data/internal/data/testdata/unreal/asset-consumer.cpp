#include "TestDataCatalog.h"
#include "TestDataSchema.h"
#include "GameDataDefinition.h"
#include "GameDataSchema.h"
#include "GameDataNativeReader.h"
#include "UObject/StrongObjectPtr.h"
#include "Misc/AutomationTest.h"
#if WITH_DEV_AUTOMATION_TESTS && WITH_EDITOR
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGeneratedConsumer, "GameData.Generated.Consumer", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGeneratedConsumer::RunTest(const FString&)
{
    auto* Definition=LoadObject<UGameDataCatalogDefinition>(nullptr,TEXT("/Game/Fixture/DA_GameCatalog.DA_GameCatalog"));
    if(!TestNotNull(TEXT("definition"),Definition)) return false;
    const auto* Schema=FGameDataSchemas::Find(TestData::SchemaFingerprint);
    TArray<UDataTable*> Tables;for(const auto& Source:Definition->Sources)Tables.Add(Source.Table.LoadSynchronous());
    auto Built=Schema->Build(*Definition,Tables);
    for(const auto& D:Built.Diagnostics)AddError(D.Message);
    if(!TestTrue(TEXT("built"),Built.Snapshot.IsValid()))return false;
    FGameCatalog Catalog(Built.Snapshot.ToSharedRef());auto Item=Catalog.Items().Find(TEXT("cube"));
    if(!TestTrue(TEXT("item"),Item.IsSet()))return false;
    FSoftObjectPath Path(TEXT("/Engine/BasicShapes/Cube.Cube"));auto* Before=Path.ResolveObject();
    auto Mesh=Item->Mesh();
    TestEqual(TEXT("getter does not load"),Path.ResolveObject(),Before);
    TestEqual(TEXT("typed mesh path"),Mesh.ToSoftObjectPath().ToString(),Path.ToString());
    TestEqual(TEXT("original key retained"),Item->MeshKey(),FString(TEXT("mesh.cube")));
    TestTrue(TEXT("index retains logical key semantics"),Catalog.Items().FindByMesh(TEXT("mesh.cube")).ToArray()[0].IsSameRecord(Item.GetValue()));
    TestFalse(TEXT("nullable asset absent"),Item->OptionalMesh().IsSet());
    TestFalse(TEXT("nullable logical key absent"),Item->OptionalMeshKey().IsSet());
    TestNotNull(TEXT("explicit mesh loading"),Mesh.LoadSynchronous());
    auto Actor=Item->Actor();auto Class=Actor.LoadSynchronous();
    TestTrue(TEXT("explicit class loading"),Class && Class->IsChildOf(AActor::StaticClass()));
    TStrongObjectPtr<UGameDataCatalogDefinition> Native(DuplicateObject(Definition,GetTransientPackage()));
    auto& Source=Native->Sources[0];Source.bGenerated=false;
    Source.Mapping={{TEXT("id"),TEXT("Id")},{TEXT("mesh"),TEXT("Mesh")},{TEXT("actor"),TEXT("Actor")},{TEXT("optionalMesh"),TEXT("OptionalMesh")}};
    const FName RowName=Source.Rows[0].RowName;const auto* Raw=Tables[0]->FindRow<FItem>(RowName,TEXT("test"));
    FGameDataNativeAsset MeshAsset;MeshAsset.RowName=RowName;MeshAsset.Field=TEXT("mesh");MeshAsset.Reference=Raw->Mesh;Source.NativeAssets.Add(MeshAsset);
    FGameDataNativeAsset ActorAsset;ActorAsset.RowName=RowName;ActorAsset.Field=TEXT("actor");ActorAsset.Reference=Raw->Actor;Source.NativeAssets.Add(ActorAsset);
    Source.ContentFingerprint=GameDataTableFingerprint(*Tables[0],true);Source.ValidationFingerprint=GameDataSourceFingerprint(Source,TestData::SchemaFingerprint);
    auto NativeBuilt=Schema->Build(*Native,Tables);
    for(const auto& D:NativeBuilt.Diagnostics)AddError(D.FieldPath+TEXT(" ")+D.Message);
    if(TestTrue(TEXT("native asset adapter"),NativeBuilt.Snapshot.IsValid()))
    {
        auto NativeItem=FGameCatalog(NativeBuilt.Snapshot.ToSharedRef()).Items().Find(TEXT("cube"));
        TestEqual(TEXT("native logical asset key"),NativeItem->MeshKey(),Item->MeshKey());
        TestEqual(TEXT("native soft asset path"),NativeItem->Mesh().ToSoftObjectPath().ToString(),Mesh.ToSoftObjectPath().ToString());
    }
    return true;
}
#endif
