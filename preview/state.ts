// What the poller remembers between cycles, in a JSON file of its data folder (outside
// the repository). Losing it is harmless: environments are rebuilt on the next cycle.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrRecord } from "./policy.ts";

export class StateFile {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<Map<number, PrRecord>> {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8")) as Record<string, PrRecord>;
      return new Map(Object.entries(raw).map(([pr, record]) => [Number(pr), record]));
    } catch {
      return new Map();
    }
  }

  async save(records: ReadonlyMap<number, PrRecord>): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, `${JSON.stringify(Object.fromEntries(records), null, 2)}\n`);
    await rename(temporary, this.file);
  }
}
