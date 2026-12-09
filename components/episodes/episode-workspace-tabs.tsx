"use client";

import { useState } from "react";
import { Clapperboard, FileText } from "lucide-react";
import {
  SceneBreakdownTab,
  type SceneAssetOption,
  type SceneWithDetails,
} from "@/components/episodes/scene-breakdown-tab";
import { ScriptEditorTab } from "@/components/episodes/script-editor-tab";
import { Badge } from "@/components/ui/badge";
import type { ProviderAvailabilityInfo } from "@/lib/ai/providers";
import type { Tables } from "@/types/database";

export function EpisodeWorkspaceTabs({
  projectId,
  projectStyle,
  episodeId,
  episodeTitle,
  targetDurationSec,
  scripts,
  scenes,
  availableAssets,
  promptTemplates,
  providers,
  canEditScripts,
  canEditScenes,
  canGenerate,
  canApprove,
  canRequestChanges,
}: {
  projectId: string;
  projectStyle: string;
  episodeId: string;
  episodeTitle: string;
  targetDurationSec: number | null;
  scripts: Tables<"scripts">[];
  scenes: SceneWithDetails[];
  availableAssets: SceneAssetOption[];
  promptTemplates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  canEditScripts: boolean;
  canEditScenes: boolean;
  canGenerate: boolean;
  canApprove: boolean;
  canRequestChanges: boolean;
}) {
  const [activeTab, setActiveTab] = useState<"script" | "scenes">("script");

  const approvedScript = scripts.find((s) => s.status === "APPROVED");

  return (
    <div className="space-y-6">
      {/* Tab Bar */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("script")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "script"
              ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <FileText className="h-4 w-4" />
          Guion
          <Badge variant="outline" className="font-mono text-[10px]">
            {scripts.length === 0
              ? "0"
              : approvedScript
                ? `v${approvedScript.version_number} ✓`
                : `v${scripts[0].version_number}`}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("scenes")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "scenes"
              ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Clapperboard className="h-4 w-4" />
          Desglose de Escenas
          <Badge variant="outline" className="font-mono text-[10px]">
            {scenes.length}
          </Badge>
        </button>
      </div>

      {activeTab === "script" ? (
        <ScriptEditorTab
          projectId={projectId}
          episodeId={episodeId}
          episodeTitle={episodeTitle}
          scripts={scripts}
          canEdit={canEditScripts}
          canApprove={canApprove}
          canRequestChanges={canRequestChanges}
        />
      ) : (
        <SceneBreakdownTab
          projectId={projectId}
          projectStyle={projectStyle}
          episodeId={episodeId}
          episodeTitle={episodeTitle}
          targetDurationSec={targetDurationSec}
          scenes={scenes}
          availableAssets={availableAssets}
          promptTemplates={promptTemplates}
          providers={providers}
          canEdit={canEditScenes}
          canGenerate={canGenerate}
        />
      )}
    </div>
  );
}
