import { openHabitatDatabase, removeLegacyStateFile } from "./db";
import type { LocalModule } from "./state";

export async function loadModules(databasePath: string): Promise<LocalModule[]> {
  const database = openHabitatDatabase(databasePath);

  try {
    const rows = database
      .query(
        `select id, blueprint_id, source_id, display_name, connected_to_json, runtime_attributes_json, capabilities_json, source, created_at, updated_at
         from modules
         order by rowid`,
      )
      .all() as Array<{
      id: string;
      blueprint_id: string | null;
      source_id: string | null;
      display_name: string;
      connected_to_json: string;
      runtime_attributes_json: string;
      capabilities_json: string;
      source: LocalModule["source"];
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      blueprintId: row.blueprint_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      displayName: row.display_name,
      connectedTo: JSON.parse(row.connected_to_json) as string[],
      runtimeAttributes: JSON.parse(row.runtime_attributes_json) as Record<string, unknown>,
      capabilities: JSON.parse(row.capabilities_json) as string[],
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } finally {
    database.close();
  }
}

export async function saveModules(databasePath: string, modules: LocalModule[]): Promise<void> {
  const database = openHabitatDatabase(databasePath);

  try {
    const insert = database.query(
      `insert into modules (
        id,
        blueprint_id,
        source_id,
        display_name,
        connected_to_json,
        runtime_attributes_json,
        capabilities_json,
        source,
        created_at,
        updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    database.transaction(() => {
      database.run("delete from modules");

      for (const module of modules) {
        insert.run(
          module.id,
          module.blueprintId ?? null,
          module.sourceId ?? null,
          module.displayName,
          JSON.stringify(module.connectedTo),
          JSON.stringify(module.runtimeAttributes),
          JSON.stringify(module.capabilities),
          module.source,
          module.createdAt,
          module.updatedAt,
        );
      }
    })();
  } finally {
    database.close();
  }

  await removeLegacyStateFile(databasePath, "modules.json");
}
