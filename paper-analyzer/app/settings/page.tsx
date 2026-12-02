import SettingsForm from "@/components/SettingsForm";
import { listCategories } from "@/lib/records";
import { aiConfig, getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const c = aiConfig();
  return (
    <main>
      <h1>설정</h1>
      <SettingsForm
        initial={{
          provider: getSetting("ai.provider") ?? "",
          model: getSetting("ai.model") ?? "",
          visionModel: getSetting("ai.vision_model") ?? "",
          embedModel: getSetting("ai.embed_model") ?? "",
          trendYears: Number(getSetting("trends.years") ?? 3),
        }}
        status={{ provider: c.provider, model: c.model, configured: c.configured, problem: c.problem, hasKey: c.apiKey.length > 0 }}
        categories={listCategories()}
      />
    </main>
  );
}
