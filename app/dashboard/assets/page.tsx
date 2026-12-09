import Link from "next/link";
import { redirect } from "next/navigation";
import { Box, FolderKanban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AssetsRedirectPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const { data: firstProject } = await supabase
    .from("projects")
    .select("id")
    .eq("workspace_id", context.activeWorkspace.id)
    .neq("status", "ARCHIVED")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (firstProject) {
    redirect(`/dashboard/projects/${firstProject.id}/assets`);
  }

  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Box className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold">Crea un proyecto primero</h1>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          La biblioteca de personajes y activos reutilizables se organiza por
          proyecto. Crea un proyecto para subir referencias y aprobar versiones.
        </p>
        <Button asChild className="mt-5">
          <Link href="/dashboard/projects">
            <FolderKanban className="h-4 w-4" />
            Ir a Proyectos
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
