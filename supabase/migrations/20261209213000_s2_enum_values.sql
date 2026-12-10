-- =============================================================================
-- AI Animation Studio — S2 · Valores nuevos de enums
-- Archivo: supabase/migrations/20261209000000_s2_enum_values.sql
--
-- Va en su propia migración: Postgres no permite usar un valor de enum en la
-- misma transacción en la que se agrega.
-- =============================================================================

-- WP-2.3 (FR-003): ciclo de vida DRAFT → ACTIVE → PAUSED ↔ ACTIVE → CLOSED → ARCHIVED
ALTER TYPE public.project_status ADD VALUE IF NOT EXISTS 'CLOSED' AFTER 'PAUSED';
