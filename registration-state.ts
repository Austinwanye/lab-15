import { openHabitatDatabase, removeLegacyStateFile } from "./db";
import type { LocalRegistration } from "./state";

export async function loadRegistration(databasePath: string): Promise<LocalRegistration | null> {
  const database = openHabitatDatabase(databasePath);

  try {
    const row = database
      .query(
        `select habitat_id, display_name, habitat_uuid, registered_at, base_url, starter_modules_json, blueprints_json
         from registrations
         limit 1`,
      )
      .get() as
      | {
          habitat_id: string;
          display_name: string;
          habitat_uuid: string;
          registered_at: string;
          base_url: string;
          starter_modules_json: string;
          blueprints_json: string;
        }
      | null;

    if (!row) {
      return null;
    }

    return {
      habitatId: row.habitat_id,
      displayName: row.display_name,
      habitatUuid: row.habitat_uuid,
      registeredAt: row.registered_at,
      baseUrl: row.base_url,
      starterModules: JSON.parse(row.starter_modules_json) as LocalRegistration["starterModules"],
      blueprints: JSON.parse(row.blueprints_json) as LocalRegistration["blueprints"],
    };
  } finally {
    database.close();
  }
}

export async function saveRegistration(databasePath: string, registration: LocalRegistration): Promise<void> {
  const database = openHabitatDatabase(databasePath);

  try {
    database.run("delete from registrations");
    database
      .query(
        `insert into registrations (
          habitat_id,
          display_name,
          habitat_uuid,
          registered_at,
          base_url,
          starter_modules_json,
          blueprints_json
        ) values (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        registration.habitatId,
        registration.displayName,
        registration.habitatUuid,
        registration.registeredAt,
        registration.baseUrl,
        JSON.stringify(registration.starterModules),
        JSON.stringify(registration.blueprints),
      );
  } finally {
    database.close();
  }

  await removeLegacyStateFile(databasePath, "registration.json");
}
