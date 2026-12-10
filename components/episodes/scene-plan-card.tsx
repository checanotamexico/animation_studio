"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardList, Loader2, RotateCcw } from "lucide-react";
import { reviewScenePlanAction } from "@/app/actions/episodes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

export interface ScenePlanDecision {
  decision: "APPROVED" | "CHANGES_REQUESTED";
  comments: string | null;
  reviewerName: string;
  createdAt: string;
}

/**
 * Aprobación del plan de escenas (FR-006). Es requisito para pasar el
 * episodio de Preproducción a Producción.
 */
export function ScenePlanCard({
  projectId,
  episodeId,
  approved,
  sceneCount,
  lastDecision,
  canReview,
  reviewOpen,
}: {
  projectId: string;
  episodeId: string;
  approved: boolean;
  sceneCount: number;
  lastDecision: ScenePlanDecision | null;
  canReview: boolean;
  reviewOpen: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [comments, setComments] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(decision: "APPROVED" | "CHANGES_REQUESTED") {
    setError(null);
    startTransition(async () => {
      const res = await reviewScenePlanAction({
        projectId,
        episodeId,
        decision,
        comments,
      });
      if (res.error) {
        setError(res.error);
      } else {
        setComments("");
        router.refresh();
      }
    });
  }

  return (
    <Card data-testid="scene-plan-card">
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          <ClipboardList className="h-4 w-4 text-indigo-400" />
          Plan de escenas
          <Badge variant={approved ? "success" : "warning"}>
            {approved ? "Aprobado" : "Pendiente de aprobación"}
          </Badge>
        </CardTitle>
        <CardDescription>
          {sceneCount} escena(s) planificadas. El plan debe estar aprobado por
          Dirección o Producción para pasar a Producción.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {lastDecision && (
          <p className="text-xs text-muted-foreground">
            Última decisión:{" "}
            <span className="text-foreground">
              {lastDecision.decision === "APPROVED"
                ? "aprobado"
                : "cambios solicitados"}
            </span>{" "}
            por {lastDecision.reviewerName} el{" "}
            {new Date(lastDecision.createdAt).toLocaleString("es-MX")}
            {lastDecision.comments ? ` · “${lastDecision.comments}”` : ""}
          </p>
        )}

        {canReview && reviewOpen && (
          <div className="space-y-2">
            <Textarea
              aria-label="Comentario sobre el plan de escenas"
              placeholder="Comentario (obligatorio para pedir cambios)"
              rows={2}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              disabled={isPending}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => submit("APPROVED")}
                disabled={isPending || sceneCount === 0}
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                Aprobar plan
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => submit("CHANGES_REQUESTED")}
                disabled={isPending}
              >
                <RotateCcw className="h-4 w-4" />
                Pedir cambios
              </Button>
            </div>
          </div>
        )}
        {canReview && !reviewOpen && (
          <p className="text-xs text-muted-foreground">
            El plan solo se revisa mientras el episodio está en Borrador o
            Preproducción.
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-400">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
