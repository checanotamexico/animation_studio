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
import type { ProjectStatus } from "@/types/database";

const STATUS_OPTIONS: Array<{ value: ProjectStatus; label: string }> = [
  { value: "DRAFT", label: "DRAFT" },
  { value: "ACTIVE", label: "ACTIVE" },
  { value: "PAUSED", label: "PAUSED" },
  { value: "ARCHIVED", label: "ARCHIVED" },
];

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
          disabled={disabled || isPending}
        >
          <SelectTrigger
            className="h-8 w-36 font-mono text-xs"
            aria-label="Cambiar estado del proyecto"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem
                key={opt.value}
                value={opt.value}
                className="font-mono text-xs"
              >
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {isPending && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        )}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
