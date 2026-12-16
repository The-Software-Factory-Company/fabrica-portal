// Reads keys from the macOS Keychain (ADR-041). Values are returned to the caller only:
// never printed, logged, written to files or passed to a container.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function keychainGet(account: string, service: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("security", ["find-generic-password", "-a", account, "-s", service, "-w"]);
    const value = stdout.replace(/\n$/, "");
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
