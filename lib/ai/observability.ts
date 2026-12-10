import * as Sentry from "@sentry/node";

type Tags = Record<string, string>;
let initialized = false;

function configured() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return false;
  if (!initialized) {
    Sentry.init({ dsn, tracesSampleRate: 0.1, beforeSend(event) {
      delete event.request;
      delete event.user;
      return event;
    } });
    initialized = true;
  }
  return true;
}

export function generationSpan<T>(name: string, tags: Tags, fn: () => Promise<T>): Promise<T> {
  return configured() ? Sentry.startSpan({ name, op: "generation", attributes: tags }, fn) : fn();
}

export function generationEvent(name: string, tags: Tags, code: string, error?: unknown) {
  const attributes = { ...tags, code };
  if (!configured()) {
    console.warn(name, attributes);
    return;
  }
  Sentry.logger.warn(name, attributes);
  Sentry.withScope((scope) => {
    scope.setTags(attributes);
    scope.setFingerprint([name, tags.provider ?? "studio", code]);
    if (error) Sentry.captureException(error);
    else if (name.startsWith("generation.alert.")) Sentry.captureMessage(name, "warning");
  });
}

export async function flushGenerationTelemetry() {
  if (initialized) await Sentry.flush(1500);
}
