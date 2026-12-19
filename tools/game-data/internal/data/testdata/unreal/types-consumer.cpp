#include "TestDataCatalog.h"
#include "TestDataBlueprint.h"
#include "Engine/GameInstance.h"
#include "Subsystems/SubsystemCollection.h"
#include "TestDataSchema.h"
#include "GameDataDefinition.h"
#include "GameDataSchema.h"
#include "GameDataNativeReader.h"
#include "UObject/StrongObjectPtr.h"
#include "Misc/AutomationTest.h"
#include <limits>
#if WITH_DEV_AUTOMATION_TESTS && WITH_EDITOR

class FBlueprintTypes : public IAutomationLatentCommand
{
    FAutomationTestBase* Test;
    TStrongObjectPtr<UGameInstance> Instance;
    TStrongObjectPtr<UGameCatalogSubsystem> Service;
    TStrongObjectPtr<UGameDataCatalogDefinition> Definition;
    FSubsystemCollection<UGameInstanceSubsystem> Collection;
    double Start=FPlatformTime::Seconds();
public:
    FBlueprintTypes(FAutomationTestBase* InTest,UGameDataCatalogDefinition* InDefinition):Test(InTest),Instance(NewObject<UGameInstance>()),Service(NewObject<UGameCatalogSubsystem>(Instance.Get())),Definition(InDefinition)
    {Service->Initialize(Collection);Service->LoadAsync(InDefinition);}
    bool Update() override
    {
        if(Service->GetState()!=EGameDataCatalogState::Ready)
        {if(FPlatformTime::Seconds()-Start<20)return false;Test->AddError(TEXT("BP types load timeout"));Service->Deinitialize();return true;}
        auto* Context=Service.Get();FTypeContractHandle Handle;
        auto Status=UGameCatalogBlueprintLibrary::FindTypeContract(Context,TEXT("A|한글<>\""),1,Handle);
        Test->TestTrue(TEXT("BP composite key"),Status==EGameDataQueryResult::Success);
        FGameDataUInt64 Wide;UGameCatalogBlueprintLibrary::GetTypeContractUnsigned64(Context,Handle,Wide);
        Test->TestEqual(TEXT("BP uint64 exact"),Wide.ToString(),FString(TEXT("18446744073709551615")));
        Wide.Value=0;UGameCatalogBlueprintLibrary::GetTypeContractUnsigned64(Context,Handle,Wide);
        Test->TestEqual(TEXT("BP copy cannot mutate snapshot"),Wide.Value,MAX_uint64);
        int32 Small=0;UGameCatalogBlueprintLibrary::GetTypeContractSigned8(Context,Handle,Small);Test->TestEqual(TEXT("BP int8 widened exactly"),Small,-128);
        int64 Unsigned32=0;UGameCatalogBlueprintLibrary::GetTypeContractUnsigned32(Context,Handle,Unsigned32);Test->TestEqual(TEXT("BP uint32 widened exactly"),Unsigned32,int64(MAX_uint32));
        bool Has=true;Status=UGameCatalogBlueprintLibrary::HasTypeContractAbsent(Context,Handle,Has);Test->TestTrue(TEXT("BP nullable presence"),Status==EGameDataQueryResult::Success&&!Has);
        Small=123;Status=UGameCatalogBlueprintLibrary::TryGetTypeContractAbsent(Context,Handle,Small);Test->TestTrue(TEXT("BP null resets output"),Status==EGameDataQueryResult::NotFound&&Small==0);
        Status=UGameCatalogBlueprintLibrary::TryGetTypeContractZero(Context,Handle,Small);Test->TestTrue(TEXT("BP explicit zero"),Status==EGameDataQueryResult::Success&&Small==0);
        FGameDataDecimal Decimal;UGameCatalogBlueprintLibrary::GetTypeContractExact(Context,Handle,Decimal);Test->TestEqual(TEXT("BP decimal"),Decimal.ToString(),FString(TEXT("79228162514264337593543950335")));
        FWideBlueprintValue Enum;UGameCatalogBlueprintLibrary::GetTypeContractWide(Context,Handle,Enum);Test->TestEqual(TEXT("BP wide enum"),UGameCatalogBlueprintLibrary::WideToString(Enum),FString(TEXT("18446744073709551615")));
        FAliasedBlueprintValue Alias;UGameCatalogBlueprintLibrary::GetTypeContractAlias(Context,Handle,Alias);Test->TestEqual(TEXT("BP alias identity"),Alias.Member,FString(TEXT("Alias")));
        FTypeContractGridListHandle Grid;UGameCatalogBlueprintLibrary::GetTypeContractGrid(Context,Handle,Grid);
        FTypeContractGridElementListHandle Inner;UGameCatalogBlueprintLibrary::GetTypeContractGridListAt(Context,Grid,0,Inner);
        UGameCatalogBlueprintLibrary::GetTypeContractGridElementListAt(Context,Inner,1,Small);Test->TestEqual(TEXT("BP nested container"),Small,2);
        FTypeContractOrderedMapHandle Map;UGameCatalogBlueprintLibrary::GetTypeContractOrdered(Context,Handle,Map);
        FTypeContractOrderedElementListHandle List;UGameCatalogBlueprintLibrary::FindTypeContractOrderedMap(Context,Map,TEXT("z"),List);
        FContractVectorValueHandle Vector;Status=UGameCatalogBlueprintLibrary::GetTypeContractOrderedElementListAt(Context,List,0,Vector);
        Test->TestTrue(TEXT("BP nullable object element present"),Status==EGameDataQueryResult::Success);
        double X=0;UGameCatalogBlueprintLibrary::GetContractVectorValueX(Context,Vector,X);Test->TestEqual(TEXT("BP object view"),X,1.0);
        Status=UGameCatalogBlueprintLibrary::GetTypeContractOrderedElementListAt(Context,List,1,Vector);Test->TestTrue(TEXT("BP nullable object element absent"),Status==EGameDataQueryResult::NotFound);
        FTypeContractGridListHandle Wrong;static_cast<FGameDataHandle&>(Wrong)=static_cast<const FGameDataHandle&>(Map);
        Status=UGameCatalogBlueprintLibrary::CountTypeContractGridList(Context,Wrong,Small);Test->TestTrue(TEXT("BP wrong container type"),Status==EGameDataQueryResult::TypeMismatch&&Small==0);
        Service->Deinitialize();return true;
    }
};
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
    auto Row = Catalog.TypeContracts().Find(FTypeContractKey{TEXT("A|한글<>\""), 1});
    if (!TestTrue(TEXT("composite key"), Row.IsSet())) return false;
    auto Lower = Catalog.TypeContracts().Find(FTypeContractKey{TEXT("a|한글<>\""), 1});
    TestTrue(TEXT("case-sensitive distinct keys"), Lower.IsSet() && !Row->IsSameRecord(Lower.GetValue()));
    TestFalse(TEXT("missing composite key"), Catalog.TypeContracts().Find(FTypeContractKey{TEXT("missing"), 1}).IsSet());
    TestEqual(TEXT("embedded NUL length"),Row->NulText().Len(),3);
    TestEqual(TEXT("embedded NUL code unit"),uint32(Row->NulText()[1]),uint32(0));
    TestEqual(TEXT("NUL char length"),Row->NulChar().Len(),1);
    TestEqual(TEXT("NUL char code unit"),uint32(Row->NulChar()[0]),uint32(0));
    FString NullKey; NullKey.GetCharArray()={TEXT('z'),TCHAR(0),TEXT('a'),TCHAR(0)};
    TestEqual(TEXT("embedded NUL map key"),Row->Ordered().Find(NullKey)->At(0)->Y(),6.0);
    TestEqual(TEXT("int8"), Row->Signed8(), int8(-128));
    TestEqual(TEXT("uint8"), Row->Unsigned8(), uint8(255));
    TestEqual(TEXT("int16"), Row->Signed16(), int16(-32768));
    TestEqual(TEXT("uint16"), Row->Unsigned16(), uint16(65535));
    TestEqual(TEXT("int32"), Row->Signed32(), MIN_int32);
    TestEqual(TEXT("uint32"), Row->Unsigned32(), MAX_uint32);
    TestEqual(TEXT("int64"), Row->Signed64(), MIN_int64);
    TestEqual(TEXT("uint64"), Row->Unsigned64(), MAX_uint64);
    TestEqual(TEXT("double max"), Row->DoublePrecision(), std::numeric_limits<double>::max());
    TestEqual(TEXT("single precision"), Row->SinglePrecision(), 1.17549435e-38f);
    TestEqual(TEXT("decimal max"), Row->Exact().ToString(), FString(TEXT("79228162514264337593543950335")));
    TestFalse(TEXT("null is absent"), Row->Absent().IsSet());
    TestTrue(TEXT("zero is present"), Row->Zero().IsSet());
    TestEqual(TEXT("zero"), Row->Zero().GetValue(), 0);
    TestFalse(TEXT("null container"), Row->OptionalList().IsSet());
    TestEqual(TEXT("nested vector"), Row->Position().X(), 1.5);
    TestEqual(TEXT("nested list"), Row->Grid().At(0).At(1), 2);
    TestEqual(TEXT("empty nested list"), Row->Grid().At(1).Count(), 0);
    TestEqual(TEXT("ordered map first key"), Row->Ordered().KeyAt(0), FString(TEXT("z")));
    TestEqual(TEXT("ordered map second key"), Row->Ordered().KeyAt(1), FString(TEXT("a")));
    TestEqual(TEXT("map/list/object"), Row->Ordered().Find(TEXT("z"))->At(0)->Y(), 2.0);
    TestFalse(TEXT("nested nullable object"), Row->Ordered().Find(TEXT("z"))->At(1).IsSet());
    TestEqual(TEXT("case-sensitive map key"), Row->Ordered().Find(TEXT("Z"))->At(0)->X(), 3.0);
    TestFalse(TEXT("absent map key"), Row->Ordered().Find(TEXT("missing")).IsSet());
    TestTrue(TEXT("enum uint8 255"), Row->Narrow() == ENarrow::High);
    TestTrue(TEXT("wide enum"), Row->Wide() == EWide::Max);
    TestTrue(TEXT("signed enum"), Row->SignedEnum() == ESigned::Min);
    TestTrue(TEXT("enum alias value"), Row->Alias() == EAliased::Original);
    TestEqual(TEXT("enum alias identity"), Row->AliasMemberName(), FString(TEXT("Alias")));
    TWeakPtr<const FGameDataSnapshot> Weak;
    TOptional<TGameDataListView<TGameDataListView<int32>>> View;
    {
        auto Local = Schema->Build(*Definition, Tables); Weak = Local.Snapshot;
        FGameCatalog Temporary(Local.Snapshot.ToSharedRef());
        View = Temporary.TypeContracts().Find(FTypeContractKey{TEXT("A|한글<>\""), 1})->Grid();
    }
    TestTrue(TEXT("container view owns snapshot"), Weak.IsValid());
    TestEqual(TEXT("view after temporary ref"), View->At(2).At(0), 3);
    View.Reset(); TestFalse(TEXT("view releases snapshot"), Weak.IsValid());
    TStrongObjectPtr<UGameDataCatalogDefinition> Native(DuplicateObject(Definition,GetTransientPackage()));
    auto& NativeSource=Native->Sources[0];NativeSource.bGenerated=false;
    const auto* Object=Schema->Objects.FindByPredicate([&](const auto& Spec){return GameData::Private::Equal(Spec.Name,NativeSource.Entity);});
    for(const auto& Field:Object->Fields)NativeSource.Mapping.Add(FGameDataFieldMapping{Field.Name,Field.Property});
    NativeSource.ContentFingerprint=GameDataTableFingerprint(*Tables[0],true);
    NativeSource.ValidationFingerprint=GameDataSourceFingerprint(NativeSource,TestData::SchemaFingerprint);
    auto NativeBuilt=Schema->Build(*Native,Tables);
    for(const auto& Diagnostic:NativeBuilt.Diagnostics)AddError(Diagnostic.FieldPath+TEXT(": ")+Diagnostic.Message);
    if(!TestTrue(TEXT("native reflection adapter supports full type matrix"),NativeBuilt.Snapshot.IsValid()))return false;
    FGameCatalog NativeCatalog(NativeBuilt.Snapshot.ToSharedRef());
    auto NativeRow=NativeCatalog.TypeContracts().Find(FTypeContractKey{TEXT("A|한글<>\""),1});
    TestEqual(TEXT("native uint64"),NativeRow->Unsigned64(),MAX_uint64);
    TestEqual(TEXT("native decimal"),NativeRow->Exact().ToString(),Row->Exact().ToString());
    TestEqual(TEXT("native enum alias identity"),NativeRow->AliasMemberName(),FString(TEXT("Alias")));
    TestEqual(TEXT("native nested list"),NativeRow->Grid().At(0).At(1),2);
    TestEqual(TEXT("native ordered map"),NativeRow->Ordered().KeyAt(0),FString(TEXT("z")));
    TestEqual(TEXT("native NUL map key"),NativeRow->Ordered().Find(NullKey)->At(0)->Y(),6.0);
    TestFalse(TEXT("native nullable default"),NativeRow->Absent().IsSet());
    TestEqual(TEXT("native explicit zero"),NativeRow->Zero().GetValue(),0);
    ADD_LATENT_AUTOMATION_COMMAND(FBlueprintTypes(this,Definition));
    return true;
}
#endif
