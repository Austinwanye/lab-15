import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import path from "node:path";

const schema = `
  create table if not exists registrations (
    habitat_id text primary key,
    display_name text not null,
    habitat_uuid text not null,
    registered_at text not null,
    base_url text not null,
    starter_modules_json text not null,
    blueprints_json text not null
  );

  create table if not exists modules (
    id text primary key,
    blueprint_id text,
    source_id text,
    display_name text not null,
    connected_to_json text not null,
    runtime_attributes_json text not null,
    capabilities_json text not null,
    source text not null,
    created_at text not null,
    updated_at text not null
  );

  create table if not exists inventory_items (
    resource_type text primary key,
    display_name text not null,
    unit text not null,
    quantity real not null,
    catalog_resource_id text,
    kind text,
    rarity text,
    source text,
    created_at text not null,
    updated_at text not null
  );

  create table if not exists constructions (
    id text primary key,
    facility_module_id text not null,
    blueprint_id text not null,
    display_name text not null,
    status text not null,
    build_ticks_total integer not null,
    build_ticks_remaining integer not null,
    output_json text not null,
    spent_resources_json text not null,
    started_at text not null,
    updated_at text not null
  );
`;

export function openHabitatDatabase(databasePath: string): Database {
  const database = new Database(databasePath, { create: true });
  database.exec(schema);
  return database;
}

export function getLegacyStateFile(databasePath: string, filename: string): string {
  return path.join(path.dirname(databasePath), ".habitat", filename);
}

export async function removeLegacyStateFile(databasePath: string, filename: string): Promise<void> {
  await rm(getLegacyStateFile(databasePath, filename), { force: true });
}
