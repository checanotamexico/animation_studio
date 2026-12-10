"use client";

import { createElement, useEffect, useState } from "react";
import { Box, Download, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isPreviewableModel, mediaCategoryOf } from "@/lib/domain/media";

/**
 * Vista previa por tipo de archivo (WP-4.2): imagen, audio, video, modelo
 * glTF en 3D, subtítulos como texto; FBX/USD/rigs y PDF se descargan.
 */
export function MediaPreview({
  url,
  format,
  uri,
  name,
  className = "max-h-[420px]",
}: {
  url: string | null;
  format: string | null;
  uri: string;
  name: string;
  className?: string;
}) {
  const category = mediaCategoryOf(format, uri);

  if (!url) {
    return <p className="p-6 text-center text-xs text-muted-foreground">Sin vista previa disponible.</p>;
  }
  if (category === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={name} className={`${className} w-auto rounded object-contain`} />;
  }
  if (category === "audio") {
    return <audio src={url} controls className="w-full" />;
  }
  if (category === "video") {
    return <video src={url} controls preload="metadata" className={`${className} w-full rounded bg-black`} />;
  }
  if (category === "model" && isPreviewableModel(format, uri)) {
    return <ModelViewer url={url} name={name} />;
  }
  if (category === "subtitle") {
    return <SubtitlePreview url={url} />;
  }
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center text-xs text-muted-foreground">
      {category === "model" || category === "rig" ? (
        <Box className="h-8 w-8 text-indigo-300" />
      ) : (
        <FileText className="h-8 w-8 text-indigo-300" />
      )}
      <p>
        {category === "model" || category === "rig"
          ? "Este formato (FBX, USD, Blender o Maya) no se previsualiza en el navegador."
          : "Este archivo no tiene vista previa."}
      </p>
      <Button asChild size="sm" variant="outline">
        <a href={url} target="_blank" rel="noreferrer">
          <Download className="h-3.5 w-3.5" /> Descargar
        </a>
      </Button>
    </div>
  );
}

function ModelViewer({ url, name }: { url: string; name: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("@google/model-viewer")
      .then(() => !cancelled && setReady(true))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) {
    return <p className="p-6 text-center text-xs text-red-300">No se pudo cargar el visor 3D.</p>;
  }
  if (!ready) {
    return (
      <p className="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando visor 3D…
      </p>
    );
  }
  return createElement("model-viewer", {
    src: url,
    alt: name,
    "camera-controls": true,
    "auto-rotate": true,
    "shadow-intensity": "1",
    style: { width: "100%", height: "380px", background: "#0b0b12", borderRadius: "0.5rem" },
  });
}

function SubtitlePreview({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => !cancelled && setText(t.slice(0, 20_000)))
      .catch(() => !cancelled && setText("No se pudo leer el archivo de subtítulos."));
    return () => {
      cancelled = true;
    };
  }, [url]);
  return (
    <pre className="max-h-[380px] w-full overflow-auto whitespace-pre-wrap rounded bg-background p-3 text-left font-mono text-[11px] text-foreground">
      {text ?? "Cargando…"}
    </pre>
  );
}
