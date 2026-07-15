#!/usr/bin/env bun

import path from "node:path";
import { Command, CommanderError } from "commander";
import {
  cancelConstruction,
  createConstruction,
  dryRunConstruction,
  getBlueprint,
  getBlueprintCatalog,
  getHabitatStatus,
  getInventoryItem,
  getModule,
  getResourceCatalog,
  getSolarIrradiance,
  HabitatApiError,
  createInventoryItemViaApi,
  createModule,
  deleteInventoryItem,
  deleteModule,
  listInventory,
  listConstructions,
  listModules,
  registerHabitat,
  scanResources,
  updateInventoryItemViaApi,
  updateModule,
  unregisterHabitat,
} from "./api-client";
import { loadConstructions, saveConstructions, type LocalConstruction } from "./construction-state";
import {
  advanceConstructions,
  formatConstructionDryRunReport,
} from "./construct";
import {
  parseQuantity,
  saveInventory,
  type LocalInventoryItem,
} from "./inventory";
import { loadModules, saveModules } from "./modules-state";
import {
  type BlueprintCatalogResponse,
  type BlueprintResponse,
  type Habitat,
  type HabitatRegistrationResponse,
  type HabitatResponse,
  type IndustryResource,
  loadKeplerConfig,
  requestKepler,
  type ResourceCatalogResponse,
  type SolarIrradianceResponse,
} from "./kepler-client";
import { loadRegistration } from "./registration-state";
import { applySolarCharging } from "./solar";
import type { GetStatusResponse } from "./habitat-api";
import type { LocalModule, LocalRegistration, ProductionBlueprint } from "./state";
import { hydrateStarterModules } from "./starter-modules";
import { runPlatformer } from "./game/platformer";
import { formatScanResponse, parseScanOptions, type ScanCommandOptions } from "./scan";

const VERSION = "0.1.0";
const validModuleStatuses = ["offline", "idle", "online", "active", "damaged"] as const;
const commandNames = new Set([
  "register",
  "status",
  "unregister",
  "module",
  "blueprint",
  "resource",
  "solar",
  "inventory",
  "construct",
  "construction",
  "tick",
  "scan",
  "play",
]);
const databaseFile = path.join(process.cwd(), "habitat.sqlite");

function getModuleLabel(module: LocalModule): string {
  return module.id;
}

function getModuleStatus(module: LocalModule): string {
  const runtimeStatus = module.runtimeAttributes.status;
  return typeof runtimeStatus === "string" ? runtimeStatus : "unknown";
}

function getModuleCondition(module: LocalModule): number | null {
  const condition = module.runtimeAttributes.condition;
  return typeof condition === "number" ? condition : null;
}

function getPowerDrawKw(module: LocalModule, state = getModuleStatus(module)): number {
  const powerDraw = module.runtimeAttributes.powerDrawKw;

  if (typeof powerDraw !== "object" || powerDraw === null) {
    return 0;
  }

  const lookupState = state === "busy" ? "active" : state;
  const statusValue = (powerDraw as Record<string, unknown>)[lookupState];
  return typeof statusValue === "number" ? statusValue : 0;
}

function getCurrentEnergyKwh(module: LocalModule): number | null {
  const currentEnergy = module.runtimeAttributes.currentEnergyKwh;
  return typeof currentEnergy === "number" ? currentEnergy : null;
}

function isBatteryModule(module: LocalModule): boolean {
  return module.capabilities.includes("power-storage") || getCurrentEnergyKwh(module) !== null;
}

function isOnlineBattery(module: LocalModule): boolean {
  return getModuleStatus(module) !== "offline" && isBatteryModule(module);
}

function getEffectiveModuleState(module: LocalModule, constructions: LocalConstruction[]): string {
  const declaredState = getModuleStatus(module);

  if (findConstructionForModule(constructions, module)) {
    return "busy";
  }

  const currentEnergy = getCurrentEnergyKwh(module);
  if (isBatteryModule(module) && declaredState !== "offline" && currentEnergy !== null && currentEnergy <= 0) {
    return "drained";
  }

  return declaredState;
}

function parseCondition(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid condition value: "${value}".`);
  }

  return parsed;
}

function parseModuleStatus(value: string): (typeof validModuleStatuses)[number] {
  if (validModuleStatuses.includes(value as (typeof validModuleStatuses)[number])) {
    return value as (typeof validModuleStatuses)[number];
  }

  throw new Error(
    `Invalid module status: "${value}". Expected one of: ${validModuleStatuses.join(", ")}.`,
  );
}

function advancePowerTick(
  modules: LocalModule[],
  tickCount: number,
): { modules: LocalModule[]; totalPowerDrawKw: number; batteryDrainKwh: number } {
  const onlineBatteries = modules.filter(isOnlineBattery);
  const energizedBatteries = onlineBatteries.filter((module) => (getCurrentEnergyKwh(module) ?? 0) > 0);

  if (onlineBatteries.length === 0) {
    throw new Error("No usable battery is online.");
  }

  if (energizedBatteries.length === 0) {
    throw new Error("No usable battery energy is available.");
  }

  const totalPowerDrawKw = modules.reduce((sum, module) => sum + getPowerDrawKw(module), 0);
  const batteryDrainKwh = (totalPowerDrawKw * tickCount) / 3600;
  let remainingDrain = batteryDrainKwh;

  const nextModules = modules.map((module) => {
    if (!energizedBatteries.some((battery) => battery.id === module.id) || remainingDrain <= 0) {
      return module;
    }

    const currentEnergyKwh = getCurrentEnergyKwh(module);
    if (currentEnergyKwh === null) {
      return module;
    }

    const drain = Math.min(currentEnergyKwh, remainingDrain);
    remainingDrain -= drain;

    return {
      ...module,
      runtimeAttributes: {
        ...module.runtimeAttributes,
        currentEnergyKwh: currentEnergyKwh - drain,
      },
      updatedAt: new Date().toISOString(),
    };
  });

  if (remainingDrain > 0) {
    const availableEnergy = energizedBatteries.reduce((sum, module) => sum + (getCurrentEnergyKwh(module) ?? 0), 0);
    throw new Error(
      `Not enough usable battery energy for requested ticks. Needed ${batteryDrainKwh} kWh but only ${availableEnergy} kWh is available.`,
    );
  }

  return {
    modules: nextModules,
    totalPowerDrawKw,
    batteryDrainKwh,
  };
}

function printModuleList(modules: LocalModule[]): void {
  if (modules.length === 0) {
    console.log("No modules found.");
    return;
  }

  const rows = modules.map((module) => ({
    module: getModuleLabel(module),
    status: getModuleStatus(module),
    source: module.source,
  }));
  const moduleWidth = Math.max("Module".length, ...rows.map((row) => row.module.length));
  const statusWidth = Math.max("Status".length, ...rows.map((row) => row.status.length));
  const sourceWidth = Math.max("Source".length, ...rows.map((row) => row.source.length));

  console.log(
    `${"Module".padEnd(moduleWidth)}  ${"Status".padEnd(statusWidth)}  ${"Source".padEnd(sourceWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.module.padEnd(moduleWidth)}  ${row.status.padEnd(statusWidth)}  ${row.source.padEnd(sourceWidth)}`,
    );
  }
}

function printModulePowerStatus(modules: LocalModule[], constructions: LocalConstruction[]): void {
  if (modules.length === 0) {
    console.log("No modules found.");
    return;
  }

  const rows = modules.map((module) => ({
    module: getModuleLabel(module),
    declaredState: getModuleStatus(module),
    effectiveState: getEffectiveModuleState(module, constructions),
    powerDraw: getPowerDrawKw(module, getEffectiveModuleState(module, constructions)),
  }));
  const moduleWidth = Math.max("Module".length, ...rows.map((row) => row.module.length));
  const declaredWidth = Math.max("Declared".length, ...rows.map((row) => row.declaredState.length));
  const effectiveWidth = Math.max("Effective".length, ...rows.map((row) => row.effectiveState.length));
  const powerWidth = Math.max(
    "Power Draw (kW)".length,
    ...rows.map((row) => String(row.powerDraw).length),
  );
  const totalPowerDrawKw = rows.reduce((sum, row) => sum + row.powerDraw, 0);
  const tickEnergyCostKwh = totalPowerDrawKw / 3600;

  console.log(
    `${"Module".padEnd(moduleWidth)}  ${"Declared".padEnd(declaredWidth)}  ${"Effective".padEnd(effectiveWidth)}  ${"Power Draw (kW)".padEnd(powerWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.module.padEnd(moduleWidth)}  ${row.declaredState.padEnd(declaredWidth)}  ${row.effectiveState.padEnd(effectiveWidth)}  ${String(row.powerDraw).padEnd(powerWidth)}`,
    );
  }

  console.log(`Total Power Draw: ${totalPowerDrawKw} kW`);
  console.log(`Tick Energy Cost: ${tickEnergyCostKwh} kWh`);
}

function printModuleDetails(module: LocalModule, constructions: LocalConstruction[]): void {
  const declaredState = getModuleStatus(module);
  const effectiveState = getEffectiveModuleState(module, constructions);
  const activeConstruction = findConstructionForModule(constructions, module);

  console.log(`Module ID: ${module.id}`);
  if (module.sourceId) {
    console.log(`Source ID: ${module.sourceId}`);
  }
  console.log(`Label: ${getModuleLabel(module)}`);
  if (module.blueprintId) {
    console.log(`Blueprint ID: ${module.blueprintId}`);
  }
  console.log(`Display Name: ${module.displayName}`);
  console.log(`Declared State: ${declaredState}`);
  console.log(`Effective State: ${effectiveState}`);
  const condition = getModuleCondition(module);
  if (condition !== null) {
    console.log(`Condition: ${condition}`);
  }
  if (activeConstruction) {
    console.log(`Active Construction Job: ${activeConstruction.blueprintId}`);
    console.log(`Build Ticks Remaining: ${activeConstruction.buildTicksRemaining}`);
  }
  if (isBatteryModule(module)) {
    const currentEnergy = getCurrentEnergyKwh(module);
    const storageCapacity = module.runtimeAttributes.energyStorageKwh;
    const reserve = module.runtimeAttributes.reserveKwh;
    const maxOutput = module.runtimeAttributes.maxPowerOutputKw;
    if (typeof currentEnergy === "number" && typeof storageCapacity === "number") {
      console.log(`Battery Energy: ${currentEnergy} / ${storageCapacity} kWh`);
    }
    if (typeof reserve === "number") {
      console.log(`Battery Reserve: ${reserve} kWh`);
    }
    if (typeof maxOutput === "number") {
      console.log(`Max Power Output: ${maxOutput} kW`);
    }
  }
  if (module.blueprintId === "small-solar-array") {
    const powerGeneration = module.runtimeAttributes.powerGenerationKw;
    const sunlight = module.runtimeAttributes.sunlightIrradianceKwPerM2;
    const dustLoad = module.runtimeAttributes.dustLoadPct;
    if (typeof powerGeneration === "number") {
      console.log(`Power Generation: ${powerGeneration} kW`);
    }
    if (typeof sunlight === "number") {
      console.log(`Sunlight Irradiance: ${sunlight} kW/m2`);
    }
    if (typeof dustLoad === "number") {
      console.log(`Dust Load: ${dustLoad}%`);
    }
  }
  console.log(`Source: ${module.source}`);
  console.log(`Created At: ${module.createdAt}`);
  console.log(`Updated At: ${module.updatedAt}`);
  console.log(`Connected To: ${module.connectedTo.length ? module.connectedTo.join(", ") : "none"}`);
  console.log(`Capabilities: ${module.capabilities.length ? module.capabilities.join(", ") : "none"}`);
  console.log(`Runtime Attributes: ${JSON.stringify(module.runtimeAttributes, null, 2)}`);
}

async function requireRegistration(): Promise<LocalRegistration> {
  const registration = await loadRegistration(databaseFile);

  if (!registration) {
    throw new Error("No habitat registration found.");
  }

  return registration;
}

function printLocalRegistration(
  registration: { displayName: string; habitatId: string; habitatUuid: string; registeredAt: string },
  moduleCount?: number,
): void {
  console.log("Status: I'm registered");
  console.log(`Name: ${registration.displayName}`);
  console.log(`Habitat ID: ${registration.habitatId}`);
  console.log(`Habitat UUID: ${registration.habitatUuid}`);
  console.log(`Registered At: ${registration.registeredAt}`);
  if (moduleCount !== undefined) {
    console.log(`Modules: ${moduleCount}`);
  }
}

function printServerHabitat(habitat: Habitat): void {
  console.log(`Server Status: ${habitat.status}`);
  console.log(`Slug: ${habitat.habitatSlug}`);
  console.log(`Catalog Version: ${habitat.catalogVersion}`);
  if (habitat.lastSeenAt) {
    console.log(`Last Seen At: ${habitat.lastSeenAt}`);
  }
}

function printStatusResponse(response: GetStatusResponse): void {
  printLocalRegistration(response.registration, response.moduleCount);

  if (response.server.available) {
    printServerHabitat({
      id: response.registration.habitatId,
      displayName: response.registration.displayName,
      habitatSlug: response.server.habitat.habitatSlug,
      catalogVersion: response.server.habitat.catalogVersion,
      status: response.server.habitat.status,
      lastSeenAt: response.server.habitat.lastSeenAt,
    });
    return;
  }

  console.log(`Server Status: unavailable (${response.server.message})`);
}

function printApiError(error: unknown): void {
  if (error instanceof HabitatApiError) {
    console.error(error.message);
    if (error.hint) {
      console.error(error.hint);
    }
    process.exitCode = 1;
    return;
  }

  const message = error instanceof Error ? error.message : "Unknown error.";
  console.error(message);
  process.exitCode = 1;
}

function printBlueprintList(catalogVersion: string, blueprints: ProductionBlueprint[]): void {
  if (blueprints.length === 0) {
    console.log("No blueprints found.");
    return;
  }

  const rows = blueprints.map((blueprint) => ({
    blueprintId: blueprint.blueprintId,
    displayName: blueprint.displayName,
    status: blueprint.status,
    buildTicks: String(blueprint.buildTicks),
  }));
  const blueprintWidth = Math.max("Blueprint".length, ...rows.map((row) => row.blueprintId.length));
  const nameWidth = Math.max("Name".length, ...rows.map((row) => row.displayName.length));
  const statusWidth = Math.max("Status".length, ...rows.map((row) => row.status.length));
  const ticksWidth = Math.max("Build Ticks".length, ...rows.map((row) => row.buildTicks.length));

  console.log(`Catalog Version: ${catalogVersion}`);
  console.log(
    `${"Blueprint".padEnd(blueprintWidth)}  ${"Name".padEnd(nameWidth)}  ${"Status".padEnd(statusWidth)}  ${"Build Ticks".padEnd(ticksWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.blueprintId.padEnd(blueprintWidth)}  ${row.displayName.padEnd(nameWidth)}  ${row.status.padEnd(statusWidth)}  ${row.buildTicks.padEnd(ticksWidth)}`,
    );
  }
}

function printBlueprintDetails(blueprint: ProductionBlueprint): void {
  console.log(`Blueprint ID: ${blueprint.blueprintId}`);
  console.log(`Display Name: ${blueprint.displayName}`);
  console.log(`Description: ${blueprint.description}`);
  console.log(`Status: ${blueprint.status}`);
  console.log(`Build Ticks: ${blueprint.buildTicks}`);
  console.log(`Repeatable: ${blueprint.repeatable}`);
  console.log(`Inputs: ${JSON.stringify(blueprint.inputs, null, 2)}`);
  console.log(`Output: ${JSON.stringify(blueprint.output, null, 2)}`);
}

function printResourceList(catalogVersion: string, resources: IndustryResource[]): void {
  if (resources.length === 0) {
    console.log("No resources found.");
    return;
  }

  const rows = resources.map((resource) => ({
    resourceType: resource.resourceType,
    displayName: resource.displayName,
    kind: resource.kind,
    unit: resource.unit ?? "-",
  }));
  const typeWidth = Math.max("Resource".length, ...rows.map((row) => row.resourceType.length));
  const nameWidth = Math.max("Name".length, ...rows.map((row) => row.displayName.length));
  const kindWidth = Math.max("Kind".length, ...rows.map((row) => row.kind.length));
  const unitWidth = Math.max("Unit".length, ...rows.map((row) => row.unit.length));

  console.log(`Catalog Version: ${catalogVersion}`);
  console.log(
    `${"Resource".padEnd(typeWidth)}  ${"Name".padEnd(nameWidth)}  ${"Kind".padEnd(kindWidth)}  ${"Unit".padEnd(unitWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.resourceType.padEnd(typeWidth)}  ${row.displayName.padEnd(nameWidth)}  ${row.kind.padEnd(kindWidth)}  ${row.unit.padEnd(unitWidth)}`,
    );
  }
}

function printSolarIrradiance(response: SolarIrradianceResponse): void {
  console.log(`Solar Irradiance: ${response.solarIrradiance.wPerM2} W/m2`);
  console.log(`Condition: ${response.solarIrradiance.condition}`);
}

function printInventoryList(items: LocalInventoryItem[]): void {
  if (items.length === 0) {
    console.log("No inventory found.");
    return;
  }

  const rows = items.map((item) => ({
    resourceType: item.resourceType,
    displayName: item.displayName,
    quantity: String(item.quantity),
    unit: item.unit,
    source: item.source ?? "-",
  }));
  const resourceWidth = Math.max("Resource".length, ...rows.map((row) => row.resourceType.length));
  const nameWidth = Math.max("Name".length, ...rows.map((row) => row.displayName.length));
  const quantityWidth = Math.max("Quantity".length, ...rows.map((row) => row.quantity.length));
  const unitWidth = Math.max("Unit".length, ...rows.map((row) => row.unit.length));
  const sourceWidth = Math.max("Source".length, ...rows.map((row) => row.source.length));

  console.log(
    `${"Resource".padEnd(resourceWidth)}  ${"Name".padEnd(nameWidth)}  ${"Quantity".padEnd(quantityWidth)}  ${"Unit".padEnd(unitWidth)}  ${"Source".padEnd(sourceWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.resourceType.padEnd(resourceWidth)}  ${row.displayName.padEnd(nameWidth)}  ${row.quantity.padEnd(quantityWidth)}  ${row.unit.padEnd(unitWidth)}  ${row.source.padEnd(sourceWidth)}`,
    );
  }
}

function printInventoryDetails(item: LocalInventoryItem): void {
  console.log(`Resource Type: ${item.resourceType}`);
  console.log(`Display Name: ${item.displayName}`);
  console.log(`Quantity: ${item.quantity} ${item.unit}`);
  console.log(`Unit: ${item.unit}`);
  if (item.catalogResourceId) {
    console.log(`Catalog Resource ID: ${item.catalogResourceId}`);
  }
  if (item.kind) {
    console.log(`Kind: ${item.kind}`);
  }
  if (item.rarity) {
    console.log(`Rarity: ${item.rarity}`);
  }
  if (item.source) {
    console.log(`Source: ${item.source}`);
  }
  console.log(`Created At: ${item.createdAt}`);
  console.log(`Updated At: ${item.updatedAt}`);
}

function printConstructionStatus(constructions: LocalConstruction[]): void {
  if (constructions.length === 0) {
    console.log("No active construction jobs.");
    return;
  }

  const rows = constructions.map((construction) => ({
    id: construction.id,
    blueprintId: construction.blueprintId,
    status: construction.status,
    buildTicksRemaining: String(construction.buildTicksRemaining),
    output: `${construction.output.itemType} ${construction.output.moduleType} x${construction.output.quantity}`,
  }));
  const idWidth = Math.max("Construction ID".length, ...rows.map((row) => row.id.length));
  const blueprintWidth = Math.max("Blueprint".length, ...rows.map((row) => row.blueprintId.length));
  const statusWidth = Math.max("Status".length, ...rows.map((row) => row.status.length));
  const ticksWidth = Math.max("Ticks Remaining".length, ...rows.map((row) => row.buildTicksRemaining.length));
  const outputWidth = Math.max("Output".length, ...rows.map((row) => row.output.length));

  console.log(
    `${"Construction ID".padEnd(idWidth)}  ${"Blueprint".padEnd(blueprintWidth)}  ${"Status".padEnd(statusWidth)}  ${"Ticks Remaining".padEnd(ticksWidth)}  ${"Output".padEnd(outputWidth)}`,
  );

  for (const row of rows) {
    console.log(
      `${row.id.padEnd(idWidth)}  ${row.blueprintId.padEnd(blueprintWidth)}  ${row.status.padEnd(statusWidth)}  ${row.buildTicksRemaining.padEnd(ticksWidth)}  ${row.output.padEnd(outputWidth)}`,
    );
  }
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

function findConstructionForModule(
  constructions: LocalConstruction[],
  module: LocalModule,
): LocalConstruction | undefined {
  if (module.id === "workshop-fabricator-1") {
    return findConstructionForFacility(constructions, module.id);
  }

  return constructions.find((construction) => construction.output.moduleType === module.blueprintId);
}

const program = new Command();

program
  .name("habitat")
  .description("Register and manage this Habitat CLI with Kepler.")
  .version(VERSION)
  .showHelpAfterError("(run 'habitat --help' for usage)")
  .showSuggestionAfterError()
  .configureOutput({
    writeErr: (message) => {
      if (
        message.startsWith("error: ") ||
        message.trim() === "(run 'habitat --help' for usage)"
      ) {
        return;
      }

      process.stderr.write(message);
    },
  })
  .exitOverride()
  .action(() => {
    program.help();
  });

program
  .command("register")
  .description("Register this Habitat CLI with Kepler.")
  .requiredOption("--name <name>", "habitat name")
  .action(async (options: { name: string }) => {
    try {
      const response = await registerHabitat(options.name);
      console.log(`Registered habitat "${response.registration.displayName}".`);
      console.log(`Habitat ID: ${response.registration.habitatId}`);
    } catch (error) {
      printApiError(error);
    }
  });

program
  .command("status")
  .description("Show this habitat's Kepler registration status.")
  .action(async () => {
    try {
      const response = await getHabitatStatus();
      printStatusResponse(response);
    } catch (error) {
      if (error instanceof HabitatApiError && error.message === "No habitat registration found.") {
        console.error("Not registered.");
        process.exitCode = 1;
        return;
      }

      printApiError(error);
    }
  });

const blueprintCommand = program.command("blueprint").description("Read the published Kepler blueprint catalog.");

blueprintCommand
  .command("list")
  .description("List published blueprint catalog entries.")
  .action(async () => {
    try {
      const response = await getBlueprintCatalog();
      printBlueprintList(response.catalogVersion, response.blueprints);
    } catch (error) {
      printApiError(error);
    }
  });

blueprintCommand
  .command("show")
  .description("Show one published blueprint catalog entry.")
  .argument("<blueprint-id>", "blueprint id")
  .action(async (blueprintId: string) => {
    try {
      const response = await getBlueprint(blueprintId);
      printBlueprintDetails(response.blueprint);
    } catch (error) {
      printApiError(error);
    }
  });

const resourceCommand = program.command("resource").description("Read the published Kepler resource catalog.");

resourceCommand
  .command("list")
  .description("List published resource catalog entries.")
  .action(async () => {
    try {
      const response = await getResourceCatalog();
      printResourceList(response.catalogVersion, response.resources);
    } catch (error) {
      printApiError(error);
    }
  });

const solarCommand = program.command("solar").description("Read current Kepler solar conditions.");

solarCommand
  .command("status")
  .description("Show current planet-side solar irradiance.")
  .action(async () => {
    try {
      const response = await getSolarIrradiance();
      printSolarIrradiance(response);
    } catch (error) {
      printApiError(error);
    }
  });

const inventoryCommand = program.command("inventory").description("Manage local habitat inventory.");

inventoryCommand
  .command("add")
  .description("Add a local inventory resource.")
  .requiredOption("--resource-type <type>", "resource type")
  .requiredOption("--display-name <name>", "resource display name")
  .requiredOption("--unit <unit>", "resource unit")
  .requiredOption("--quantity <value>", "resource quantity")
  .option("--catalog-resource-id <id>", "Kepler catalog resource id")
  .option("--kind <kind>", "resource kind")
  .option("--rarity <rarity>", "resource rarity")
  .option("--source <source>", "inventory source")
  .action(
    async (options: {
      resourceType: string;
      displayName: string;
      unit: string;
      quantity: string;
      catalogResourceId?: string;
      kind?: string;
      rarity?: string;
      source?: string;
    }) => {
      try {
        await createInventoryItemViaApi({
          resourceType: options.resourceType,
          displayName: options.displayName,
          unit: options.unit,
          quantity: parseQuantity(options.quantity),
          catalogResourceId: options.catalogResourceId,
          kind: options.kind,
          rarity: options.rarity,
          source: options.source,
        });
        console.log(`Added inventory resource "${options.resourceType}".`);
      } catch (error) {
        printApiError(error);
      }
    },
  );

inventoryCommand
  .command("list")
  .description("List local inventory resources.")
  .action(async () => {
    try {
      const response = await listInventory();
      printInventoryList(response.items);
    } catch (error) {
      printApiError(error);
    }
  });

inventoryCommand
  .command("show")
  .description("Show one local inventory resource.")
  .argument("<resource-type>", "resource type")
  .action(async (resourceType: string) => {
    try {
      const response = await getInventoryItem(resourceType);
      printInventoryDetails(response.item);
    } catch (error) {
      printApiError(error);
    }
  });

inventoryCommand
  .command("set")
  .description("Update one local inventory resource.")
  .argument("<resource-type>", "resource type")
  .option("--display-name <name>", "resource display name")
  .option("--unit <unit>", "resource unit")
  .option("--quantity <value>", "resource quantity")
  .option("--catalog-resource-id <id>", "Kepler catalog resource id")
  .option("--kind <kind>", "resource kind")
  .option("--rarity <rarity>", "resource rarity")
  .option("--source <source>", "inventory source")
  .action(
    async (
      resourceType: string,
      options: {
        displayName?: string;
        unit?: string;
        quantity?: string;
        catalogResourceId?: string;
        kind?: string;
        rarity?: string;
        source?: string;
      },
    ) => {
      try {
        await updateInventoryItemViaApi(resourceType, {
          displayName: options.displayName,
          unit: options.unit,
          quantity: options.quantity !== undefined ? parseQuantity(options.quantity) : undefined,
          catalogResourceId: options.catalogResourceId,
          kind: options.kind,
          rarity: options.rarity,
          source: options.source,
        });
        console.log(`Updated inventory resource "${resourceType}".`);
      } catch (error) {
        printApiError(error);
      }
    },
  );

inventoryCommand
  .command("remove")
  .description("Remove one local inventory resource.")
  .argument("<resource-type>", "resource type")
  .action(async (resourceType: string) => {
    try {
      await deleteInventoryItem(resourceType);
      console.log(`Removed inventory resource "${resourceType}".`);
    } catch (error) {
      printApiError(error);
    }
  });

program
  .command("construct")
  .description("Evaluate local readiness to construct a blueprint.")
  .argument("<blueprint-id>", "blueprint id")
  .option("--dry-run", "report readiness without changing local state")
  .action(async (blueprintId: string, options: { dryRun?: boolean }) => {
    try {
      const dryRun = await dryRunConstruction({ blueprintId });
      const report = dryRun.report;
      const reportText = formatConstructionDryRunReport(report);

      if (options.dryRun) {
        process.stdout.write(reportText);
        process.exitCode = report.canStart ? 0 : 1;
        return;
      }

      if (!report.canStart) {
        process.stdout.write(reportText);
        process.exitCode = 1;
        return;
      }

      const response = await createConstruction({ blueprintId });
      const construction = response.construction;

      console.log(`Started construction for "${blueprintId}".`);
      console.log(`Construction ID: ${construction.id}`);
      console.log(`Would Create: ${report.outputLabel}`);
      console.log(`Build Ticks Remaining: ${construction.buildTicksRemaining}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error.";
      console.error(message);
      process.exitCode = 1;
    }
  });

const constructionCommand = program.command("construction").description("Inspect local construction jobs.");

constructionCommand
  .command("status")
  .description("Show current local construction jobs.")
  .action(async () => {
    try {
      const response = await listConstructions();
      printConstructionStatus(response.constructions);
    } catch (error) {
      printApiError(error);
    }
  });

constructionCommand
  .command("cancel")
  .description("Cancel the active construction job running on a facility.")
  .argument("<facility-module-id>", "facility module id")
  .action(async (facilityModuleId: string) => {
    try {
      const response = await cancelConstruction(facilityModuleId);
      const construction = response.construction;

      console.log(`Cancelled construction for "${construction.blueprintId}".`);
      console.log(`Facility: ${facilityModuleId}`);
      console.log("Spent materials were not returned.");
    } catch (error) {
      printApiError(error);
    }
  });

const moduleCommand = program.command("module").description("Manage local habitat modules.");

moduleCommand
  .command("set-status")
  .description("Set the runtime status for a local module.")
  .argument("<id>", "module id")
  .argument("<status>", "module status")
  .action(async (id: string, status: string) => {
    try {
      const nextStatus = parseModuleStatus(status);
      const response = await updateModule(id, {
        status: nextStatus,
      });
      console.log(`Module "${response.module.id}" status set to "${nextStatus}".`);
      console.log(`Power Draw: ${getPowerDrawKw(response.module)} kW`);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("create")
  .description("Create a local module record.")
  .requiredOption("--id <id>", "module id")
  .requiredOption("--display-name <name>", "module display name")
  .option("--blueprint-id <id>", "blueprint id")
  .option("--status <status>", "module status", "active")
  .option("--condition <value>", "module condition")
  .action(async (options: { id: string; displayName: string; blueprintId?: string; status: string; condition?: string }) => {
    try {
      await createModule({
        id: options.id,
        displayName: options.displayName,
        blueprintId: options.blueprintId,
        status: options.status,
        condition: parseCondition(options.condition),
      });
      console.log(`Created module "${options.displayName}".`);
      console.log(`Module ID: ${options.id}`);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("list")
  .description("List local modules.")
  .action(async () => {
    try {
      const response = await listModules();
      printModuleList(response.modules);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("show")
  .description("Show a local module.")
  .argument("<id>", "module id")
  .action(async (id: string) => {
    try {
      const response = await getModule(id);
      const constructions = await loadConstructions(databaseFile);
      printModuleDetails(response.module, constructions);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("status")
  .description("Show current module states and power draw.")
  .action(async () => {
    try {
      const response = await listModules();
      const constructions = await loadConstructions(databaseFile);
      printModulePowerStatus(response.modules, constructions);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("update")
  .description("Update a local module.")
  .argument("<id>", "module id")
  .option("--display-name <name>", "module display name")
  .option("--status <status>", "module status")
  .option("--condition <value>", "module condition")
  .action(async (id: string, options: { displayName?: string; status?: string; condition?: string }) => {
    try {
      const condition = parseCondition(options.condition);
      const response = await updateModule(id, {
        displayName: options.displayName,
        status: options.status,
        condition,
      });
      console.log(`Updated module "${response.module.displayName}".`);
    } catch (error) {
      printApiError(error);
    }
  });

moduleCommand
  .command("delete")
  .description("Delete a local module.")
  .argument("<id>", "module id")
  .action(async (id: string) => {
    try {
      const response = await deleteModule(id);
      console.log(`Deleted module "${response.module.displayName}".`);
    } catch (error) {
      printApiError(error);
    }
  });

program
  .command("tick")
  .description("Advance the habitat simulation by a number of ticks.")
  .argument("<count>", "number of ticks to advance")
  .action(async (count: string) => {
    try {
      const registration = await requireRegistration();
      const tickCount = Number(count);

      if (!Number.isInteger(tickCount) || tickCount <= 0) {
        console.error("Tick count must be a positive integer.");
        process.exitCode = 1;
        return;
      }

      const modules = await loadModules(databaseFile);
      const constructions = await loadConstructions(databaseFile);
      const result = advancePowerTick(modules, tickCount);
      let solarModules = result.modules;
      let solarChargeKwh = 0;
      let solarStatusMessage = "Solar Status: unavailable.";

      try {
        const config = await loadKeplerConfig();
        const solarResponse = await requestKepler<SolarIrradianceResponse>(config, "GET", "/world/solar-irradiance");
        const solarResult = applySolarCharging(result.modules, solarResponse.solarIrradiance, tickCount);
        solarModules = solarResult.modules;
        solarChargeKwh = solarResult.generatedKwh;
        solarStatusMessage = solarResult.statusMessage;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error.";
        solarStatusMessage = `Solar Status: unavailable (${message})`;
      }

      const constructionResult = advanceConstructions(constructions, solarModules, tickCount);
      await saveModules(databaseFile, [...solarModules, ...constructionResult.completedModules]);
      if (constructions.length > 0) {
        await saveConstructions(databaseFile, constructionResult.constructions);
      }

      console.log(`Advanced ${tickCount} ticks.`);
      console.log(`Power Draw: ${result.totalPowerDrawKw} kW`);
      console.log(`Battery Drain: ${result.batteryDrainKwh} kWh`);
      console.log(`Solar Charge: ${solarChargeKwh} kWh`);
      console.log(solarStatusMessage);
      for (const module of constructionResult.completedModules) {
        console.log(`Completed Construction: ${module.blueprintId} -> ${module.id}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error.";
      console.error(message);
      process.exitCode = 1;
    }
  });

program
  .command("unregister")
  .description("Delete this habitat registration from Kepler.")
  .action(async () => {
    try {
      const response = await unregisterHabitat();
      console.log(`Unregistered habitat "${response.registration.displayName}".`);
    } catch (error) {
      printApiError(error);
    }
  });

program
  .command("scan")
  .description("Scan nearby Kepler world resources through the local Habitat API.")
  .requiredOption("--x <integer>", "current x coordinate")
  .requiredOption("--y <integer>", "current y coordinate")
  .requiredOption("--strength <0-100>", "effective sensor strength")
  .option("--radius <0-5>", "scan radius", "0")
  .option("--json", "print the complete JSON response")
  .action(async (options: ScanCommandOptions) => {
    try {
      const parsed = parseScanOptions(options);
      const response = await scanResources({
        x: parsed.x,
        y: parsed.y,
        sensorStrength: parsed.sensorStrength,
        radiusTiles: parsed.radiusTiles,
      });

      if (parsed.json) {
        console.log(JSON.stringify(response, null, 2));
        return;
      }

      process.stdout.write(formatScanResponse(response));
    } catch (error) {
      printApiError(error);
    }
  });

program
  .command("play")
  .description("Play the terminal platformer.")
  .action(async () => {
    await runPlatformer();
  });

async function main(): Promise<void> {
  const commandName = process.argv[2];

  if (commandName && !commandName.startsWith("-") && !commandNames.has(commandName)) {
    console.error(`Unknown command: '${commandName}'`);
    console.error("Run 'habitat --help' to see available commands.");
    process.exit(1);
  }

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (
      error instanceof CommanderError &&
      (error.code === "commander.helpDisplayed" || error.code === "commander.version")
    ) {
      return;
    }

    if (error instanceof CommanderError && error.code === "commander.unknownCommand") {
      console.error(error.message.replace(/^error: unknown command /, "Unknown command: "));
      console.error("Run 'habitat --help' to see available commands.");
      process.exit(1);
    }

    if (error instanceof CommanderError) {
      console.error(error.message.replace(/^error: /, ""));
      process.exit(error.exitCode);
    }

    throw error;
  }
}

await main();
