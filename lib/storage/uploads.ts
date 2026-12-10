import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";

export interface UploadTicket {
  path: string;
  signedUrl: string;
  token: string;
  contentType: string;
}

/**
 * Emite una URL firmada de carga (WP-4.1): el navegador sube el archivo
 * directo a Storage y el servidor de Next.js nunca recibe los bytes, así que
 * no hay límite de cuerpo de Server Actions ni de funciones.
 */
export async function createUploadTicket(
  supabase: SupabaseClient<Database>,
  path: string,
  contentType: string,
): Promise<{ ticket?: UploadTicket; error?: string }> {
  const { data, error } = await supabase.storage
    .from(STUDIO_ASSETS_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    return { error: `No se pudo preparar la carga: ${error?.message ?? "sin respuesta de Storage"}.` };
  }
  return { ticket: { path: data.path, signedUrl: data.signedUrl, token: data.token, contentType } };
}

/**
 * Comprueba que el objeto subido existe, con el tipo y el tamaño esperados.
 * Si no cumple, lo borra para no dejar archivos huérfanos.
 */
export async function verifyUploadedObject(
  supabase: SupabaseClient<Database>,
  path: string,
  expected: { contentType: string; maxBytes: number },
): Promise<{ size?: number; error?: string }> {
  const bucket = supabase.storage.from(STUDIO_ASSETS_BUCKET);
  const { data, error } = await bucket.info(path);
  if (error || !data) {
    return { error: "El archivo no llegó a Storage. Vuelve a subirlo." };
  }
  const size = Number(data.size ?? 0);
  const storedType = (data.contentType ?? "").split(";")[0].trim().toLowerCase();

  let problem: string | null = null;
  if (!size) problem = "El archivo subido está vacío.";
  else if (size > expected.maxBytes) problem = "El archivo subido supera el tamaño permitido.";
  else if (storedType && storedType !== expected.contentType) {
    problem = `El archivo se subió como ${storedType} y se esperaba ${expected.contentType}.`;
  }

  if (problem) {
    await bucket.remove([path]);
    return { error: problem };
  }
  return { size };
}
