import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { processGenerationBatch } from "@/lib/ai/worker";
import { flushGenerationTelemetry, generationEvent } from "@/lib/ai/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

function authorized(request: Request) {
  const secret = process.env.INTERNAL_WORKER_TOKEN?.trim();
  if (!secret) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret));
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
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
