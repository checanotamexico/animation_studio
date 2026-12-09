"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2 } from "lucide-react";
import { duplicateProjectAction } from "@/app/actions/projects";
import { Button } from "@/components/ui/button";

/**
 * Duplica el proyecto en una sola transacción (WP-2.3): plantillas, personajes
 * y la última versión aprobada de cada activo. No copia generaciones ni
 * exportaciones.
 */
export function DuplicateProjectButton({
  workspaceId,
  projectId,
  projectTitle,
}: {
  workspaceId: string;
  projectId: string;
  projectTitle: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function duplicate() {
    const title = window.prompt(
      "Título del nuevo proyecto:",
      `${projectTitle} (copia)`,
    );
    if (title === null) return;
    setError(null);
    startTransition(async () => {
      const result = await duplicateProjectAction({ workspaceId, projectId, title });
      if (result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <span className="inline-flex flex-col">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={duplicate}
        disabled={isPending}
        aria-label={`Duplicar ${projectTitle}`}
      >
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
        Duplicar
      </Button>
      {error && <span className="mt-1 max-w-48 text-xs text-red-400">{error}</span>}
    </span>
  );
}
