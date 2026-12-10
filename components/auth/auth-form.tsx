"use client";

import { useActionState, useState } from "react";
import { Loader2, LogIn, ShieldCheck, UserPlus } from "lucide-react";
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
    <Card className="w-full max-w-md border-[#DDD7C9] bg-white shadow-[0_14px_40px_rgba(19,34,56,0.14)]">
      <CardHeader className="space-y-3 pb-4">
        <div className="border-l-4 border-[#FF6B2B] pl-3">
          <CardTitle className="text-xl text-[#132238]">
            Michiestudio IA Animacion
          </CardTitle>
          <CardDescription className="text-xs text-[#2D3748]">
            Periodismo serio, personalidad felina · Acceso al estudio
          </CardDescription>
        </div>

        <div className="grid grid-cols-2 rounded-lg bg-[#EFECE4] p-1">
          <button
            type="button"
            onClick={() => setMode("signin")}
            className={`rounded-md py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
              isSignIn
                ? "bg-[#132238] text-white shadow-xs"
                : "text-[#2D3748] hover:text-[#132238]"
            }`}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`rounded-md py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
              !isSignIn
                ? "bg-[#132238] text-white shadow-xs"
                : "text-[#2D3748] hover:text-[#132238]"
            }`}
          >
            Crear cuenta
          </button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!envConfigured && (
          <div className="rounded-lg border border-[#FF6B2B]/40 bg-[#FF6B2B]/10 p-3 text-xs text-[#9A3412]">
            Faltan variables de entorno de Supabase. Copia{" "}
            <code className="font-mono font-semibold">.env.example</code> a{" "}
            <code className="font-mono font-semibold">.env.local</code> y agrega{" "}
            <code className="font-mono font-semibold">NEXT_PUBLIC_SUPABASE_URL</code> y{" "}
            <code className="font-mono font-semibold">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>.
          </div>
        )}

        {(activeState.error || initialError) && (
          <div
            role="alert"
            className="rounded-lg border border-red-600/35 bg-red-50 p-3 text-sm text-red-800"
          >
            {activeState.error ?? initialError}
          </div>
        )}

        {activeState.success && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-[#1E9E6A]/40 bg-[#1E9E6A]/10 p-3 text-sm text-[#126B47]"
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#126B47]" />
            <span>{activeState.success}</span>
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
              placeholder="producer@checanota.mx"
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
                Entrar a Michiestudio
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
