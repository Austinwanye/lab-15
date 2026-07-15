import type { LocalModule, StarterModuleInstance } from "./state";

export function hydrateStarterModules(starterModules: StarterModuleInstance[]): LocalModule[] {
  const counts = new Map<string, number>();
  const now = new Date().toISOString();

  return starterModules.map((module) => {
    const nextIndex = (counts.get(module.blueprintId) ?? 0) + 1;
    counts.set(module.blueprintId, nextIndex);

    return {
      id: `${module.blueprintId}-${nextIndex}`,
      blueprintId: module.blueprintId,
      sourceId: module.id,
      displayName: module.displayName,
      connectedTo: [...module.connectedTo],
      runtimeAttributes: { ...module.runtimeAttributes },
      capabilities: [...module.capabilities],
      source: "starter",
      createdAt: now,
      updatedAt: now,
    };
  });
}
