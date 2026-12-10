# Validación Audiovisual Automatizada de Exportaciones

Guía técnica y operativa del sistema de validación audiovisual de extremo a extremo para el pipeline de exportación de **El Michinoticiero** (`Michiestudio IA Animacion`).

> **Alcance editorial vs. técnico:** Esta validación automatizada verifica **conformidad técnica, integridad y reproducibilidad** sobre los artefactos finales generados en disco (y distingue explícitamente pruebas sintéticas en CI). **No sustituye** la revisión editorial, narrativa ni de calidad audiovisual humana antes de aprobar y publicar un episodio.

---

## 1. Contratos de salida versionados por preset (`v1.0.0`)

Los contratos viven en [lib/export/contracts.ts](../lib/export/contracts.ts) y complementan los presets de [lib/export/presets.ts](../lib/export/presets.ts).

| Preset | Versión | Contenedor / MIME | Video | Audio | Subtítulos | Entregables auxiliares requeridos |
|---|---|---|---|---|---|---|
| `MASTER_16_9` | `1.0.0` | MP4 (`mp4`/`mov`, `video/mp4`, `+faststart`) | H.264 `High`, `1920×1080` (`16:9` horizontal), `30 fps` CFR, `yuv420p`, objetivo `14 Mbps` (máx. `16 Mbps` +5%) | Requerido: AAC `48 kHz` estéreo (`2 ch`), objetivo `320 kbps` (aviso < `128 kbps`), `-14 LUFS` (±1 LU), pico verdadero `≤ -1 dBTP` | Requeridos: SRT + WebVTT (`es-MX`, UTF-8, ≤42 chars/línea, ≤2 líneas, ≤25 CPS) | `master`, `vertical`, `srt`, `vtt`, `thumbnail` (`1280×720` JPG `< 2 MB`), `cover` (`1080×1920` PNG `< 10 MB`), `bundle` (`paquete-produccion.json` si existe) |
| `VERTICAL_9_16` | `1.0.0` | MP4 (`mp4`/`mov`, `video/mp4`, `+faststart`) | H.264 `High`, `1080×1920` (`9:16` vertical), `30 fps` CFR, `yuv420p`, objetivo `11 Mbps` (máx. `12 Mbps` +5%), duración `≤ 90 s`, zonas seguras 15% arriba / 20% abajo | Igual a `MASTER_16_9` | Opcionales en derivada directa | `vertical` (portada `1080×1920` opcional si se valida aislada) |
| `PRODUCTION_BUNDLE` | `1.0.0` | JSON (`application/json`, UTF-8) | N/A | N/A | N/A | `bundle` con campos obligatorios: `schema_version`, `episode`, `timeline`, `distribution_metadata`, `checklist` |
| Legado (`MASTER_1080P_MP4`, `SOCIAL_VERTICAL_9_16`, `PRODUCTION_BUNDLE_JSON`) | `1.0.0` | Mapeados a su preset canónico solo para lectura histórica | — | — | — | — |

---

## 2. Qué se valida sobre los artefactos finales

El módulo aislado [lib/media/export-validator.ts](../lib/media/export-validator.ts) inspecciona los archivos **terminados** (no solo los argumentos solicitados al encoder):

1. **Contenedor y decodificación (`ffprobe` + `ffmpeg -v error -xerror -f null -`):**
   - El contenedor abre y corresponde a MP4/MOV.
   - Tamaño `> 0 bytes` y duración `> 0 s`.
   - Decodificación completa sin paquetes corruptos ni truncamiento (`decode_integrity`).
2. **Video:**
   - Presencia de pista de video, códec `h264`, perfil `High`, `pix_fmt = yuv420p`.
   - Resolución exacta, orientación sin rotación residual en metadatos y relación de aspecto (`DAR`/`SAR`).
   - Cuadros por segundo constantes (`r_frame_rate` y `avg_frame_rate`).
   - Bitrate dentro del techo (`maxKbps` + margen) y advertencia si cae a niveles anormalmente bajos.
   - Duración máxima en vertical (`≤ 90 s`).
3. **Audio:**
   - Presencia de pista de audio, códec `aac`, `48 kHz`, `2` canales (estéreo) y advertencia por bitrate bajo.
   - Sonoridad integrada EBU R128 (`loudnorm` en `-14 LUFS ± 1 LU`).
   - Pico verdadero (`≤ -1 dBTP`) y detección explícita de clipping digital (`≥ 0 dBTP`).
   - Detección de silencio accidental (`silencedetect`): advertencia por tramos prolongados / proporción alta, bloqueo si la pista está casi completamente muda (`≥ 90%`).
4. **Sincronización y duración:**
   - Desfase de duración entre stream de video y stream de audio (`av_sync_duration`).
   - Desfase de inicio (`start_time`) entre video y audio (`av_sync_start`).
   - Duración ensamblada frente al plan de escenas (`scene_plan_duration`).
   - Duración frente al objetivo del episodio (`target_duration`).
   - Alineación de la variante vertical frente a `min(duración_master, 90 s)` (`vertical_duration_alignment`).
5. **Subtítulos (`SRT` y `WebVTT`):**
   - Decodificación UTF-8 estricta (rechaza bytes inválidos y `U+FFFD`).
   - Sintaxis SRT (`HH:MM:SS,mmm --> HH:MM:SS,mmm`) y cabecera `WEBVTT` + `Language: es-MX`.
   - Marcas de tiempo crecientes, sin solapamientos significativos y dentro de la duración del video.
   - Legibilidad básica (longitud de línea, líneas por bloque, caracteres/segundo, duración mínima).
   - Paridad de conteo y cierre entre SRT y WebVTT, y correspondencia cuando existen escenas con diálogo.
6. **Entregables auxiliares e integridad:**
   - Existencia, tamaño `> 0` y checksum **SHA-256** de todos los artefactos (`master`, `vertical`, `srt`, `vtt`, `thumbnail`, `cover`, `bundle`).
   - Dimensiones y formato real de `thumbnail` (`1280×720` JPG `< 2 MB`) y `cover` (`1080×1920` PNG `< 10 MB`) verificados con `ffprobe` (y respaldo binario de encabezados).
   - Validez JSON y campos mínimos de `paquete-produccion.json`.

---

## 3. Política de bloqueo y umbrales configurables

La política se resuelve en [lib/media/validation-config.ts](../lib/media/validation-config.ts):

- **Errores bloqueantes (`blocking: true`):** impiden que la exportación pase a `VALIDATING` (pasa a `FAILED` con diagnóstico accionable). El trigger `enforce_export_update` en Postgres impide aprobar cualquier exportación con `validation->>'passed' <> 'true'`.
- **Advertencias no bloqueantes (`severity: "warning", blocking: false`):** permiten pasar a `VALIDATING` con estado `PASSED_WITH_WARNINGS` y quedan visibles en el Centro de Exportación y en `validacion-reporte.json`.
- **Checks no degradables:** `file_exists`, `file_non_empty`, `container`, `decode_integrity`, `video`, `audio`, `checksum` y `artifact_integrity` nunca pueden degradarse a no bloqueantes.

### Variables de entorno configurables

| Variable | Default | Descripción |
|---|---|---|
| `EXPORT_VALIDATION_DURATION_TOLERANCE_RATIO` | `0.1` | Tolerancia relativa (±10%) frente a la duración objetivo del episodio. |
| `EXPORT_VALIDATION_SCENE_DURATION_TOLERANCE_SEC` | `1.5` | Diferencia máxima (s) entre la suma de escenas planeadas y el master ensamblado. |
| `EXPORT_VALIDATION_VERTICAL_DURATION_TOLERANCE_SEC` | `0.75` | Tolerancia (s) de la vertical respecto a `min(master, 90 s)`. |
| `EXPORT_VALIDATION_AV_SYNC_MAX_DRIFT_SEC` | `0.25` | Desfase máximo (s) entre duración de stream de video y audio. |
| `EXPORT_VALIDATION_AV_SYNC_MAX_START_OFFSET_SEC` | `0.1` | Diferencia máxima (s) entre `start_time` de video y audio. |
| `EXPORT_VALIDATION_LOUDNESS_TOLERANCE_LU` | `1` | Tolerancia (LU) sobre `-14 LUFS`. |
| `EXPORT_VALIDATION_TRUE_PEAK_TOLERANCE_DB` | `0.1` | Margen (dB) sobre `-1 dBTP`. |
| `EXPORT_VALIDATION_CLIPPING_HARD_DBTP` | `0` | Umbral (dBTP) para etiquetar clipping duro. |
| `EXPORT_VALIDATION_SILENCE_NOISE_DB` | `-50` | Nivel de ruido (dB) para `silencedetect`. |
| `EXPORT_VALIDATION_SILENCE_MIN_SEC` | `2.0` | Duración mínima (s) de tramo para reportar silencio. |
| `EXPORT_VALIDATION_SILENCE_MAX_RATIO_WARN` | `0.4` | Proporción de silencio (0..1) que genera advertencia. |
| `EXPORT_VALIDATION_SILENCE_MAX_RATIO_BLOCK` | `0.9` | Proporción de silencio (0..1) que bloquea la exportación. |
| `EXPORT_VALIDATION_SUBTITLE_MAX_LINE` | `42` | Máximo de caracteres por línea en subtítulos (advertencia). |
| `EXPORT_VALIDATION_SUBTITLE_MAX_LINES` | `2` | Máximo de líneas por bloque (advertencia). |
| `EXPORT_VALIDATION_SUBTITLE_MAX_CPS` | `25` | Máximo de caracteres por segundo (advertencia). |
| `EXPORT_VALIDATION_STRICT_WARNINGS` | `false` | Si es `true`, promueve todas las advertencias a bloqueantes. |
| `EXPORT_VALIDATION_BLOCKING_CHECKS` | `""` | Lista separada por comas de IDs de checks de advertencia a promover como bloqueantes. |
| `EXPORT_VALIDATION_NON_BLOCKING_CHECKS` | `""` | Lista separada por comas de IDs no críticos a degradar a advertencia. |
| `EXPORT_VALIDATION_VERIFY_DECODE` | `true` | Habilita verificación completa de decodificación con FFmpeg. |
| `EXPORT_VALIDATION_DETECT_SILENCE` | `true` | Habilita análisis de silencio accidental (`silencedetect`). |

---

## 4. Dependencias, versiones soportadas y entorno reproducible

- **Node.js:** `>= 22`
- **FFmpeg y FFprobe:** versiones **5.1, 6.x o 7.x** compiladas con `libx264`, `aac`, `loudnorm`, `silencedetect`, `mjpeg` y `png`.
- **Variables de ruta:** `FFMPEG_PATH` y `FFPROBE_PATH` (si se omiten se usan `ffmpeg` y `ffprobe` del `PATH`).
- **CI reproducible (`.github/workflows/ci.yml`):** el job `static` instala `ffmpeg` en Ubuntu (`apt-get install -y --no-install-recommends ffmpeg`) y ejecuta `npm run test:unit`, lo que corre tanto las pruebas unitarias con fixtures como las pruebas de integración reales (`tests/unit/media-pipeline.test.ts`).
- **Ejecución local:**
  ```bash
  # Verificar que FFmpeg y FFprobe responden
  ffmpeg -version
  ffprobe -version

  # Ejecutar pruebas unitarias + integración audiovisual real
  npm run test:unit
  ```

---

## 5. Observabilidad y privacidad

Cada ejecución registra en logs estructurados (`export_validation_completed`), en `exports.validation.observability` y en `validacion-reporte.json`:
- `export_id` y `correlation_id` (`export-<id>-v<version>`)
- `preset_id` y `contract_version`
- `ffmpeg_version` y `ffprobe_version`
- `effective_parameters`, `thresholds`, `policy` y `duration_ms`

La función `sanitizeObservability` elimina cualquier clave sensible (`token`, `secret`, `password`, `authorization`, `api_key`, `signed_url`, `cookie`) antes de persistir o loguear.

---

## 6. Límites conocidos

1. **Calidad perceptual/editorial:** no detecta errores de guion, continuidad visual, arte, pronunciación, ritmo editorial ni sincronía labial fina de personajes animados.
2. **Clips externos largos:** la decodificación completa (`verifyMediaDecode`) recorre todo el archivo; en funciones serverless con `maxDuration = 300`, episodios muy largos requieren el worker durable de exportación (Issue #9).
3. **Subtítulos externos sin cabecera `Language`:** un `.vtt` externo sin `Language:` genera advertencia no bloqueante para no rechazar exportaciones simples de editores externos; un idioma explícito distinto a `es-MX` sí bloquea.
4. **Detección de silencio en escenas contemplativas:** episodios con largas pausas dramáticas pueden disparar la advertencia `audio_silence`; ajustar `EXPORT_VALIDATION_SILENCE_MIN_SEC` o `EXPORT_VALIDATION_SILENCE_MAX_RATIO_WARN` si corresponde.

---

## 7. Procedimiento para diagnosticar fallos

1. Abre **Centro de Exportación → Historial → Detalle** en la versión fallida (o descarga `validacion-reporte.json`).
2. Revisa `blocking_failures` y los campos `expected`, `observed` y `remediation` de cada check en rojo.
3. Busca el `correlation_id` en los logs del servidor/worker (`event: "export_validation_completed"`).
4. Causas frecuentes:
   - **`container` / `decode_integrity`:** archivo externo truncado durante la subida o corrupto. Re-exporta desde el editor (Clipchamp) en MP4 H.264/AAC y vuelve a subirlo.
   - **`resolution` / `fps` / `orientation` / `pix_fmt`:** master externo exportado en 720p, 24/60 fps o VFR. Re-exporta a `1920×1080`, `30 fps` CFR, `yuv420p`.
   - **`loudness` / `true_peak` / `audio_silence`:** pista sin voz, volumen fuera de `-14 LUFS` o picos arriba de `-1 dBTP`. Normaliza en dos pasadas o revisa que las escenas con diálogo tengan audio aprobado.
   - **`av_sync_duration` / `av_sync_start`:** pista de audio más corta/larga que el video o desfasada al inicio. Re-codifica con `setpts=PTS-STARTPTS` y recorte uniforme.
   - **`subtitle_*`:** archivo no guardado en UTF-8, formato roto, idioma distinto a `es-MX` o subtítulos que exceden el final del video. Corrige o regenera desde el diálogo del episodio.
   - **`thumbnail` / `cover` / `bundle_manifest`:** imagen fuera de dimensiones/peso o `paquete-produccion.json` ausente/corrupto. Re-ejecuta la exportación y verifica cuota del bucket `studio-assets`.
