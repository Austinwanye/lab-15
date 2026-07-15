import type {
  ApiErrorResponse,
  ConstructionDryRunResponse,
  CreateInventoryItemRequest,
  CreateConstructionRequest,
  CreateRegistrationResponse,
  CreateModuleRequest,
  CreateConstructionResponse,
  DeleteConstructionResponse,
  DeleteRegistrationResponse,
  GetInventoryItemResponse,
  GetModuleResponse,
  GetStatusResponse,
  ListInventoryResponse,
  ListConstructionsResponse,
  ListModulesResponse,
  MutateInventoryItemResponse,
  MutateModuleResponse,
  ScanResponse,
  UpdateInventoryItemRequest,
  UpdateModuleRequest,
} from "./habitat-api";
import type {
  BlueprintCatalogResponse,
  BlueprintResponse,
  ResourceCatalogResponse,
  SolarIrradianceResponse,
} from "./kepler-client";
import { loadProjectEnv } from "./project-env";

type JsonMethod = "GET" | "POST" | "PATCH" | "DELETE";

export class HabitatApiError extends Error {
  hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = "HabitatApiError";
    this.hint = hint;
  }
}

async function loadApiBaseUrl(projectRoot = process.cwd()): Promise<string> {
  const projectEnv = await loadProjectEnv(projectRoot);
  return (process.env.HABITAT_API_BASE_URL ?? projectEnv.HABITAT_API_BASE_URL ?? "http://localhost:8787").replace(
    /\/+$/,
    "",
  );
}

async function requestHabitatApi<T>(
  method: JsonMethod,
  pathname: string,
  body?: unknown,
  projectRoot = process.cwd(),
): Promise<T> {
  const baseUrl = await loadApiBaseUrl(projectRoot);
  const headers: Record<string, string> = {
    accept: "application/json",
  };

  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    throw await readHabitatApiError(response);
  }

  return (await response.json()) as T;
}

async function readHabitatApiError(response: Response): Promise<HabitatApiError> {
  try {
    const parsed = (await response.json()) as Partial<ApiErrorResponse>;
    if (parsed.error?.message) {
      return new HabitatApiError(parsed.error.message, parsed.error.hint);
    }
  } catch {
    // Fall back to a generic CLI-facing message below.
  }

  return new HabitatApiError(`Habitat API request failed with ${response.status}.`);
}

export async function registerHabitat(displayName: string, projectRoot = process.cwd()): Promise<CreateRegistrationResponse> {
  return requestHabitatApi<CreateRegistrationResponse>(
    "POST",
    "/registration",
    { displayName },
    projectRoot,
  );
}

export async function getHabitatStatus(projectRoot = process.cwd()): Promise<GetStatusResponse> {
  return requestHabitatApi<GetStatusResponse>("GET", "/status", undefined, projectRoot);
}

export async function unregisterHabitat(projectRoot = process.cwd()): Promise<DeleteRegistrationResponse> {
  return requestHabitatApi<DeleteRegistrationResponse>("DELETE", "/registration", undefined, projectRoot);
}

export async function getBlueprintCatalog(projectRoot = process.cwd()): Promise<BlueprintCatalogResponse> {
  return requestHabitatApi<BlueprintCatalogResponse>("GET", "/catalog/blueprints", undefined, projectRoot);
}

export async function getBlueprint(blueprintId: string, projectRoot = process.cwd()): Promise<BlueprintResponse> {
  return requestHabitatApi<BlueprintResponse>(
    "GET",
    `/catalog/blueprints/${encodeURIComponent(blueprintId)}`,
    undefined,
    projectRoot,
  );
}

export async function getResourceCatalog(projectRoot = process.cwd()): Promise<ResourceCatalogResponse> {
  return requestHabitatApi<ResourceCatalogResponse>("GET", "/catalog/resources", undefined, projectRoot);
}

export async function getSolarIrradiance(projectRoot = process.cwd()): Promise<SolarIrradianceResponse> {
  return requestHabitatApi<SolarIrradianceResponse>("GET", "/solar/irradiance", undefined, projectRoot);
}

export async function scanResources(
  request: { x: number; y: number; sensorStrength: number; radiusTiles: number },
  projectRoot = process.cwd(),
): Promise<ScanResponse> {
  const params = new URLSearchParams({
    x: String(request.x),
    y: String(request.y),
    sensorStrength: String(request.sensorStrength),
    radiusTiles: String(request.radiusTiles),
  });

  return requestHabitatApi<ScanResponse>("GET", `/scan?${params.toString()}`, undefined, projectRoot);
}

export async function listModules(projectRoot = process.cwd()): Promise<ListModulesResponse> {
  return requestHabitatApi<ListModulesResponse>("GET", "/modules", undefined, projectRoot);
}

export async function getModule(moduleId: string, projectRoot = process.cwd()): Promise<GetModuleResponse> {
  return requestHabitatApi<GetModuleResponse>("GET", `/modules/${encodeURIComponent(moduleId)}`, undefined, projectRoot);
}

export async function createModule(request: CreateModuleRequest, projectRoot = process.cwd()): Promise<MutateModuleResponse> {
  return requestHabitatApi<MutateModuleResponse>("POST", "/modules", request, projectRoot);
}

export async function updateModule(
  moduleId: string,
  request: UpdateModuleRequest,
  projectRoot = process.cwd(),
): Promise<MutateModuleResponse> {
  return requestHabitatApi<MutateModuleResponse>(
    "PATCH",
    `/modules/${encodeURIComponent(moduleId)}`,
    request,
    projectRoot,
  );
}

export async function deleteModule(moduleId: string, projectRoot = process.cwd()): Promise<MutateModuleResponse> {
  return requestHabitatApi<MutateModuleResponse>("DELETE", `/modules/${encodeURIComponent(moduleId)}`, undefined, projectRoot);
}

export async function listInventory(projectRoot = process.cwd()): Promise<ListInventoryResponse> {
  return requestHabitatApi<ListInventoryResponse>("GET", "/inventory", undefined, projectRoot);
}

export async function getInventoryItem(resourceType: string, projectRoot = process.cwd()): Promise<GetInventoryItemResponse> {
  return requestHabitatApi<GetInventoryItemResponse>(
    "GET",
    `/inventory/${encodeURIComponent(resourceType)}`,
    undefined,
    projectRoot,
  );
}

export async function createInventoryItemViaApi(
  request: CreateInventoryItemRequest,
  projectRoot = process.cwd(),
): Promise<MutateInventoryItemResponse> {
  return requestHabitatApi<MutateInventoryItemResponse>("POST", "/inventory", request, projectRoot);
}

export async function updateInventoryItemViaApi(
  resourceType: string,
  request: UpdateInventoryItemRequest,
  projectRoot = process.cwd(),
): Promise<MutateInventoryItemResponse> {
  return requestHabitatApi<MutateInventoryItemResponse>(
    "PATCH",
    `/inventory/${encodeURIComponent(resourceType)}`,
    request,
    projectRoot,
  );
}

export async function deleteInventoryItem(resourceType: string, projectRoot = process.cwd()): Promise<MutateInventoryItemResponse> {
  return requestHabitatApi<MutateInventoryItemResponse>(
    "DELETE",
    `/inventory/${encodeURIComponent(resourceType)}`,
    undefined,
    projectRoot,
  );
}

export async function dryRunConstruction(
  request: CreateConstructionRequest,
  projectRoot = process.cwd(),
): Promise<ConstructionDryRunResponse> {
  return requestHabitatApi<ConstructionDryRunResponse>("POST", "/construction/dry-run", request, projectRoot);
}

export async function createConstruction(
  request: CreateConstructionRequest,
  projectRoot = process.cwd(),
): Promise<CreateConstructionResponse> {
  return requestHabitatApi<CreateConstructionResponse>("POST", "/construction", request, projectRoot);
}

export async function listConstructions(projectRoot = process.cwd()): Promise<ListConstructionsResponse> {
  return requestHabitatApi<ListConstructionsResponse>("GET", "/construction", undefined, projectRoot);
}

export async function cancelConstruction(
  facilityModuleId: string,
  projectRoot = process.cwd(),
): Promise<DeleteConstructionResponse> {
  return requestHabitatApi<DeleteConstructionResponse>(
    "DELETE",
    `/construction/${encodeURIComponent(facilityModuleId)}`,
    undefined,
    projectRoot,
  );
}
