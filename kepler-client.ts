import type { ProductionBlueprint, StarterModuleInstance } from "./state";
import { loadProjectEnv } from "./project-env";
import { logKepler } from "./server-logging";

export type HabitatRegistrationResponse = {
  habitatId: string;
  starterModules: StarterModuleInstance[];
  blueprints: ProductionBlueprint[];
};

export type Habitat = {
  id: string;
  habitatSlug: string;
  displayName: string;
  catalogVersion: string;
  status: string;
  lastSeenAt?: string | null;
};

export type HabitatResponse = {
  habitat: Habitat;
};

export type IndustryResource = {
  id: string;
  resourceType: string;
  displayName: string;
  kind: string;
  rarity: string;
  description?: string;
  unit?: string;
};

export type BlueprintCatalogResponse = {
  catalogVersion: string;
  blueprints: ProductionBlueprint[];
};

export type BlueprintResponse = {
  blueprint: ProductionBlueprint;
};

export type ResourceCatalogResponse = {
  catalogVersion: string;
  resources: IndustryResource[];
};

export type SolarIrradianceResponse = {
  solarIrradiance: {
    wPerM2: number;
    condition: "clear" | "dust" | "storm" | "night";
  };
};

export type WorldScanProbability = {
  resourceType: string | null;
  probabilityPct: number;
};

export type WorldScanQuantityEstimate = {
  resourceType: string;
  unit: "kg";
  estimatedKg: number;
  minimumKg: number;
  maximumKg: number;
  exact: boolean;
};

export type WorldScanTile = {
  x: number;
  y: number;
  terrain: string;
  distanceTiles: number;
  probabilities: WorldScanProbability[];
  topCandidate: WorldScanProbability;
  quantityEstimate: WorldScanQuantityEstimate | null;
};

export type WorldScanResponse = {
  scan: {
    modelVersion: string;
    origin: {
      x: number;
      y: number;
    };
    sensorStrength: number;
    radiusTiles: number;
    tiles: WorldScanTile[];
  };
};

export type KeplerConfig = {
  baseUrl: string;
  token: string;
};

export async function loadKeplerConfig(projectRoot = process.cwd()): Promise<KeplerConfig> {
  const projectEnv = await loadProjectEnv(projectRoot);
  const env = {
    ...process.env,
    ...projectEnv,
  };
  const baseUrl =
    env.KEPLER_BASE_URL ??
    env.KEPLER_WORLD_BASE_URL ??
    env.PLANET_SERVER_PUBLIC_BASE_URL ??
    "https://planet.turingguild.com";
  const token = env.KEPLER_PLANET_TOKEN ?? env.KEPLER_WORLD_TOKEN ?? env.PLANET_TOKEN;

  if (!token) {
    throw new Error("Kepler token is missing. Set KEPLER_PLANET_TOKEN in .env.");
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    token,
  };
}

export async function requestKepler<T>(
  config: KeplerConfig,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.token}`,
  };

  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const response = await fetch(`${config.baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  logKepler(method, pathname, response.status);

  if (!response.ok) {
    const message = await readKeplerErrorMessage(response);
    throw new Error(message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

async function readKeplerErrorMessage(response: Response): Promise<string> {
  try {
    const parsed = (await response.json()) as { error?: { message?: string }; message?: string };
    return parsed.error?.message ?? parsed.message ?? `Kepler request failed with ${response.status}.`;
  } catch {
    return `Kepler request failed with ${response.status}.`;
  }
}
