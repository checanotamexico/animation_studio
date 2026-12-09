"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateEpisodeStatusAction } from "@/app/actions/episodes";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EPISODE_STATUS_ORDER } from "@/lib/domain/metadata";
import type { EpisodeStatus } from "@/types/database";

const LABELS: Record<EpisodeStatus, string> = {
  DRAFT: "DRAFT",
  IN_PREP: "IN_PREP",
  IN_PRODUCTION: "IN_PRODUCTION",
  IN_REVIEW: "IN_REVIEW",
  APPROVED: "APPROVED",
  EXPORTED: "EXPORTED",
};

export function EpisodeStatusSelect({
  projectId,
  episodeId,
  currentStatus,
  canEdit,
  canApprove,
}: {
  projectId: string;
  episodeId: string;
  currentStatus: EpisodeStatus;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleChange(nextStatus: string) {
    setError(null);
    startTransition(async () => {
      const result = await updateEpisodeStatusAction({
        projectId,
        episodeId,
        status: nextStatus as EpisodeStatus,
      });
      if (result.error) {
        setError(result.error);
      } else {
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-1">
      <Select
        value={currentStatus}
        onValueChange={handleChange}
        disabled={!canEdit || isPending}
      >
        <SelectTrigger className="h-8 w-40 font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EPISODE_STATUS_ORDER.map((status) => {
            const requiresApproval =
              status === "APPROVED" || status === "EXPORTED";
            return (
              <SelectItem
                key={status}
                value={status}
                disabled={requiresApproval && !canApprove}
              >
                {LABELS[status]}
                {requiresApproval && !canApprove ? " (Dir/Admin)" : ""}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}
