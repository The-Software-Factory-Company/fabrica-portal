"use server";

import { redirect } from "next/navigation";
import { authenticate } from "@/lib/auth/accounts.ts";
import { MAX_PASSWORD_LENGTH } from "@/lib/auth/password.ts";
import { startSession } from "@/lib/auth/session.ts";
import { getDb } from "@/lib/db/client.ts";

export type LoginState = { error?: string } | undefined;

// The same message for an unknown email and a wrong password (ADR-052).
const INVALID_CREDENTIALS = "Correo o contraseña incorrectos.";

export async function login(_state: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Escribe el correo y la contraseña." };
  if (email.length > 320 || password.length > MAX_PASSWORD_LENGTH) return { error: INVALID_CREDENTIALS };

  const user = await authenticate(getDb(), email, password);
  if (!user) return { error: INVALID_CREDENTIALS };

  await startSession(user.id);
  redirect("/");
}
