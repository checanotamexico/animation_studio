# AI Animation Studio — MVP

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

Las migraciones viven en `supabase/migrations/` con prefijo de timestamp y se aplican en orden con Supabase CLI:

```bash
npx supabase@3.5.0 link --project-ref <tu-project-ref>
npx supabase@3.5.0 db push
```

> **Proyectos donde ya se aplicaron las migraciones a mano (SQL Editor) o con los nombres antiguos `0001_…`–`0005_…`:** registra las versiones como aplicadas antes del primer `db push`, para que la CLI no intente re-ejecutarlas:
>
> ```bash
> npx supabase@3.5.0 migration repair --status applied 20261101000000 20261101000100 20261101000200 20261101000300 20261101000400 20261101000500
> ```
>
> Si el historial remoto aún contiene las versiones antiguas (`0001`…`0005`), márcalas primero como revertidas con `migration repair --status reverted 0001 0002 0003 0004 0005`. Haz un respaldo antes y pruébalo primero en *staging*.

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
