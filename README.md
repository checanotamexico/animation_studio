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
