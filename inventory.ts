import { openHabitatDatabase, removeLegacyStateFile } from "./db";

export type LocalInventoryItem = {
  resourceType: string;
  displayName: string;
  unit: string;
  quantity: number;
  catalogResourceId?: string;
  kind?: string;
  rarity?: string;
  source?: string;
  createdAt: string;
  updatedAt: string;
};

export type CreateInventoryItemInput = {
  resourceType: string;
  displayName: string;
  unit: string;
  quantity: number;
  catalogResourceId?: string;
  kind?: string;
  rarity?: string;
  source?: string;
};

export type UpdateInventoryItemInput = {
  displayName?: string;
  unit?: string;
  quantity?: number;
  catalogResourceId?: string;
  kind?: string;
  rarity?: string;
  source?: string;
};

export async function loadInventory(databasePath: string): Promise<LocalInventoryItem[]> {
  const database = openHabitatDatabase(databasePath);

  try {
    const rows = database
      .query(
        `select resource_type, display_name, unit, quantity, catalog_resource_id, kind, rarity, source, created_at, updated_at
         from inventory_items
         order by rowid`,
      )
      .all() as Array<{
      resource_type: string;
      display_name: string;
      unit: string;
      quantity: number;
      catalog_resource_id: string | null;
      kind: string | null;
      rarity: string | null;
      source: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      resourceType: row.resource_type,
      displayName: row.display_name,
      unit: row.unit,
      quantity: row.quantity,
      catalogResourceId: row.catalog_resource_id ?? undefined,
      kind: row.kind ?? undefined,
      rarity: row.rarity ?? undefined,
      source: row.source ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } finally {
    database.close();
  }
}

export async function saveInventory(databasePath: string, items: LocalInventoryItem[]): Promise<void> {
  const database = openHabitatDatabase(databasePath);

  try {
    const insert = database.query(
      `insert into inventory_items (
        resource_type,
        display_name,
        unit,
        quantity,
        catalog_resource_id,
        kind,
        rarity,
        source,
        created_at,
        updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    database.transaction(() => {
      database.run("delete from inventory_items");

      for (const item of items) {
        insert.run(
          item.resourceType,
          item.displayName,
          item.unit,
          item.quantity,
          item.catalogResourceId ?? null,
          item.kind ?? null,
          item.rarity ?? null,
          item.source ?? null,
          item.createdAt,
          item.updatedAt,
        );
      }
    })();
  } finally {
    database.close();
  }

  await removeLegacyStateFile(databasePath, "inventory.json");
}

export function findInventoryItem(
  items: LocalInventoryItem[],
  resourceType: string,
): LocalInventoryItem | undefined {
  return items.find((item) => item.resourceType === resourceType);
}

export function createInventoryItem(input: CreateInventoryItemInput): LocalInventoryItem {
  const now = new Date().toISOString();

  return {
    ...input,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateInventoryItem(
  item: LocalInventoryItem,
  updates: UpdateInventoryItemInput,
): LocalInventoryItem {
  return {
    ...item,
    ...Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined)),
    updatedAt: new Date().toISOString(),
  };
}

export function parseQuantity(value: string): number {
  const quantity = Number(value);

  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error(`Invalid quantity value: "${value}".`);
  }

  return quantity;
}
