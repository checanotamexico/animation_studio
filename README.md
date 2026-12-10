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

### 3. Aplicar la migración SQL en Supabase

Ejecuta el contenido de `supabase/migrations/0001_initial_schema.sql` en el **SQL Editor** de tu proyecto en Supabase (o usa `supabase db push` con Supabase CLI).

### 4. Levantar en desarrollo

```bash
npm run dev
```

Abre `http://localhost:3000`.

## Verificar Sprint 1

Aplica las migraciones en orden de nombre sobre un Supabase de desarrollo. El historial
existente tiene dos archivos con prefijo `0002`. Para una instancia local nueva creada
con Supabase CLI, renumera esos archivos en una copia temporal conservando su orden.
Si usas el SQL Editor, ejecuta cada archivo por separado en el orden indicado por el nombre completo.

Configura `SUPABASE_SERVICE_ROLE_KEY` en el servidor para procesar tareas de generación
y registrar credenciales rechazadas desde la aplicación. En Supabase Auth, habilita la
escritura de auditoría en Postgres para que se copien los eventos de acceso.

- Para pgTAP, ejecuta `supabase test db` desde el proyecto local con la suite de `supabase/tests`.
- Para comparar roles, ejecuta `node --test tests/role-parity.test.mjs` con Node 24.
- Para la prueba E2E, exporta las tres variables de Supabase local y `E1_APP_URL` con la URL local de Next.js.
  Arranca Next.js con el mismo entorno y ejecuta `npx playwright install chromium` seguido de
  `npx playwright test tests/sprint1.e2e.spec.mjs`. La prueba añade datos desechables a la instancia local.

## Verificar Sprint 3

Aplica la migración E3 después de E1. Como el repositorio todavía carece de WP-2.4,
las personas con permiso de aprobación pueden aprobar el plan desde el episodio.
Cambiar la descripción, la acción, el diálogo, la duración o el orden de una escena
invalida el plan. Producción puede configurar presupuestos en USD y habilitar una
confirmación administrativa para excederlos.

- El cron de Vercel ejecuta `GET /api/tasks/process` cada minuto. Configura
  `CRON_SECRET` e `INTERNAL_WORKER_TOKEN` con el mismo valor y
  `SUPABASE_SERVICE_ROLE_KEY` solo en el servidor. Verifica que el plan de
  Vercel del proyecto permita una ejecución por minuto.
- `GENERATION_IMMEDIATE_WORKER=true` permite un disparo adicional tras encolar.
  La cola y el cron siguen siendo responsables de la recuperación.
- `SENTRY_DSN` activa trazas, errores y logs. Las condiciones de alerta se evalúan
  en el worker y emiten los eventos `generation.alert.stalled`,
  `generation.alert.failure_rate` y `generation.alert.budget`. Configura
  los destinatarios y reglas de Issues en el proyecto Sentry correspondiente.
- Para activar correos de revisión, configura `RESEND_API_KEY`,
  `REVIEW_EMAIL_FROM` con un remitente verificado y `REVIEW_EMAIL_APP_URL`
  con el origen HTTPS. Cada usuario puede activar esta entrega desde Avisos.
- Ejecuta `supabase test db` y `npx playwright test tests/sprint3.e2e.spec.mjs`.
  Para E2E, usa una instancia local desechable con las claves locales, exporta
  `E3_APP_URL` y el mismo `INTERNAL_WORKER_TOKEN` en Next.js y en Playwright.
  Mantén apagado el disparo inmediato al ejecutar la prueba.
