// Session handling for Next.js: cookie and Data Access Layer (ADR-052). Every page and
// Server Action that touches data calls verifySession(); the proxy only does an
// optimistic check of the cookie.
import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "../db/client.ts";
import { createSession, deleteExpiredSessions, deleteSession, findSessionUser, type SessionUser } from "./accounts.ts";

export const SESSION_COOKIE = "portal_session";

export async function startSession(userId: string): Promise<void> {
  const db = getDb();
  await deleteExpiredSessions(db);
  const { token, expiresAt } = await createSession(db, userId);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    // Browsers accept Secure cookies on http://localhost; outside it, HTTPS is required.
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(getDb(), token);
  cookieStore.delete(SESSION_COOKIE);
}

// Memoized per request, so several components can call it without extra queries.
export const verifySession = cache(async (): Promise<SessionUser> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = await findSessionUser(getDb(), token);
  if (!user) redirect("/login");
  return user;
});
