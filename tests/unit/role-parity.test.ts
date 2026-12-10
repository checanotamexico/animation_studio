import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  APPROVAL_ROLES,
  ASSET_EDIT_ROLES,
  EPISODE_MANAGEMENT_ROLES,
  GENERATION_ROLES,
  REVIEW_DECISION_ROLES,
  SCENE_EDIT_ROLES,
} from "@/lib/auth/roles";

// Las listas de roles de la base de datos (S1, WP-1.1) son la misma fuente que
// lib/auth/roles.ts: si una cambia sin la otra, la UI y RLS discrepan.
const migrationsDir = path.join(process.cwd(), "supabase/migrations");
const migration = readdirSync(migrationsDir).find((name) => name.endsWith("_rls_least_privilege.sql"));
const sql = migration ? readFileSync(path.join(migrationsDir, migration), "utf8") : "";

const roleGroups = {
  approval: APPROVAL_ROLES,
  asset_edit: ASSET_EDIT_ROLES,
  episode_management: EPISODE_MANAGEMENT_ROLES,
  generation: GENERATION_ROLES,
  review_decision: REVIEW_DECISION_ROLES,
  scene_edit: SCENE_EDIT_ROLES,
};

describe("paridad de roles entre SQL y roles.ts", () => {
  it("encuentra la migración de privilegio mínimo", () => {
    expect(migration).toBeDefined();
  });

  for (const [group, roles] of Object.entries(roleGroups)) {
    it(`roles_${group} coincide con roles.ts`, () => {
      const declaration = sql.match(
        new RegExp(`create function public\\.roles_${group}\\(\\)[\\s\\S]*?select array\\[([^\\]]*)\\]`, "i"),
      );
      expect(declaration, `Función SQL ausente para ${group}`).toBeTruthy();
      const databaseRoles = [...(declaration?.[1] ?? "").matchAll(/'([A-Z_0-9]+)'/g)].map((m) => m[1]);
      expect(databaseRoles.sort()).toEqual([...roles].sort());
    });
  }
});
