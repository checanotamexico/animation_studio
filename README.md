# AI Animation Studio — MVP (Fase 1)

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
