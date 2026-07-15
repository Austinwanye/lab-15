import type { LocalInventoryItem } from "./inventory";
import type { LocalConstruction } from "./construction-state";
import type { LocalModule } from "./state";
import type { BlueprintResponse } from "./kepler-client";
import type { WorldScanResponse } from "./kepler-client";

export type RegistrationSummary = {
  habitatUuid: string;
  habitatId: string;
  displayName: string;
};

export type RegistrationStatus = RegistrationSummary & {
  registeredAt: string;
};

export type GetRegistrationResponse = {
  registration: RegistrationSummary | null;
};

export type CreateRegistrationRequest = {
  displayName: string;
};

export type CreateRegistrationResponse = {
  registration: RegistrationSummary;
};

export type RemoteHabitatStatus = {
  habitatSlug: string;
  catalogVersion: string;
  status: string;
  lastSeenAt?: string | null;
};

export type GetStatusResponse = {
  registration: RegistrationStatus;
  moduleCount: number;
  server:
    | {
        available: true;
        habitat: RemoteHabitatStatus;
      }
    | {
        available: false;
        message: string;
      };
};

export type DeleteRegistrationResponse = {
  registration: RegistrationSummary;
};

export type ApiErrorResponse = {
  error: {
    message: string;
    hint?: string;
  };
};

export type ListModulesResponse = {
  modules: LocalModule[];
};

export type GetModuleResponse = {
  module: LocalModule;
};

export type CreateModuleRequest = {
  id: string;
  displayName: string;
  blueprintId?: string;
  status?: string;
  condition?: number;
};

export type UpdateModuleRequest = {
  displayName?: string;
  status?: string;
  condition?: number;
};

export type MutateModuleResponse = {
  module: LocalModule;
};

export type ListInventoryResponse = {
  items: LocalInventoryItem[];
};

export type GetInventoryItemResponse = {
  item: LocalInventoryItem;
};

export type CreateInventoryItemRequest = {
  resourceType: string;
  displayName: string;
  unit: string;
  quantity: number;
  catalogResourceId?: string;
  kind?: string;
  rarity?: string;
  source?: string;
};

export type UpdateInventoryItemRequest = {
  displayName?: string;
  unit?: string;
  quantity?: number;
  catalogResourceId?: string;
  kind?: string;
  rarity?: string;
  source?: string;
};

export type MutateInventoryItemResponse = {
  item: LocalInventoryItem;
};

export type ConstructionDryRunResponse = {
  blueprint: BlueprintResponse["blueprint"];
  report: {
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
    requirements: Array<{
      resourceType: string;
      required: number;
      available: number;
      missing: number;
    }>;
    outputLabel: string;
    output: {
      itemType: string;
      moduleType: string;
      quantity: number;
    };
    canStart: boolean;
  };
};

export type CreateConstructionRequest = {
  blueprintId: string;
};

export type CreateConstructionResponse = {
  construction: LocalConstruction;
  report: ConstructionDryRunResponse["report"];
};

export type ListConstructionsResponse = {
  constructions: LocalConstruction[];
};

export type DeleteConstructionResponse = {
  construction: LocalConstruction;
};

export type ScanRequest = {
  x: number;
  y: number;
  sensorStrength: number;
  radiusTiles: number;
};

export type ScanResponse = WorldScanResponse;
