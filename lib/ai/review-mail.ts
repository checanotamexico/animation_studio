import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import { generationEvent } from "@/lib/ai/observability";

export async function deliverReviewMail(supabase: ReturnType<typeof createWorkerSupabaseClient>) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.REVIEW_EMAIL_FROM;
  const site = process.env.REVIEW_EMAIL_APP_URL;
  if (!key || !from || !site) return;
  const base = new URL(site);
  if (base.protocol !== "https:") throw new Error("REVIEW_EMAIL_APP_URL debe usar HTTPS.");
  const { data, error } = await supabase.rpc("claim_review_mail");
  if (error) throw new Error("No se pudo reclamar correo de revisión: " + error.code);
  for (const item of data) {
    const review = new URL("/dashboard/projects/" + item.project_id + "/review/scenes/" + item.scene_id, base);
    const settings = new URL("/dashboard", base);
    let retry: boolean;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
          "Idempotency-Key": "scene-review/" + item.notification_id,
        },
        body: JSON.stringify({
          from, to: [item.email], subject: "Michiestudio IA Animacion · Escena pendiente de revisión",
          text: "Una escena está lista para tu revisión.\n\nAbrir revisión: " + review.href
            + "\n\nPuedes desactivar estos correos desde Avisos en el panel: " + settings.href,
        }),
        signal: AbortSignal.timeout(4000),
      });
      retry = response.status === 429 || response.status >= 500 ||
        (response.status === 409 && await response.json().then((body) => body.name === "concurrent_idempotent_requests", () => false));
      if (!response.ok) generationEvent("generation.review_email_rejected", {}, "HTTP_" + response.status);
    } catch {
      retry = true;
      generationEvent("generation.review_email_transport", {}, "TRANSPORT");
    }
    const { error: finishError } = await supabase.rpc("finish_review_mail", {
      p_id: item.notification_id, p_lease: item.lease, p_retry: retry,
    });
    if (finishError) generationEvent("generation.review_email_finalize_error", {}, finishError.code);
  }
}
