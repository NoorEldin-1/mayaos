import type { Logger } from "@nestjs/common";

/** Background work over many rows: one that fails is written down, and the rest go on. */
export async function eachOf<T>(rows: Iterable<T>, log: Logger, name: (row: T) => string, work: (row: T) => Promise<unknown>): Promise<void> {
  for (const row of rows) {
    try {
      await work(row);
    } catch (e) {
      log.error(`${name(row)}: ${(e as Error).message}`);
    }
  }
}
