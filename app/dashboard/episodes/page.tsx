import Link from "next/link";
import { redirect } from "next/navigation";
import { Film, FolderKanban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function EpisodesRedirectPage() {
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
    redirect(`/dashboard/projects/${firstProject.id}/episodes`);
  }

  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Film className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold">Crea un proyecto primero</h1>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          Los episodios pertenecen a un proyecto audiovisual. Crea tu primer
          proyecto para comenzar a gestionar briefs, guiones y escenas.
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
