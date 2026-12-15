import Link from "next/link";
import { verifySession } from "@/lib/auth/session.ts";
import { logout } from "./actions.ts";

// The layout checks the session to show the account, but it is not the protection:
// each page reads its data through lib/data/portal.ts, which checks the session again.
export default async function PortalLayout({ children }: LayoutProps<"/">) {
  const user = await verifySession();
  return (
    <>
      <header className="site-header">
        <Link href="/">Portal de proyectos</Link>
        <form action={logout}>
          <span className="muted">{user.email} · </span>
          <button type="submit" className="link">
            Salir
          </button>
        </form>
      </header>
      {children}
    </>
  );
}
