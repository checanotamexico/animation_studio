import { describe, expect, it } from "vitest";
import {
  APPROVAL_ROLES,
  canApproveContent,
  canEditScenes,
  canManageExports,
  canManageProjects,
  canMakeReviewDecisions,
  canRunGeneration,
  ROLE_LABELS,
} from "@/lib/auth/roles";
import type { WorkspaceRole } from "@/types/database";

const ALL_ROLES = Object.keys(ROLE_LABELS) as WorkspaceRole[];

describe("matriz de roles (PRD §3)", () => {
  it("define los 7 roles del PRD", () => {
    expect(ALL_ROLES).toHaveLength(7);
  });

  it("solo PRODUCER_ADMIN gestiona proyectos", () => {
    expect(ALL_ROLES.filter(canManageProjects)).toEqual(["PRODUCER_ADMIN"]);
  });

  it("solo productor y director aprueban contenido", () => {
    expect(ALL_ROLES.filter(canApproveContent).sort()).toEqual(
      [...APPROVAL_ROLES].sort(),
    );
    expect(canApproveContent("QA_REVIEWER")).toBe(false);
    expect(canApproveContent("EDITOR")).toBe(false);
  });

  it("QA no lanza generaciones pero sí emite decisiones de revisión", () => {
    expect(canRunGeneration("QA_REVIEWER")).toBe(false);
    expect(canMakeReviewDecisions("QA_REVIEWER")).toBe(true);
  });

  it("el diseñador de personajes no edita escenas", () => {
    expect(canEditScenes("CHARACTER_DESIGNER")).toBe(false);
  });

  it("el editor gestiona exportaciones", () => {
    expect(canManageExports("EDITOR")).toBe(true);
    expect(canManageExports("WRITER")).toBe(false);
  });
});
