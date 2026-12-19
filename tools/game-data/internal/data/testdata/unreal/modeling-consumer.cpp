#include "TestDataCatalog.h"
#include "TestDataBlueprint.h"
#include "Engine/GameInstance.h"
#include "Subsystems/SubsystemCollection.h"
#include "TestDataSchema.h"
#include "GameDataDefinition.h"
#include "GameDataSchema.h"
#include "GameDataNativeReader.h"
#include "Misc/AutomationTest.h"
#include "Misc/ScopeExit.h"
#include "UObject/StrongObjectPtr.h"
#if WITH_DEV_AUTOMATION_TESTS && WITH_EDITOR

class FModelingBlueprintFlow : public IAutomationLatentCommand
{
    FAutomationTestBase* Test;TStrongObjectPtr<UGameInstance> Instance;TStrongObjectPtr<UGameCatalogSubsystem> Service;TStrongObjectPtr<UGameDataCatalogDefinition> Definition;FSubsystemCollection<UGameInstanceSubsystem> Collection;double Started=FPlatformTime::Seconds();
public:
    FModelingBlueprintFlow(FAutomationTestBase* InTest,UGameDataCatalogDefinition* InDefinition):Test(InTest),Instance(NewObject<UGameInstance>()),Service(NewObject<UGameCatalogSubsystem>(Instance.Get())),Definition(InDefinition){Service->Initialize(Collection);Service->LoadAsync(InDefinition);}
    bool Update()override
    {
        if(Service->GetState()!=EGameDataCatalogState::Ready){if(FPlatformTime::Seconds()-Started<20)return false;Test->AddError(TEXT("BP modeling timeout"));Service->Deinitialize();return true;}
        auto* Context=Service.Get();FEntryHandle Entry;FToolHandle Tool;FNamedHandle Named;
        Test->TestTrue(TEXT("BP common find"),UGameCatalogBlueprintLibrary::FindEntry(Context,TEXT("hammer"),Entry)==EGameDataQueryResult::Success);
        Test->TestTrue(TEXT("BP downcast"),UGameCatalogBlueprintLibrary::AsEntryToTool(Context,Entry,Tool)==EGameDataQueryResult::Success);
        int32 Power=0;UGameCatalogBlueprintLibrary::GetToolPower(Context,Tool,Power);Test->TestEqual(TEXT("BP concrete field"),Power,3);
        UGameCatalogBlueprintLibrary::AsToolToNamed(Context,Tool,Named);FNamedHandle Found;UGameCatalogBlueprintLibrary::FindNamed(Context,TEXT("hammer"),Found);
        bool Same=false;UGameCatalogBlueprintLibrary::IsSameNamedRecord(Context,Named,Found,Same);Test->TestTrue(TEXT("BP common identity"),Same);
        FSelectionHandle Selection;UGameCatalogBlueprintLibrary::FindSelection(Context,1,Selection);TArray<FNamedHandle> Options;
        UGameCatalogBlueprintLibrary::GetSelectionOptions(Context,Selection,Options);Test->TestEqual(TEXT("BP plural relation"),Options.Num(),2);
        UGameCatalogBlueprintLibrary::IsSameNamedRecord(Context,Named,Options[0],Same);Test->TestTrue(TEXT("BP authored relation order"),Same);
        FBundleValueHandle Bundle;FBundleCostsListHandle Costs;FCostValueHandle Cost;
        UGameCatalogBlueprintLibrary::GetToolBundle(Context,Tool,Bundle);UGameCatalogBlueprintLibrary::GetBundleValueCosts(Context,Bundle,Costs);UGameCatalogBlueprintLibrary::GetBundleCostsListAt(Context,Costs,0,Cost);
        FNamedHandle Payment;Test->TestTrue(TEXT("BP nested relation"),UGameCatalogBlueprintLibrary::GetCostValuePayment(Context,Cost,Payment)==EGameDataQueryResult::Success);
        FString Code;UGameCatalogBlueprintLibrary::GetNamedCode(Context,Payment,Code);Test->TestEqual(TEXT("BP nested target"),Code,FString(TEXT("wood")));
        TArray<FEntryHandle> Indexed;UGameCatalogBlueprintLibrary::FindEntryByLabel(Context,TEXT("Basic"),Indexed);Test->TestEqual(TEXT("BP common index"),Indexed.Num(),3);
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
    auto Hammer = Catalog.Tools().Find(TEXT("hammer"));
    auto Wood = Catalog.Supplies().Find(TEXT("wood"));
    if (!TestTrue(TEXT("concrete keys"), Hammer.IsSet() && Wood.IsSet())) return false;
    TestEqual(TEXT("common count"), Catalog.Entries().Count(), 3);
    TestEqual(TEXT("interface count"), Catalog.NamedEntries().Count(), 3);
    TestEqual(TEXT("second interface count"), Catalog.IdentifiableEntries().Count(), 3);
    TestTrue(TEXT("multiple interface identity"), Catalog.IdentifiableEntries().Find(TEXT("hammer"))->IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("concrete to second interface"), Hammer->As<FIdentifiableRef>()->IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("common identity"), Catalog.Entries().Find(TEXT("hammer"))->IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("interface identity"), Catalog.NamedEntries().Find(TEXT("hammer"))->IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("common downcast"), Catalog.Entries().Find(TEXT("hammer"))->AsTool()->IsSameRecord(Hammer.GetValue()));
    TestFalse(TEXT("wrong downcast"), Catalog.Entries().Find(TEXT("hammer"))->AsSupply().IsSet());
    TestEqual(TEXT("embedded field"), Hammer->Power(), 3);
    TestEqual(TEXT("multi-level inherited field"), Hammer->Rank(), 1);
    TestEqual(TEXT("concrete field"), Wood->Quantity(), 5);
    TestEqual(TEXT("composition list"), Hammer->Bundle().Costs().At(0).Amount(), 2);
    TestEqual(TEXT("composition map"), Hammer->Bundle().Alternatives().Find(TEXT("wood"))->Amount(), 5);
    TestTrue(TEXT("nested optional relation present"), Hammer->Bundle().Costs().At(0).Payment().IsSet());
    TestTrue(TEXT("nested relation identity"), Hammer->Bundle().Costs().At(0).Payment()->IsSameRecord(Wood.GetValue()));
    TestFalse(TEXT("nested optional relation absent"), Hammer->Bundle().Alternatives().Find(TEXT("wood"))->Payment().IsSet());
    auto Selection = Catalog.Selections().Find(1);
    TestTrue(TEXT("common target relation"), Selection->Entry().IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("interface target relation"), Selection->Named().IsSameRecord(Wood.GetValue()));
    auto Options = Selection->Options().ToArray();
    TestEqual(TEXT("many-to-many count"), Options.Num(), 2);
    TestTrue(TEXT("many-to-many source order first"), Options[0].IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("many-to-many source order second"), Options[1].IsSameRecord(Wood.GetValue()));
    TestTrue(TEXT("inherited inverse"), Hammer->Selections().ToArray()[0].IsSameRecord(Selection.GetValue()));
    TestEqual(TEXT("common index"), Catalog.Entries().FindByLabel(TEXT("Basic")).Count(), 3);
    TestEqual(TEXT("interface index"), Catalog.NamedEntries().FindByLabel(TEXT("Basic")).Count(), 3);
    TestEqual(TEXT("file count"), Catalog.SourceFiles().Num(), 4);
    TestTrue(TEXT("file/concrete identity"), Catalog.FindToolsFromSource(TEXT("tools-a.yaml")).ToArray()[0].IsSameRecord(Hammer.GetValue()));
    TestTrue(TEXT("file/common identity"), Catalog.FindEntriesFromSource(TEXT("tools-a.yaml")).ToArray()[0].IsSameRecord(Hammer.GetValue()));
    TestEqual(TEXT("file/interface query"), Catalog.FindNamedEntriesFromSource(TEXT("supplies.yaml")).Count(), 1);
    auto Stable = Catalog.Entries().OrderBy([](const FEntryRef& Row) { return Row.Label(); }).ToArray();
    auto Original = Catalog.Entries().All().ToArray();
    for (int32 I=0; I<Stable.Num(); ++I) TestTrue(TEXT("stable equal-value ordering"), Stable[I].IsSameRecord(Original[I]));
    const int32 SupplySource=Definition->Sources.IndexOfByPredicate([](const auto& Source){return Source.Entity==TEXT("supply");});
    auto* Mutable=Tables[SupplySource]->FindRow<FSupply>(Definition->Sources[SupplySource].Rows[0].RowName,TEXT("test"));
    const FString OldCode=Mutable->Code; ON_SCOPE_EXIT {Mutable->Code=OldCode;};
    Mutable->Code=TEXT("hammer");
    TStrongObjectPtr<UGameDataCatalogDefinition> Invalid(DuplicateObject(Definition,GetTransientPackage()));
    Invalid->Sources[SupplySource].bGenerated=false;
    Invalid->Sources[SupplySource].ContentFingerprint=GameDataTableFingerprint(*Tables[SupplySource],true);
    Invalid->Sources[SupplySource].ValidationFingerprint=GameDataSourceFingerprint(Invalid->Sources[SupplySource],TestData::SchemaFingerprint);
    auto Duplicate=Schema->Build(*Invalid,Tables);
    TestFalse(TEXT("common key conflict is not published"),Duplicate.Snapshot.IsValid());
    TestTrue(TEXT("common key conflict diagnostic"),Duplicate.Diagnostics.ContainsByPredicate([](const auto& D){return D.Code==TEXT("UNREAL_KEY_CONFLICT") && D.Entity==TEXT("identifiable");}));
    ADD_LATENT_AUTOMATION_COMMAND(FModelingBlueprintFlow(this,Definition));
    return true;
}
#endif
