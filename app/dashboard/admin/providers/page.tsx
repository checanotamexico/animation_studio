import { redirect } from "next/navigation";
import { CheckCircle2, CircleDashed, Cpu, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  canManageMembers,
  getActiveWorkspaceContext,
} from "@/lib/auth/permissions";
import { getServerProviderAvailability } from "@/lib/ai/registry";

export const dynamic = "force-dynamic";

/**
 * Estado de los adaptadores de IA (WP-2.1). Solo lectura: las claves viven en
 * las variables de entorno del servidor y nunca se muestran.
 */
export default async function ProvidersAdminPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");

  if (!canManageMembers(context.role)) {
    return (
      <Card>
        <CardContent className="flex items-start gap-3 p-6 text-sm text-amber-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          Solo un <code className="font-mono">PRODUCER_ADMIN</code> puede ver la
          configuración de proveedores.
        </CardContent>
      </Card>
    );
  }

  const providers = getServerProviderAvailability();

  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Cpu className="h-3.5 w-3.5" />
          Administración
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">
          Proveedores de IA
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Estado de configuración de cada adaptador. Las claves se configuran
          como variables de entorno del servidor y nunca se muestran aquí.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {providers.map((provider) => (
          <Card key={provider.provider}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">{provider.label}</CardTitle>
                {provider.configured ? (
                  <Badge variant="success" className="gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    Configurado
                  </Badge>
                ) : (
                  <Badge variant="warning" className="gap-1">
                    <CircleDashed className="h-3 w-3" />
                    Sin configurar
                  </Badge>
                )}
              </div>
              <CardDescription>{provider.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {provider.requiresEnvKey && (
                <p className="text-xs text-muted-foreground">
                  Variable requerida:{" "}
                  <code className="font-mono text-foreground">
                    {provider.requiresEnvKey}
                  </code>
                </p>
              )}
              <ul className="space-y-1.5">
                {provider.models.map((model) => (
                  <li
                    key={model.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                  >
                    <span>{model.label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {model.supportedTaskTypes.join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
