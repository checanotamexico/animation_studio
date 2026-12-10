-- =============================================================================
-- AI Animation Studio — S4 · Valores nuevos de enums
-- Archivo: supabase/migrations/20261210000000_s4_enum_values.sql
--
-- Va en su propia migración: Postgres no permite usar un valor de enum en la
-- misma transacción en la que se agrega.
-- =============================================================================

-- WP-4.2 (FR-009): tipos de activo de producción adicionales
ALTER TYPE public.asset_type ADD VALUE IF NOT EXISTS 'VIDEO';
ALTER TYPE public.asset_type ADD VALUE IF NOT EXISTS 'MODEL_3D';
ALTER TYPE public.asset_type ADD VALUE IF NOT EXISTS 'RIG';
ALTER TYPE public.asset_type ADD VALUE IF NOT EXISTS 'SUBTITLE';
ALTER TYPE public.asset_type ADD VALUE IF NOT EXISTS 'OTHER';
