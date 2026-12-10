# Michiestudio IA Animacion — by Checa Nota México

Plataforma web para coordinar producción audiovisual asistida por IA desde el brief hasta el master aprobado.

## Stack Tecnológico

- **Framework:** Next.js 15 (App Router), React 19, TypeScript
- **UI & Estilos:** Tailwind CSS v4 + Shadcn/UI (Radix Primitives) + Lucide Icons
- **Base de Datos & Auth:** Supabase (PostgreSQL + Supabase Auth + `@supabase/ssr`)
- **Despliegue:** GitHub + Vercel (100% compatible con serverless)

## Configuración Rápida

### 1. Instalar dependencias

```bash
npm install
```

### 2. Configurar variables de entorno

Copia `.env.example` a `.env.local` y completa las credenciales de tu proyecto en Supabase:

```bash
cp .env.example .env.local
```

> **Seguridad:** Nunca agregues el prefijo `NEXT_PUBLIC_` a `SUPABASE_SERVICE_ROLE_KEY` ni a futuras API keys de proveedores de IA.

### 3. Aplicar las migraciones SQL en Supabase

Las migraciones viven en `supabase/migrations/` y la CLI las aplica en orden de versión (el prefijo antes del primer `_`). Las seis iniciales conservan los nombres `0001_…`–`0005_…` y `00021_…` con los que ya están registradas en el proyecto remoto; las posteriores usan prefijo de fecha y hora.

```bash
npx supabase@3.5.0 link --project-ref <tu-project-ref>
npx supabase@3.5.0 migration list
npx supabase@3.5.0 db push
```

> Revisa `migration list` antes del `db push`: solo deben aparecer como pendientes las migraciones nuevas. Haz un respaldo antes y pruébalo primero en *staging*.

### 4. Levantar en desarrollo

```bash
npm run dev
```

Abre `http://localhost:3000`.

## Desarrollo local con Supabase y datos semilla

Requiere Docker. El stack local aplica todas las migraciones y `supabase/seed.sql`:

```bash
npx supabase@3.5.0 start
npm run db:reset
```

Toma `API URL` y la clave anónima o *publishable* de `npx supabase@3.5.0 status` y colócalas en `.env.local`.

El seed crea el workspace **Estudio Demo** con el proyecto piloto *El Michinoticiero* (episodio 1, 3 escenas, 2 personajes y 1 escenario) y un usuario por rol. Todos usan la contraseña `Studio-Demo-2026!`, que es **solo para uso local**:

| Rol | Usuario |
|---|---|
| PRODUCER_ADMIN | `productor@studio.test` |
| CREATIVE_DIRECTOR | `director@studio.test` |
| WRITER | `guionista@studio.test` |
| CHARACTER_DESIGNER | `disenador@studio.test` |
| ANIMATOR_3D | `animador@studio.test` |
| EDITOR | `editor@studio.test` |
| QA_REVIEWER | `qa@studio.test` |
| Otro workspace (pruebas de aislamiento) | `externo@otro-estudio.test` |

> `supabase db push` no aplica el seed. Nunca lo ejecutes contra un proyecto remoto.

Para probar la administración de miembros, entra como `productor@studio.test` y ve a **Administración → Miembros**. El enlace de invitación se muestra en pantalla; el MVP no envía correos.

## Exportación y medios (S4)

- El ensamble del master usa **FFmpeg/ffprobe** en el servidor. En local basta con tenerlos en el `PATH`; en Vercel define `FFMPEG_PATH` y `FFPROBE_PATH` (por ejemplo con binarios estáticos incluidos en la función).
- Las páginas de exportación declaran `maxDuration = 300`: el ensamble corre en segundo plano (`after()`) dentro de ese límite, sin cola dedicada.
- Los archivos se suben **directo a Storage** con URL firmada. El bucket `studio-assets` acepta hasta 500 MB por archivo; en Supabase alojado, el límite global de Storage del proyecto también debe ser de al menos 500 MB.

## Generación con IA: cola, costos y avisos (S3)

- Las tareas de generación entran a una cola durable (pgmq) en la misma transacción que crea la tarea. El worker reclama intentos con un identificador de ejecución, envía *heartbeat* y un *reaper* recupera los intentos que lo pierden.
- Antes de encolar se valida: plan de escenas aprobado y vigente (editar una escena lo invalida), activos aprobados y vinculados, voz configurada y presupuesto disponible. Producción define presupuestos en USD por proyecto y episodio.
- **El disparo cada minuto lo hace Supabase Cron** (`pg_cron` + `pg_net`), porque el plan Hobby de Vercel solo permite crons diarios. La migración `20261210000200_s3_supabase_cron_worker.sql` programa el job `studio-generation-worker`. Este solo llama a `/api/tasks/process` cuando hay tareas en cola o en curso, o correos de revisión pendientes. Después de `db push`, guarda la URL y el token en Vault desde el SQL Editor de Supabase (nunca en el repositorio):

  ```sql
  select vault.create_secret('https://<tu-app>.vercel.app/api/tasks/process', 'studio_worker_url');
  select vault.create_secret('<mismo valor que INTERNAL_WORKER_TOKEN>', 'studio_worker_token');
  ```

  Revisa las ejecuciones en **Integrations → Cron** o con `select * from net._http_response order by created desc limit 10;`.
- `vercel.json` conserva un cron **diario** de respaldo, compatible con Hobby. El endpoint acepta `CRON_SECRET` (Vercel Cron) o `INTERNAL_WORKER_TOKEN` (Supabase Cron, disparo inmediato y pruebas). Configura ambos y `SUPABASE_SERVICE_ROLE_KEY` solo en el servidor.
- `GENERATION_IMMEDIATE_WORKER=true` dispara el worker justo después de encolar; la cola y el cron siguen siendo responsables de la recuperación.
- `SENTRY_DSN` activa trazas, errores y alertas (`generation.alert.stalled`, `generation.alert.failure_rate`, `generation.alert.budget`).
- Correo de revisión opcional: `RESEND_API_KEY`, `REVIEW_EMAIL_FROM` (remitente verificado) y `REVIEW_EMAIL_APP_URL` (origen HTTPS). Cada usuario lo activa desde **Avisos**.
- Proveedores (PD-03, WP-3.5): **Claude** para texto (`ANTHROPIC_API_KEY`, `ANTHROPIC_TEXT_MODEL`), **ElevenLabs** para voz (`ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL`, `ELEVENLABS_ALLOWED_VOICE_IDS`, `ELEVENLABS_DEFAULT_VOICE_ID`) y **Gemini** para imagen y video (`GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL`, `GEMINI_VIDEO_MODEL`). Los modelos se definen por variable de entorno; un modelo de video sin configurar no se ofrece en la UI.
- ElevenLabs solo locuta con voces de la lista autorizada. Agrega una voz clonada únicamente con el consentimiento firmado de su dueño.
- Costos reales: Claude se calcula con los tokens que reporta la API. ElevenLabs y video usan la tarifa que configures (`ELEVENLABS_USD_PER_1K_CHARS`, `GEMINI_VIDEO_USD_PER_SECOND`); sin tarifa, el costo queda como estimado.
- Un video que no termina dentro del límite de la tarea (180 s) falla **sin reintento automático**, porque la operación sigue cobrando en el proveedor. El error incluye el nombre de la operación para revisarla.
- En Supabase Auth habilita la escritura de auditoría en Postgres para que los accesos se copien a `audit_logs`.

## Calidad, operación y Go/No-Go del piloto (S5)

- **Reporte del piloto** (`/dashboard/pilot`):
  - métricas PD-07 por episodio (M1–M9 y segundos de video nuevos) y detalle por escena;
  - decisión Go / Revisar / No-Go sobre los episodios con master aprobado;
  - exportación CSV.
  - Producer Admin y Creative Director capturan M2 (horas-persona) y M9 (panel).
  - Los datos salen de las vistas `pilot_episode_metrics` y `pilot_scene_metrics` (con `security_invoker`, respetan la RLS).
- **Auditoría** (`/dashboard/admin/audit`): filtros por acción, entidad, usuario y fechas, con CSV.
- **Búsqueda global**: caja en la cabecera y página `/dashboard/search`. Texto completo en español (`search_workspace`, índices GIN); respeta la RLS.
- **Filtros por estado** en las listas de proyectos y de episodios.
- **Retención PD-06**:
  - `studio-retention-daily` (Supabase Cron) llama a `/api/ops/retention`;
  - sin `RETENTION_PURGE_ENABLED=true` solo hace un simulacro.
- **Portabilidad y privacidad**:
  - exportación JSON del workspace (**Miembros → Exportar datos**);
  - anonimización de cuentas suspendidas.
- **Accesibilidad**: las pruebas E2E ejecutan axe (WCAG 2.1 A/AA) en las pantallas principales y fallan ante violaciones serias o críticas.

Operación, respaldos, rotación de secretos y restauración: [docs/OPERACION.md](docs/OPERACION.md).

## Pruebas

| Capa | Comando | Ubicación |
|---|---|---|
| Unitarias (Vitest) | `npm run test:unit` | `tests/unit/` |
| Base de datos (pgTAP: RLS, triggers, puertas de calidad) | `npm run test:db` (requiere el stack local) | `supabase/tests/database/` |
| E2E (Playwright) | `npm run build && E2E_SUPABASE=1 npm run test:e2e` | `e2e/` |

- Las pruebas pgTAP usan los helpers de `supabase/tests/database/00000-test-helpers.test.sql`. Por ejemplo, `tests.authenticate_as('qa@studio.test')` actúa como ese usuario bajo RLS.
- Las pruebas E2E marcadas con `@supabase` se omiten si no se define `E2E_SUPABASE=1`.
- `tests.create_user(email)` crea un usuario de prueba en `auth.users` (para invitaciones y perfiles).
- La CI (`.github/workflows/ci.yml`) ejecuta en cada push: tipos, lint, pruebas unitarias, migraciones en limpio con `supabase db reset`, pgTAP y E2E contra Supabase local.
