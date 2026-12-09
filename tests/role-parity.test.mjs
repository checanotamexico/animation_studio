import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  APPROVAL_ROLES,
  ASSET_EDIT_ROLES,
  EPISODE_MANAGEMENT_ROLES,
  GENERATION_ROLES,
  REVIEW_DECISION_ROLES,
  SCENE_EDIT_ROLES,
} from "../lib/auth/roles.ts";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const migration = readdirSync(migrations).find((name) => name.endsWith("_rls_least_privilege.sql"));
assert.ok(migration);
const sql = readFileSync(new URL(migration, migrations), "utf8");
const roleGroups = {
  approval: APPROVAL_ROLES,
  asset_edit: ASSET_EDIT_ROLES,
  episode_management: EPISODE_MANAGEMENT_ROLES,
  generation: GENERATION_ROLES,
  review_decision: REVIEW_DECISION_ROLES,
  scene_edit: SCENE_EDIT_ROLES,
};

for (const [group, roles] of Object.entries(roleGroups)) {
  test(`roles_${group} coincide con roles.ts`, () => {
    const declaration = sql.match(
      new RegExp(`create function public\\.roles_${group}\\(\\)[\\s\\S]*?select array\\[([^\\]]*)\\]`, "i"),
    );
    assert.ok(declaration, `Función SQL ausente para ${group}`);
    const databaseRoles = [...declaration[1].matchAll(/'([A-Z_0-9]+)'/g)].map((entry) => entry[1]);
    assert.deepEqual(databaseRoles.sort(), [...roles].sort());
  });
}
