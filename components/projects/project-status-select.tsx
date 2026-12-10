"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { updateProjectStatusAction } from "@/app/actions/projects";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  nextProjectStatuses,
  PROJECT_STATUS_LABELS,
} from "@/lib/domain/lifecycle";
import type { ProjectStatus } from "@/types/database";

export function ProjectStatusSelect({
  projectId,
  workspaceId,
  currentStatus,
  disabled,
}: {
  projectId: string;
  workspaceId: string;
  currentStatus: ProjectStatus;
  disabled: boolean;
}) {
  const [value, setValue] = useState<ProjectStatus>(currentStatus);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // Solo se ofrecen las transiciones válidas (la BD es la autoridad).
  const options: ProjectStatus[] = [currentStatus, ...nextProjectStatuses(currentStatus)];

  function handleChange(nextStatus: string) {
    const typedStatus = nextStatus as ProjectStatus;
    const prevStatus = value;
    setValue(typedStatus);
    setError(null);

    startTransition(async () => {
      const result = await updateProjectStatusAction({
        projectId,
        workspaceId,
        status: typedStatus,
      });

      if (result.error) {
        setValue(prevStatus);
        setError(result.error);
      }
    });
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Select
          value={value}
          onValueChange={handleChange}
          disabled={disabled || isPending || options.length === 1}
        >
          <SelectTrigger
            className="h-8 w-44 text-xs"
            aria-label="Cambiar estado del proyecto"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((status) => (
              <SelectItem key={status} value={status} className="text-xs">
                {status === currentStatus
                  ? `${PROJECT_STATUS_LABELS[status]} (actual)`
                  : `→ ${PROJECT_STATUS_LABELS[status]}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {isPending && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
