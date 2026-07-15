type ServerEnvironment = Record<string, string | undefined>;

export type HabitatServerConfig = {
  host: string;
  port: number;
};

export function resolveServerConfig(environment: ServerEnvironment): HabitatServerConfig {
  const host = environment.HABITAT_API_HOST?.trim() || "0.0.0.0";
  const portValue = environment.HABITAT_API_PORT?.trim() || "8787";
  const port = Number(portValue);

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid HABITAT_API_PORT: "${portValue}".`);
  }

  return {
    host,
    port,
  };
}
