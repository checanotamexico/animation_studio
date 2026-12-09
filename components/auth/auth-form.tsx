"use client";

import { useActionState, useState } from "react";
import { Clapperboard, Loader2, LogIn, UserPlus } from "lucide-react";
import {
  signInAction,
  signUpAction,
  type AuthActionState,
} from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const INITIAL_STATE: AuthActionState = {};

export function AuthForm({
  envConfigured,
  initialError,
  next,
  initialMode = "signin",
}: {
  envConfigured: boolean;
  initialError?: string;
  next?: string;
  initialMode?: "signin" | "signup";
}) {
  const [mode, setMode] = useState<"signin" | "signup">(initialMode);
  const [signInState, signInFormAction, signInPending] = useActionState(
    signInAction,
    INITIAL_STATE,
  );
  const [signUpState, signUpFormAction, signUpPending] = useActionState(
    signUpAction,
    INITIAL_STATE,
  );

  const isSignIn = mode === "signin";
  const activeState = isSignIn ? signInState : signUpState;
  const isPending = isSignIn ? signInPending : signUpPending;

  return (
    <Card className="w-full max-w-md border-border/80 bg-card/95 shadow-2xl">
      <CardHeader className="space-y-3 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
            <Clapperboard className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-xl">AI Animation Studio</CardTitle>
            <CardDescription className="text-xs">
              Producción audiovisual asistida por IA · Fase 1
            </CardDescription>
          </div>
        </div>

        <div className="grid grid-cols-2 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => setMode("signin")}
            className={`rounded-md py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              isSignIn
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`rounded-md py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              !isSignIn
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Crear cuenta
          </button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!envConfigured && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            Faltan variables de entorno de Supabase. Copia{" "}
            <code className="font-mono">.env.example</code> a{" "}
            <code className="font-mono">.env.local</code> y agrega{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> y{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>.
          </div>
        )}

        {(activeState.error || initialError) && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
          >
            {activeState.error ?? initialError}
          </div>
        )}

        {activeState.success && (
          <div
            role="status"
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200"
          >
            {activeState.success}
          </div>
        )}

        <form
          action={isSignIn ? signInFormAction : signUpFormAction}
          className="space-y-4"
        >
          {next && <input type="hidden" name="next" value={next} />}
          <div className="space-y-2">
            <Label htmlFor="email">Correo electrónico</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="producer@estudio.com"
              required
              disabled={!envConfigured || isPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Contraseña</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={isSignIn ? "current-password" : "new-password"}
              placeholder="Mínimo 6 caracteres"
              minLength={6}
              required
              disabled={!envConfigured || isPending}
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={!envConfigured || isPending}
          >
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {isSignIn ? "Verificando..." : "Creando cuenta..."}
              </>
            ) : isSignIn ? (
              <>
                <LogIn className="h-4 w-4" />
                Entrar al estudio
              </>
            ) : (
              <>
                <UserPlus className="h-4 w-4" />
                Registrarme
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
