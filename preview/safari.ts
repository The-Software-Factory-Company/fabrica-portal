// Login test in the real Safari through safaridriver (WebDriver), with no dependencies
// (ADR-076). It answers whether Safari keeps the Secure session cookie on
// http://localhost when the portal runs with NODE_ENV=production (N-031).
// It needs, once: `safaridriver --enable` and Safari's "Allow Remote Automation".
import { execFile, spawn } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// W3C WebDriver web element identifier.
const ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf";
const SESSION_COOKIE = "portal_session";

export interface SafariResult {
  passed: boolean;
  lines: string[];
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class WebDriver {
  private readonly base: string;
  private session = "";

  constructor(port: number) {
    this.base = `http://127.0.0.1:${port}`;
  }

  async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json()) as { value: unknown };
    if (!response.ok) {
      const error = json.value as { error?: string; message?: string };
      throw new Error(`WebDriver ${method} ${path}: ${error.error ?? response.status} ${error.message ?? ""}`.trim());
    }
    return json.value;
  }

  async waitReady(timeoutMs: number): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        const status = (await this.call("GET", "/status")) as { ready?: boolean };
        if (status.ready !== false) return;
      } catch {
        // Not listening yet.
      }
      await sleep(200);
    }
    throw new Error("safaridriver no respondió");
  }

  async start(): Promise<void> {
    const value = (await this.call("POST", "/session", {
      capabilities: { alwaysMatch: { browserName: "safari" } },
    })) as { sessionId: string };
    this.session = value.sessionId;
  }

  private s(path: string): string {
    return `/session/${this.session}${path}`;
  }

  async go(url: string): Promise<void> {
    await this.call("POST", this.s("/url"), { url });
  }

  async url(): Promise<string> {
    return (await this.call("GET", this.s("/url"))) as string;
  }

  async source(): Promise<string> {
    return (await this.call("GET", this.s("/source"))) as string;
  }

  async find(selector: string): Promise<string> {
    const value = (await this.call("POST", this.s("/element"), { using: "css selector", value: selector })) as Record<
      string,
      string
    >;
    return value[ELEMENT_KEY];
  }

  async type(selector: string, text: string): Promise<void> {
    await this.call("POST", this.s(`/element/${await this.find(selector)}/value`), { text });
  }

  async click(selector: string): Promise<void> {
    await this.call("POST", this.s(`/element/${await this.find(selector)}/click`), {});
  }

  async cookies(): Promise<Array<{ name: string; secure?: boolean; httpOnly?: boolean }>> {
    return (await this.call("GET", this.s("/cookie"))) as Array<{ name: string; secure?: boolean; httpOnly?: boolean }>;
  }

  async stop(): Promise<void> {
    if (this.session) await this.call("DELETE", this.s("")).catch(() => {});
  }
}

/** Logs in as the owner in Safari and checks the home page and the session cookie. */
export async function safariLogin(baseUrl: string, email: string, password: string): Promise<SafariResult> {
  const lines: string[] = [];
  const ok = (text: string) => lines.push(`  OK         ${text}`);
  const fail = (text: string) => lines.push(`  FALLO      ${text}`);
  const port = await freePort();
  const driver = spawn("safaridriver", ["-p", String(port)], { stdio: "ignore" });
  const webdriver = new WebDriver(port);
  try {
    await webdriver.waitReady(10_000);
    await webdriver.start();
    const { stdout: version } = await execFileAsync("defaults", [
      "read",
      "/Applications/Safari.app/Contents/Info.plist",
      "CFBundleShortVersionString",
    ]);
    ok(`sesión de Safari ${version.trim()} abierta con safaridriver`);

    await webdriver.go(`${baseUrl}/login`);
    if (!(await webdriver.source()).includes('name="password"')) {
      fail(`${baseUrl}/login no muestra el formulario de entrada`);
      return { passed: false, lines };
    }
    ok(`${baseUrl}/login muestra el formulario`);

    await webdriver.type('input[name="email"]', email);
    await webdriver.type('input[name="password"]', password);
    await webdriver.click('button[type="submit"]');
    let path = "";
    for (let i = 0; i < 75 && path !== "/"; i++) {
      await sleep(200);
      path = new URL(await webdriver.url()).pathname;
    }
    const cookie = (await webdriver.cookies()).find((item) => item.name === SESSION_COOKIE);
    if (path !== "/") {
      fail(`tras entrar, Safari sigue en ${path}${cookie ? "" : ": no guardó la cookie de sesión"}`);
      return { passed: false, lines };
    }
    if (!(await webdriver.source()).includes("Proyecto de ejemplo")) {
      fail("tras entrar, la página de proyectos no muestra el proyecto de ejemplo");
      return { passed: false, lines };
    }
    ok("tras entrar, Safari muestra la página de proyectos con el proyecto de ejemplo");
    if (cookie?.secure && cookie.httpOnly) ok(`Safari guardó la cookie ${SESSION_COOKIE} con Secure y HttpOnly`);
    else {
      fail(`la cookie ${SESSION_COOKIE} no tiene Secure y HttpOnly: ${JSON.stringify(cookie ?? null)}`);
      return { passed: false, lines };
    }
    return { passed: true, lines };
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return { passed: false, lines };
  } finally {
    await webdriver.stop();
    driver.kill();
  }
}
