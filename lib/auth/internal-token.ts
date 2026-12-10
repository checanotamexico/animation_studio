import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Autoriza llamadas internas (Supabase Cron, Vercel Cron, acción inmediata, E2E).
 * Acepta CRON_SECRET o INTERNAL_WORKER_TOKEN como Bearer; compara resúmenes SHA-256
 * en tiempo constante. Sin ningún secreto configurado, rechaza todo.
 */
export function isAuthorizedInternalRequest(request: Request): boolean {
  const secrets = [process.env.CRON_SECRET, process.env.INTERNAL_WORKER_TOKEN]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  if (secrets.length === 0) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const received = digest(request.headers.get("authorization") ?? "");
  return secrets.some((secret) => timingSafeEqual(received, digest("Bearer " + secret)));
}
