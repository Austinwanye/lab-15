import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import {
  applyConstructionSpend,
  buildConstructionDryRunReport,
  createConstructionRecord,
  formatConstructionDryRunReport,
} from "./construct";
import { loadConstructions, saveConstructions, type LocalConstruction } from "./construction-state";
import {
  createInventoryItem,
  findInventoryItem,
  loadInventory,
  saveInventory,
  updateInventoryItem,
} from "./inventory";
import { clearHabitatState } from "./local-state";
import { loadModules, saveModules } from "./modules-state";
import {
  type CreateConstructionRequest,
  type CreateInventoryItemRequest,
  type CreateModuleRequest,
  type CreateRegistrationRequest,
  type RegistrationSummary,
  type ScanRequest,
  type UpdateInventoryItemRequest,
  type UpdateModuleRequest,
} from "./habitat-api";
import {
  type BlueprintCatalogResponse,
  type BlueprintResponse,
  type HabitatResponse,
  type HabitatRegistrationResponse,
  type ResourceCatalogResponse,
  type SolarIrradianceResponse,
  type WorldScanResponse,
  loadKeplerConfig,
  requestKepler,
} from "./kepler-client";
import { loadRegistration } from "./registration-state";
import { saveRegistration } from "./registration-state";
import { logHabitatApi } from "./server-logging";
import { hydrateStarterModules } from "./starter-modules";
import type { LocalModule } from "./state";

type HabitatApiOptions = {
  databasePath: string;
  projectRoot?: string;
};

class ApiRouteError extends Error {
  status: number;
  hint?: string;

  constructor(status: number, message: string, hint?: string) {
    super(message);
    this.status = status;
    this.hint = hint;
  }
}

type StatusServerPayload =
  | {
      available: true;
      habitat: {
        habitatSlug: string;
        catalogVersion: string;
        status: string;
        lastSeenAt?: string | null;
      };
    }
  | {
      available: false;
      message: string;
    };

function createErrorResponse(status: number, message: string, hint?: string): Response {
  return Response.json(
    {
      error: {
        message,
        ...(hint ? { hint } : {}),
      },
    },
    { status },
  );
}

function toStatusServerPayload(response: HabitatResponse): StatusServerPayload {
  return {
    available: true,
    habitat: {
      habitatSlug: response.habitat.habitatSlug,
      catalogVersion: response.habitat.catalogVersion,
      status: response.habitat.status,
      lastSeenAt: response.habitat.lastSeenAt ?? null,
    },
  };
}

function toSummaryOrThrow(registration: Awaited<ReturnType<typeof loadRegistration>>): RegistrationSummary {
  if (!registration) {
    throw new ApiRouteError(
      404,
      "No habitat registration found.",
      "Run 'habitat register --name \"<habitat name>\"' first.",
    );
  }

  return {
    habitatUuid: registration.habitatUuid,
    habitatId: registration.habitatId,
    displayName: registration.displayName,
  };
}

function toRegistrationSummary(registration: Awaited<ReturnType<typeof loadRegistration>>): RegistrationSummary | null {
  if (!registration) {
    return null;
  }

  return {
    habitatUuid: registration.habitatUuid,
    habitatId: registration.habitatId,
    displayName: registration.displayName,
  };
}

function requireRegistered(registration: Awaited<ReturnType<typeof loadRegistration>>): void {
  if (!registration) {
    throw new ApiRouteError(
      404,
      "No habitat registration found.",
      "Run 'habitat register --name \"<habitat name>\"' first.",
    );
  }
}

function findModuleById(modules: LocalModule[], identifier: string): LocalModule | undefined {
  return modules.find((module) => module.id === identifier || module.sourceId === identifier);
}

function updateModuleFields(
  module: LocalModule,
  updates: { displayName?: string; status?: string; condition?: number },
): LocalModule {
  const nextModule: LocalModule = {
    ...module,
    runtimeAttributes: { ...module.runtimeAttributes },
    updatedAt: new Date().toISOString(),
  };

  if (updates.displayName !== undefined) {
    nextModule.displayName = updates.displayName;
  }

  if (updates.status !== undefined) {
    nextModule.runtimeAttributes.status = updates.status;
  }

  if (updates.condition !== undefined) {
    nextModule.runtimeAttributes.condition = updates.condition;
  }

  return nextModule;
}

function findConstructionForFacility(
  constructions: LocalConstruction[],
  facilityModuleId: string,
): LocalConstruction | undefined {
  const directMatch = constructions.find((construction) => construction.facilityModuleId === facilityModuleId);
  if (directMatch) {
    return directMatch;
  }

  if (constructions.length === 1) {
    return constructions[0];
  }

  return undefined;
}

function readIntegerQuery(value: string | undefined, label: string): number {
  const parsed = Number(value);

  if (!Number.isInteger(parsed)) {
    throw new ApiRouteError(400, `Invalid ${label}. Expected an integer.`);
  }

  return parsed;
}

function readScanRequest(searchParams: URLSearchParams): ScanRequest {
  const x = readIntegerQuery(searchParams.get("x") ?? undefined, "x coordinate");
  const y = readIntegerQuery(searchParams.get("y") ?? undefined, "y coordinate");
  const sensorStrength = readIntegerQuery(searchParams.get("sensorStrength") ?? undefined, "sensor strength");
  const radiusTiles = readIntegerQuery(searchParams.get("radiusTiles") ?? undefined, "radius");

  if (sensorStrength < 0 || sensorStrength > 100) {
    throw new ApiRouteError(400, `Invalid sensor strength: ${sensorStrength}. Expected an integer from 0 through 100.`);
  }

  if (radiusTiles < 0 || radiusTiles > 5) {
    throw new ApiRouteError(400, `Invalid radius: ${radiusTiles}. Expected an integer from 0 through 5.`);
  }

  return {
    x,
    y,
    sensorStrength,
    radiusTiles,
  };
}

export function createHabitatApi({ databasePath, projectRoot = process.cwd() }: HabitatApiOptions): Hono {
  const app = new Hono();

  app.onError((error, context) => {
    logHabitatApi(context.req.method, context.req.path, error instanceof Error ? error.message : "error");

    if (error instanceof ApiRouteError) {
      return createErrorResponse(error.status, error.message, error.hint);
    }

    const message = error instanceof Error ? error.message : "Unknown error.";
    return createErrorResponse(500, message);
  });

  app.get("/registration", async (context) => {
    const registration = await loadRegistration(databasePath);
    logHabitatApi(context.req.method, context.req.path, registration ? "registered" : "not registered");

    return context.json({
      registration: toRegistrationSummary(registration),
    });
  });

  app.post("/registration", async (context) => {
    const existingRegistration = await loadRegistration(databasePath);

    if (existingRegistration) {
      throw new ApiRouteError(409, `Habitat "${existingRegistration.displayName}" is already registered.`);
    }

    const body = (await context.req.json()) as Partial<CreateRegistrationRequest>;
    const displayName = body.displayName?.trim();

    if (!displayName) {
      throw new ApiRouteError(400, "Registration display name is required.");
    }

    const config = await loadKeplerConfig(projectRoot);
    const habitatUuid = randomUUID();
    const response = await requestKepler<HabitatRegistrationResponse>(
      config,
      "POST",
      "/habitats/register",
      {
        displayName,
        habitatUuid,
      },
    );

    await saveRegistration(databasePath, {
      ...response,
      displayName,
      habitatUuid,
      registeredAt: new Date().toISOString(),
      baseUrl: config.baseUrl,
    });
    await saveModules(databasePath, hydrateStarterModules(response.starterModules));
    logHabitatApi(context.req.method, context.req.path, `registered ${displayName}`);

    return context.json(
      {
        registration: {
          habitatUuid,
          habitatId: response.habitatId,
          displayName,
        },
      },
      201,
    );
  });

  app.get("/status", async (context) => {
    const registration = await loadRegistration(databasePath);
    const summary = toSummaryOrThrow(registration);
    const modules = await loadModules(databasePath);

    let server: StatusServerPayload;

    try {
      const config = await loadKeplerConfig(projectRoot);
      const response = await requestKepler<HabitatResponse>(
        config,
        "GET",
        `/habitats/${encodeURIComponent(summary.habitatId)}/registration`,
      );
      server = toStatusServerPayload(response);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error.";
      server = {
        available: false,
        message,
      };
    }

    logHabitatApi(context.req.method, context.req.path, `registered, ${modules.length} modules`);

    return context.json({
      registration: {
        ...summary,
        registeredAt: registration!.registeredAt,
      },
      moduleCount: modules.length,
      server,
    });
  });

  app.delete("/registration", async (context) => {
    const registration = await loadRegistration(databasePath);
    const summary = toSummaryOrThrow(registration);
    const config = await loadKeplerConfig(projectRoot);

    await requestKepler<void>(
      config,
      "DELETE",
      `/habitats/${encodeURIComponent(summary.habitatId)}`,
    );
    await clearHabitatState(databasePath);
    logHabitatApi(context.req.method, context.req.path, `unregistered ${summary.displayName}`);

    return context.json({
      registration: summary,
    });
  });

  app.get("/modules", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const modules = await loadModules(databasePath);
    logHabitatApi(context.req.method, context.req.path, `${modules.length} modules`);
    return context.json({ modules });
  });

  app.get("/modules/:moduleId", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const modules = await loadModules(databasePath);
    const module = findModuleById(modules, context.req.param("moduleId"));

    if (!module) {
      throw new ApiRouteError(404, `Module "${context.req.param("moduleId")}" not found.`);
    }

    logHabitatApi(context.req.method, context.req.path, `module ${module.id}`);

    return context.json({ module });
  });

  app.post("/modules", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as CreateModuleRequest;
    const modules = await loadModules(databasePath);

    if (findModuleById(modules, body.id)) {
      throw new ApiRouteError(409, `Module "${body.id}" already exists.`);
    }

    const now = new Date().toISOString();
    const module: LocalModule = {
      id: body.id,
      blueprintId: body.blueprintId,
      sourceId: undefined,
      displayName: body.displayName,
      connectedTo: [],
      runtimeAttributes: {
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.condition !== undefined ? { condition: body.condition } : {}),
      },
      capabilities: [],
      source: "manual",
      createdAt: now,
      updatedAt: now,
    };

    modules.push(module);
    await saveModules(databasePath, modules);
    logHabitatApi(context.req.method, context.req.path, `created module ${module.id}`);
    return context.json({ module }, 201);
  });

  app.patch("/modules/:moduleId", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as UpdateModuleRequest;
    const modules = await loadModules(databasePath);
    const index = modules.findIndex(
      (module) => module.id === context.req.param("moduleId") || module.sourceId === context.req.param("moduleId"),
    );

    if (index === -1) {
      throw new ApiRouteError(404, `Module "${context.req.param("moduleId")}" not found.`);
    }

    modules[index] = updateModuleFields(modules[index], body);
    await saveModules(databasePath, modules);
    logHabitatApi(context.req.method, context.req.path, `updated module ${modules[index].id}`);
    return context.json({ module: modules[index] });
  });

  app.delete("/modules/:moduleId", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const modules = await loadModules(databasePath);
    const index = modules.findIndex(
      (module) => module.id === context.req.param("moduleId") || module.sourceId === context.req.param("moduleId"),
    );

    if (index === -1) {
      throw new ApiRouteError(404, `Module "${context.req.param("moduleId")}" not found.`);
    }

    const [module] = modules.splice(index, 1);
    await saveModules(databasePath, modules);
    logHabitatApi(context.req.method, context.req.path, `deleted module ${module.id}`);
    return context.json({ module });
  });

  app.get("/inventory", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const items = await loadInventory(databasePath);
    logHabitatApi(context.req.method, context.req.path, `${items.length} inventory items`);
    return context.json({ items });
  });

  app.get("/inventory/:resourceType", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const items = await loadInventory(databasePath);
    const item = findInventoryItem(items, context.req.param("resourceType"));

    if (!item) {
      throw new ApiRouteError(404, `Inventory resource "${context.req.param("resourceType")}" not found.`);
    }

    logHabitatApi(context.req.method, context.req.path, `inventory ${item.resourceType}`);

    return context.json({ item });
  });

  app.post("/inventory", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as CreateInventoryItemRequest;
    const items = await loadInventory(databasePath);

    if (findInventoryItem(items, body.resourceType)) {
      throw new ApiRouteError(409, `Inventory resource "${body.resourceType}" already exists.`);
    }

    const item = createInventoryItem(body);
    items.push(item);
    await saveInventory(databasePath, items);
    logHabitatApi(context.req.method, context.req.path, `created inventory ${item.resourceType}`);
    return context.json({ item }, 201);
  });

  app.patch("/inventory/:resourceType", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as UpdateInventoryItemRequest;
    const items = await loadInventory(databasePath);
    const index = items.findIndex((item) => item.resourceType === context.req.param("resourceType"));

    if (index === -1) {
      throw new ApiRouteError(404, `Inventory resource "${context.req.param("resourceType")}" not found.`);
    }

    items[index] = updateInventoryItem(items[index], body);
    await saveInventory(databasePath, items);
    logHabitatApi(context.req.method, context.req.path, `updated inventory ${items[index].resourceType}`);
    return context.json({ item: items[index] });
  });

  app.delete("/inventory/:resourceType", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const items = await loadInventory(databasePath);
    const index = items.findIndex((item) => item.resourceType === context.req.param("resourceType"));

    if (index === -1) {
      throw new ApiRouteError(404, `Inventory resource "${context.req.param("resourceType")}" not found.`);
    }

    const [item] = items.splice(index, 1);
    await saveInventory(databasePath, items);
    logHabitatApi(context.req.method, context.req.path, `deleted inventory ${item.resourceType}`);
    return context.json({ item });
  });

  app.post("/construction/dry-run", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as CreateConstructionRequest;
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<BlueprintResponse>(
      config,
      "GET",
      `/catalog/blueprints/${encodeURIComponent(body.blueprintId)}`,
    );
    const modules = await loadModules(databasePath);
    const inventory = await loadInventory(databasePath);
    const report = buildConstructionDryRunReport(response.blueprint, modules, inventory);
    logHabitatApi(context.req.method, context.req.path, `dry run ${body.blueprintId}`);

    return context.json({
      blueprint: response.blueprint,
      report,
    });
  });

  app.post("/construction", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const body = (await context.req.json()) as CreateConstructionRequest;
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<BlueprintResponse>(
      config,
      "GET",
      `/catalog/blueprints/${encodeURIComponent(body.blueprintId)}`,
    );
    const modules = await loadModules(databasePath);
    const inventory = await loadInventory(databasePath);
    const report = buildConstructionDryRunReport(response.blueprint, modules, inventory);

    if (!report.canStart) {
      throw new ApiRouteError(409, formatConstructionDryRunReport(report).trimEnd());
    }

    const nextInventory = applyConstructionSpend(inventory, report);
    await saveInventory(databasePath, nextInventory);

    const constructions = await loadConstructions(databasePath);
    const construction = createConstructionRecord(report);
    constructions.push(construction);
    await saveConstructions(databasePath, constructions);
    logHabitatApi(context.req.method, context.req.path, `started ${body.blueprintId}`);

    return context.json(
      {
        construction,
        report,
      },
      201,
    );
  });

  app.get("/construction", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const constructions = await loadConstructions(databasePath);
    logHabitatApi(context.req.method, context.req.path, `${constructions.length} construction jobs`);
    return context.json({ constructions });
  });

  app.delete("/construction/:facilityModuleId", async (context) => {
    requireRegistered(await loadRegistration(databasePath));
    const facilityModuleId = context.req.param("facilityModuleId");
    const constructions = await loadConstructions(databasePath);
    const construction = findConstructionForFacility(constructions, facilityModuleId);

    if (!construction) {
      throw new ApiRouteError(404, `No active construction job found for "${facilityModuleId}".`);
    }

    const remainingConstructions = constructions.filter((entry) => entry.id !== construction.id);
    await saveConstructions(databasePath, remainingConstructions);
    logHabitatApi(context.req.method, context.req.path, `cancelled ${construction.blueprintId}`);
    return context.json({ construction });
  });

  app.get("/catalog/blueprints", async (context) => {
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<BlueprintCatalogResponse>(config, "GET", "/catalog/blueprints");
    logHabitatApi(context.req.method, context.req.path, "proxied to Kepler");
    return context.json(response);
  });

  app.get("/catalog/blueprints/:blueprintId", async (context) => {
    const config = await loadKeplerConfig(projectRoot);
    const blueprintId = context.req.param("blueprintId");
    const response = await requestKepler<BlueprintResponse>(
      config,
      "GET",
      `/catalog/blueprints/${encodeURIComponent(blueprintId)}`,
    );
    logHabitatApi(context.req.method, context.req.path, `proxied ${blueprintId}`);
    return context.json(response);
  });

  app.get("/catalog/resources", async (context) => {
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<ResourceCatalogResponse>(config, "GET", "/catalog/resources");
    logHabitatApi(context.req.method, context.req.path, "proxied to Kepler");
    return context.json(response);
  });

  app.get("/solar/irradiance", async (context) => {
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<SolarIrradianceResponse>(config, "GET", "/world/solar-irradiance");
    logHabitatApi(context.req.method, context.req.path, "proxied to Kepler");
    return context.json(response);
  });

  app.get("/scan", async (context) => {
    const registration = await loadRegistration(databasePath);
    const summary = toSummaryOrThrow(registration);
    const scanRequest = readScanRequest(new URL(context.req.url).searchParams);
    const params = new URLSearchParams({
      habitatId: summary.habitatId,
      x: String(scanRequest.x),
      y: String(scanRequest.y),
      sensorStrength: String(scanRequest.sensorStrength),
      radiusTiles: String(scanRequest.radiusTiles),
    });
    const config = await loadKeplerConfig(projectRoot);
    const response = await requestKepler<WorldScanResponse>(config, "GET", `/world/scan?${params.toString()}`);
    logHabitatApi(context.req.method, context.req.path, `scan ${scanRequest.x},${scanRequest.y}`);
    return context.json(response);
  });

  return app;
}
