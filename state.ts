export type StarterModuleInstance = {
  id: string;
  blueprintId: string;
  displayName: string;
  connectedTo: string[];
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
};

export type ProductionBlueprint = {
  id: string;
  blueprintId: string;
  displayName: string;
  description: string;
  status: string;
  output: Record<string, unknown>;
  inputs: Record<string, unknown>;
  requiredFacility?: Record<string, unknown>;
  buildTicks: number;
  prerequisites?: string[];
  repeatable: boolean;
};

export type LocalModule = {
  id: string;
  blueprintId?: string;
  sourceId?: string;
  displayName: string;
  connectedTo: string[];
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
  source: "starter" | "manual" | "constructed";
  createdAt: string;
  updatedAt: string;
};

export type LocalRegistration = {
  habitatId: string;
  starterModules: StarterModuleInstance[];
  blueprints: ProductionBlueprint[];
  displayName: string;
  habitatUuid: string;
  registeredAt: string;
  baseUrl: string;
};
