import { randomUUID } from "node:crypto";
import type { LocalConstruction } from "./construction-state";
import type { LocalInventoryItem } from "./inventory";

type BlueprintLike = {
  blueprintId: string;
  displayName: string;
  output: Record<string, unknown>;
  inputs: Record<string, unknown>;
  requiredFacility?: Record<string, unknown>;
  prerequisites?: string[];
  buildTicks: number;
};

type ModuleLike = {
  id?: string;
  blueprintId?: string;
  displayName: string;
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
};

type InventoryRequirement = {
  resourceType: string;
  required: number;
  available: number;
  missing: number;
};

export type ConstructionSpend = {
  resourceType: string;
  quantity: number;
};

export type ConstructedModule = {
  id: string;
  blueprintId: string;
  sourceId?: string;
  displayName: string;
  connectedTo: string[];
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
  source: "constructed";
  createdAt: string;
  updatedAt: string;
};

type ExistingModuleLike = {
  id: string;
  blueprintId?: string;
};

export type ConstructionDryRunReport = {
  blueprintId: string;
  displayName: string;
  buildTicks: number;
  facilityModuleId: string | null;
  requiredFacilityLabel: string;
  requiredFacilityExists: boolean;
  fabricatorAvailable: boolean;
  supplyCacheOnline: boolean;
  prerequisitesMet: boolean;
  inventorySufficient: boolean;
  requirements: InventoryRequirement[];
  outputLabel: string;
  output: {
    itemType: string;
    moduleType: string;
    quantity: number;
  };
  canStart: boolean;
};

const activeStatuses = new Set(["idle", "online", "active"]);

export function buildConstructionDryRunReport(
  blueprint: BlueprintLike,
  modules: ModuleLike[],
  inventory: LocalInventoryItem[],
): ConstructionDryRunReport {
  const requiredFacility = readRequiredFacility(blueprint.requiredFacility);
  const requiredFacilityExists =
    requiredFacility === null ? true : modules.some((module) => matchesFacility(module, requiredFacility));
  const fabricator = modules.find(
    (module) => module.blueprintId === "workshop-fabricator" && isUsableModuleStatus(module.runtimeAttributes.status),
  );
  const fabricatorAvailable = fabricator !== undefined;
  const supplyCacheOnline = modules.some(
    (module) => module.blueprintId === "supply-cache" && isUsableModuleStatus(module.runtimeAttributes.status),
  );
  const prerequisites = Array.isArray(blueprint.prerequisites) ? blueprint.prerequisites : [];
  const prerequisitesMet = prerequisites.every((prerequisite) =>
    modules.some((module) => module.capabilities.includes(prerequisite)),
  );
  const requirements = readInventoryRequirements(blueprint.inputs, inventory);
  const inventorySufficient = requirements.every((requirement) => requirement.missing === 0);
  const canStart =
    requiredFacilityExists && fabricatorAvailable && supplyCacheOnline && prerequisitesMet && inventorySufficient;

  return {
    blueprintId: blueprint.blueprintId,
    displayName: blueprint.displayName,
    buildTicks: blueprint.buildTicks,
    facilityModuleId: fabricator?.id ?? null,
    requiredFacilityLabel: formatRequiredFacility(requiredFacility),
    requiredFacilityExists,
    fabricatorAvailable,
    supplyCacheOnline,
    prerequisitesMet,
    inventorySufficient,
    requirements,
    outputLabel: formatBlueprintOutput(blueprint.output),
    output: readBlueprintOutput(blueprint.output),
    canStart,
  };
}

export function formatConstructionDryRunReport(report: ConstructionDryRunReport): string {
  const lines = [
    `Blueprint ID: ${report.blueprintId}`,
    `Display Name: ${report.displayName}`,
    `Build Ticks: ${report.buildTicks}`,
    `Required Facility: ${report.requiredFacilityLabel}`,
    `Required Facility Exists: ${formatYesNo(report.requiredFacilityExists)}`,
    `Fabricator Available: ${formatYesNo(report.fabricatorAvailable)}`,
    `Supply Cache Online: ${formatYesNo(report.supplyCacheOnline)}`,
    `Prerequisites Met: ${formatYesNo(report.prerequisitesMet)}`,
    `Inventory Sufficient: ${formatYesNo(report.inventorySufficient)}`,
    `Would Create: ${report.outputLabel}`,
  ];

  for (const requirement of report.requirements) {
    lines.push(`Would Spend: ${requirement.resourceType} ${requirement.required}`);
  }

  if (report.requirements.length === 0) {
    lines.push("Would Spend: nothing");
  }

  lines.push("Resource Check:");
  for (const requirement of report.requirements) {
    lines.push(
      `${requirement.resourceType}: required ${requirement.required}, available ${requirement.available}, missing ${requirement.missing}`,
    );
  }

  for (const requirement of report.requirements.filter((entry) => entry.missing > 0)) {
    lines.push(`Missing: ${requirement.resourceType} ${requirement.missing}`);
  }

  lines.push(`Construction Can Start: ${formatYesNo(report.canStart)}`);
  return `${lines.join("\n")}\n`;
}

export function applyConstructionSpend(
  inventory: LocalInventoryItem[],
  report: ConstructionDryRunReport,
): LocalInventoryItem[] {
  const spentByResource = new Map(report.requirements.map((entry) => [entry.resourceType, entry.required]));

  return inventory.map((item) => {
    const spent = spentByResource.get(item.resourceType);
    if (spent === undefined) {
      return item;
    }

    return {
      ...item,
      quantity: item.quantity - spent,
      updatedAt: new Date().toISOString(),
    };
  });
}

export function createConstructionRecord(report: ConstructionDryRunReport): LocalConstruction {
  const now = new Date().toISOString();

  return {
    id: randomUUID(),
    facilityModuleId: report.facilityModuleId ?? "unknown-facility",
    blueprintId: report.blueprintId,
    displayName: report.displayName,
    status: "in-progress",
    buildTicksTotal: report.buildTicks,
    buildTicksRemaining: report.buildTicks,
    output: report.output,
    spentResources: report.requirements.map((entry) => ({
      resourceType: entry.resourceType,
      quantity: entry.required,
    })),
    startedAt: now,
    updatedAt: now,
  };
}

export function refundConstructionSpend(
  inventory: LocalInventoryItem[],
  spentResources: Array<{ resourceType: string; quantity: number }>,
): LocalInventoryItem[] {
  const refundByResource = new Map(spentResources.map((entry) => [entry.resourceType, entry.quantity]));

  return inventory.map((item) => {
    const refund = refundByResource.get(item.resourceType);
    if (refund === undefined) {
      return item;
    }

    return {
      ...item,
      quantity: item.quantity + refund,
      updatedAt: new Date().toISOString(),
    };
  });
}

export function advanceConstructions(
  constructions: LocalConstruction[],
  modules: ExistingModuleLike[],
  tickCount: number,
): {
  constructions: LocalConstruction[];
  completedModules: ConstructedModule[];
} {
  const now = new Date().toISOString();
  const remainingConstructions: LocalConstruction[] = [];
  const completedModules: ConstructedModule[] = [];

  for (const construction of constructions) {
    const nextTicksRemaining = construction.buildTicksRemaining - tickCount;

    if (nextTicksRemaining > 0) {
      remainingConstructions.push({
        ...construction,
        buildTicksRemaining: nextTicksRemaining,
        updatedAt: now,
      });
      continue;
    }

    completedModules.push(...createConstructedModules(construction, [...modules, ...completedModules], now));
  }

  return {
    constructions: remainingConstructions,
    completedModules,
  };
}

function createConstructedModules(
  construction: LocalConstruction,
  existingModules: ExistingModuleLike[],
  timestamp: string,
): ConstructedModule[] {
  if (construction.output.itemType !== "module") {
    return [];
  }

  const modules: ConstructedModule[] = [];
  const quantity = Math.max(1, construction.output.quantity);

  for (let count = 0; count < quantity; count += 1) {
    const moduleType = construction.output.moduleType;
    const id = `${moduleType}-${getNextModuleIndex(moduleType, [...existingModules, ...modules])}`;
    const defaults = getConstructedModuleDefaults(moduleType);

    modules.push({
      id,
      blueprintId: moduleType,
      displayName: defaults.displayName ?? stripBlueprintSuffix(construction.displayName),
      connectedTo: [],
      runtimeAttributes: defaults.runtimeAttributes,
      capabilities: defaults.capabilities,
      source: "constructed",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  return modules;
}

function getNextModuleIndex(moduleType: string, modules: ExistingModuleLike[]): number {
  const indexes = modules
    .filter((module) => module.blueprintId === moduleType || module.id.startsWith(`${moduleType}-`))
    .map((module) => {
      const match = module.id.match(new RegExp(`^${escapeRegExp(moduleType)}-(\\d+)$`));
      return match ? Number(match[1]) : 0;
    });

  return Math.max(0, ...indexes) + 1;
}

function getConstructedModuleDefaults(moduleType: string): {
  displayName?: string;
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
} {
  if (moduleType === "small-solar-array") {
    return {
      displayName: "Small Solar Array",
      runtimeAttributes: {
        status: "idle",
        condition: 100,
        powerGenerationKw: 12,
        sunlightIrradianceKwPerM2: 0.9,
        dustLoadPct: 0,
        powerDrawKw: {
          offline: 0,
          idle: 0,
          online: 0,
          active: 0,
          damaged: 0,
        },
      },
      capabilities: ["power-generation"],
    };
  }

  return {
    runtimeAttributes: {
      status: "idle",
      condition: 100,
    },
    capabilities: [],
  };
}

function stripBlueprintSuffix(displayName: string): string {
  return displayName.replace(/\s+Blueprint$/i, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readInventoryRequirements(
  inputs: Record<string, unknown>,
  inventory: LocalInventoryItem[],
): InventoryRequirement[] {
  return Object.entries(inputs)
    .filter(([, value]) => typeof value === "number" && Number.isFinite(value))
    .map(([resourceType, value]) => {
      const required = value as number;
      const available = inventory.find((item) => item.resourceType === resourceType)?.quantity ?? 0;

      return {
        resourceType,
        required,
        available,
        missing: Math.max(required - available, 0),
      };
    });
}

function readRequiredFacility(requiredFacility: Record<string, unknown> | undefined): {
  moduleType?: string;
  capability?: string;
} | null {
  if (!requiredFacility || typeof requiredFacility !== "object") {
    return null;
  }

  const moduleType =
    typeof requiredFacility.moduleType === "string" ? requiredFacility.moduleType : undefined;
  const capability =
    typeof requiredFacility.capability === "string" ? requiredFacility.capability : undefined;

  if (!moduleType && !capability) {
    return null;
  }

  return { moduleType, capability };
}

function matchesFacility(
  module: ModuleLike,
  requiredFacility: { moduleType?: string; capability?: string },
): boolean {
  if (requiredFacility.moduleType && module.blueprintId !== requiredFacility.moduleType) {
    return false;
  }

  if (requiredFacility.capability && !module.capabilities.includes(requiredFacility.capability)) {
    return false;
  }

  return true;
}

function formatRequiredFacility(requiredFacility: { moduleType?: string; capability?: string } | null): string {
  if (requiredFacility === null) {
    return "not specified by blueprint";
  }

  if (requiredFacility.moduleType && requiredFacility.capability) {
    return `${requiredFacility.moduleType} (${requiredFacility.capability})`;
  }

  return requiredFacility.moduleType ?? requiredFacility.capability ?? "not specified by blueprint";
}

function formatBlueprintOutput(output: Record<string, unknown>): string {
  const parsed = readBlueprintOutput(output);

  if (parsed.itemType === "module") {
    return `module ${parsed.moduleType} x${parsed.quantity}`;
  }

  return `${parsed.itemType} ${parsed.moduleType} x${parsed.quantity}`;
}

function readBlueprintOutput(output: Record<string, unknown>): {
  itemType: string;
  moduleType: string;
  quantity: number;
} {
  const itemType = typeof output.itemType === "string" ? output.itemType : "item";
  const moduleType = typeof output.moduleType === "string" ? output.moduleType : "unknown";
  const quantity = typeof output.quantity === "number" ? output.quantity : 1;

  return {
    itemType,
    moduleType,
    quantity,
  };
}

function formatYesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function isUsableModuleStatus(status: unknown): boolean {
  return typeof status === "string" && activeStatuses.has(status);
}
