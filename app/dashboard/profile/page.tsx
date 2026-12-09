import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/profile/profile-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, email")
    .eq("user_id", context.user.id)
    .maybeSingle();

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Mi perfil</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{profile?.email ?? context.user.email}</CardTitle>
          <CardDescription>
            Rol en {context.activeWorkspace.name}: {ROLE_LABELS[context.role]}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm displayName={profile?.display_name ?? ""} />
        </CardContent>
      </Card>
    </div>
  );
}
