import { NextResponse, type NextRequest } from "next/server";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { createClient } from "@/lib/supabase/server";

const FILE_KEYS = new Set(["master", "vertical", "srt", "vtt", "thumbnail", "cover", "bundle"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Descarga controlada (WP-4.4): solo exportaciones APPROVED, cada descarga
 * queda en la auditoría (EXPORT_DOWNLOADED) y se entrega un enlace de 60 s.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ exportId: string }> },
) {
  const { exportId } = await params;
  const file = request.nextUrl.searchParams.get("file") ?? "master";
  if (!UUID.test(exportId) || !FILE_KEYS.has(file)) {
    return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Inicia sesión para descargar." }, { status: 401 });
  }

  // Valida membresía y estado APPROVED, y registra la descarga.
  const { data: path, error } = await supabase.rpc("record_export_download", {
    p_export_id: exportId,
    p_file: file,
  });
  if (error || !path) {
    const status = error?.code === "42501" ? 404 : 409;
    const message = status === 404 ? "Exportación no encontrada."
      : error?.code === "22023" ? error.message : "Archivo no disponible.";
    return NextResponse.json({ error: message }, { status });
  }

  const filename = path.split("/").pop() ?? `${file}`;
  const { data } = await supabase.storage
    .from(STUDIO_ASSETS_BUCKET)
    .createSignedUrl(path, 60, { download: filename });
  if (!data?.signedUrl) {
    return NextResponse.json({ error: "No se pudo generar el enlace." }, { status: 500 });
  }
  return NextResponse.redirect(data.signedUrl, { status: 303 });
}
