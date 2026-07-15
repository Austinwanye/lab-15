import { rm } from "node:fs/promises";
import path from "node:path";

export async function clearHabitatState(databasePath: string): Promise<void> {
  await rm(databasePath, { force: true });
  await rm(path.join(path.dirname(databasePath), ".habitat", "registration.json"), { force: true });
  await rm(path.join(path.dirname(databasePath), ".habitat", "modules.json"), { force: true });
  await rm(path.join(path.dirname(databasePath), ".habitat", "inventory.json"), { force: true });
  await rm(path.join(path.dirname(databasePath), ".habitat", "construction.json"), { force: true });
}
