import { NextResponse } from "next/server";
import { isAuthorizedInternalRequest } from "@/lib/auth/internal-token";
import { processGenerationBatch } from "@/lib/ai/worker";
import { flushGenerationTelemetry, generationEvent } from "@/lib/ai/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function GET(request: Request) {
  if (!isAuthorizedInternalRequest(request)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    return NextResponse.json(await processGenerationBatch());
  } catch (error) {
    generationEvent("generation.batch_error", {}, "WORKER", error);
    return NextResponse.json({ error: "No se pudo procesar la cola." }, { status: 503 });
  } finally {
    await flushGenerationTelemetry();
  }
}

export const POST = GET;
