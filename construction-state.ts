import { openHabitatDatabase, removeLegacyStateFile } from "./db";

export type LocalConstruction = {
  id: string;
  facilityModuleId: string;
  blueprintId: string;
  displayName: string;
  status: "in-progress";
  buildTicksTotal: number;
  buildTicksRemaining: number;
  output: {
    itemType: string;
    moduleType: string;
    quantity: number;
  };
  spentResources: Array<{
    resourceType: string;
    quantity: number;
  }>;
  startedAt: string;
  updatedAt: string;
};

export async function loadConstructions(databasePath: string): Promise<LocalConstruction[]> {
  const database = openHabitatDatabase(databasePath);

  try {
    const rows = database
      .query(
        `select id, facility_module_id, blueprint_id, display_name, status, build_ticks_total, build_ticks_remaining, output_json, spent_resources_json, started_at, updated_at
         from constructions
         order by rowid`,
      )
      .all() as Array<{
      id: string;
      facility_module_id: string;
      blueprint_id: string;
      display_name: string;
      status: "in-progress";
      build_ticks_total: number;
      build_ticks_remaining: number;
      output_json: string;
      spent_resources_json: string;
      started_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      facilityModuleId: row.facility_module_id,
      blueprintId: row.blueprint_id,
      displayName: row.display_name,
      status: row.status,
      buildTicksTotal: row.build_ticks_total,
      buildTicksRemaining: row.build_ticks_remaining,
      output: JSON.parse(row.output_json) as LocalConstruction["output"],
      spentResources: JSON.parse(row.spent_resources_json) as LocalConstruction["spentResources"],
      startedAt: row.started_at,
      updatedAt: row.updated_at,
    }));
  } finally {
    database.close();
  }
}

export async function saveConstructions(
  databasePath: string,
  constructions: LocalConstruction[],
): Promise<void> {
  const database = openHabitatDatabase(databasePath);

  try {
    const insert = database.query(
      `insert into constructions (
        id,
        facility_module_id,
        blueprint_id,
        display_name,
        status,
        build_ticks_total,
        build_ticks_remaining,
        output_json,
        spent_resources_json,
        started_at,
        updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    database.transaction(() => {
      database.run("delete from constructions");

      for (const construction of constructions) {
        insert.run(
          construction.id,
          construction.facilityModuleId,
          construction.blueprintId,
          construction.displayName,
          construction.status,
          construction.buildTicksTotal,
          construction.buildTicksRemaining,
          JSON.stringify(construction.output),
          JSON.stringify(construction.spentResources),
          construction.startedAt,
          construction.updatedAt,
        );
      }
    })();
  } finally {
    database.close();
  }

  await removeLegacyStateFile(databasePath, "construction.json");
}
