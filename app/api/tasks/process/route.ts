import { after, NextResponse } from "next/server";
import { z } from "zod";
import { processGenerationTask } from "@/lib/ai/worker";
import { createClient } from "@/lib/supabase/server";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";

export const dynamic = "force-dynamic";

const processPayloadSchema = z.object({
  taskId: z.string().uuid().optional(),
  async: z.boolean().optional().default(false),
});

/**
 * Endpoint interno para procesar tareas en cola `QUEUED`:
 * - Acepta sesión autenticada de un miembro activo del workspace, O
 * - `Authorization: Bearer <INTERNAL_WORKER_TOKEN>` (cuando está configurado para cron/webhooks).
 */
export async function POST(request: Request) {
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const parsed = processPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload inválido.", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const authHeader = request.headers.get("authorization");
  const expectedToken = process.env.INTERNAL_WORKER_TOKEN?.trim();
  const isInternalWorker =
    Boolean(expectedToken) && authHeader === `Bearer ${expectedToken}`;

  if (isInternalWorker) {
    try {
      const adminClient = createWorkerSupabaseClient();
      let targetTaskId = parsed.data.taskId;

      if (!targetTaskId) {
        const { data: nextTask } = await adminClient
          .from("generation_tasks")
          .select("id")
          .eq("status", "QUEUED")
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();

        if (!nextTask) {
          return NextResponse.json({
            processed: false,
            message: "No hay tareas QUEUED pendientes.",
          });
        }
        targetTaskId = nextTask.id;
      }

      if (parsed.data.async) {
        const idToRun = targetTaskId;
        after(async () => {
          await processGenerationTask(idToRun, { supabase: adminClient });
        });
        return NextResponse.json(
          { accepted: true, taskId: idToRun },
          { status: 202 },
        );
      }

      const result = await processGenerationTask(targetTaskId, {
        supabase: adminClient,
      });
      return NextResponse.json({ processed: true, result });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Error ejecutando worker interno.",
        },
        { status: 500 },
      );
    }
  }

  // Modo sesión autenticada de usuario (respetando RLS)
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: "No autenticado." },
      { status: 401 },
    );
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  let targetTaskId = parsed.data.taskId;

  if (!targetTaskId) {
    const { data: nextTask } = await supabase
      .from("generation_tasks")
      .select("id")
      .eq("status", "QUEUED")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!nextTask) {
      return NextResponse.json({
        processed: false,
        message: "No hay tareas QUEUED pendientes en tus workspaces.",
      });
    }
    targetTaskId = nextTask.id;
  }

  if (parsed.data.async) {
    const idToRun = targetTaskId;
    const accessToken = session?.access_token;
    after(async () => {
      await processGenerationTask(idToRun, {
        accessToken,
        actorUserId: user.id,
      });
    });
    return NextResponse.json(
      { accepted: true, taskId: idToRun },
      { status: 202 },
    );
  }

  const result = await processGenerationTask(targetTaskId, {
    supabase,
    actorUserId: user.id,
  });

  return NextResponse.json({ processed: true, result });
}
