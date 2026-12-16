// Smoke test of a preview environment, as a browser without JavaScript would use it: log
// in through the real form with the seeded owner (ADR-065) and see the example project.
// The poller runs it before announcing an environment; it also backs the C5 check.

function decodeHtml(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** Logs in and returns null if the portal works, or what went wrong. */
export async function smokeTest(baseUrl: string, email: string, password: string): Promise<string | null> {
  const loginPage = await fetch(`${baseUrl}/login`);
  if (loginPage.status !== 200) return `/login respondió ${loginPage.status}`;
  const html = await loginPage.text();
  const form = /<form[^>]*>([\s\S]*?)<\/form>/.exec(html)?.[1] ?? "";
  const data = new FormData();
  for (const [, name, value] of form.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?\/>/g)) {
    data.append(name, decodeHtml(value ?? ""));
  }
  data.append("email", email);
  data.append("password", password);
  const login = await fetch(`${baseUrl}/login`, {
    method: "POST",
    body: data,
    redirect: "manual",
    headers: { origin: baseUrl },
  });
  const cookie = login.headers
    .getSetCookie()
    .find((value) => value.startsWith("portal_session="))
    ?.split(";")[0];
  if (login.status !== 303 || !cookie) return `el inicio de sesión respondió ${login.status} sin cookie de sesión`;
  const home = await fetch(`${baseUrl}/`, { headers: { cookie }, redirect: "manual" });
  if (home.status !== 200) return `la portada con sesión respondió ${home.status}`;
  if (!(await home.text()).includes("Proyecto de ejemplo")) return "la portada no muestra el proyecto de ejemplo";
  return null;
}
