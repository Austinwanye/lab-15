export type SolarIrradiance = {
  wPerM2: number;
  condition: "clear" | "dust" | "storm" | "night";
};

type ModuleLike = {
  id: string;
  blueprintId?: string;
  runtimeAttributes: Record<string, unknown>;
  capabilities: string[];
  updatedAt: string;
};

export type SolarChargingResult<TModule extends ModuleLike> = {
  modules: TModule[];
  generatedKwh: number;
  statusMessage: string;
};

const solarEfficiency = 0.5;

export function applySolarCharging<TModule extends ModuleLike>(
  modules: TModule[],
  solarIrradiance: SolarIrradiance,
  tickCount: number,
): SolarChargingResult<TModule> {
  const timestamp = new Date().toISOString();
  const modulesWithTelemetry = modules.map((module) =>
    isSolarModule(module)
      ? ({
          ...module,
          runtimeAttributes: {
            ...module.runtimeAttributes,
            sunlightIrradianceKwPerM2: solarIrradiance.wPerM2 / 1000,
          },
          updatedAt: timestamp,
        } as TModule)
      : module,
  );

  const onlineSolarModules = modulesWithTelemetry.filter(isOnlineSolarModule);
  if (onlineSolarModules.length === 0) {
    return {
      modules: modulesWithTelemetry,
      generatedKwh: 0,
      statusMessage: "Solar Status: no online solar modules.",
    };
  }

  const chargeableBatteries = modulesWithTelemetry.filter(isChargeableBattery);
  if (chargeableBatteries.length === 0) {
    return {
      modules: modulesWithTelemetry,
      generatedKwh: 0,
      statusMessage: "Solar Status: no chargeable batteries.",
    };
  }

  const solarMultiplier = solarIrradiance.wPerM2 / 900;
  if (solarMultiplier <= 0) {
    return {
      modules: modulesWithTelemetry,
      generatedKwh: 0,
      statusMessage: "Solar Status: no usable sunlight.",
    };
  }

  const totalPowerGenerationKw = onlineSolarModules.reduce(
    (sum, module) => sum + getPowerGenerationKw(module),
    0,
  );
  const generatedKwhPerTick = (totalPowerGenerationKw * solarMultiplier * solarEfficiency) / 3600;
  const potentialGeneratedKwh = generatedKwhPerTick * tickCount;

  if (potentialGeneratedKwh <= 0) {
    return {
      modules: modulesWithTelemetry,
      generatedKwh: 0,
      statusMessage: "Solar Status: no usable sunlight.",
    };
  }

  let remainingGeneratedKwh = potentialGeneratedKwh;
  const nextModules = modulesWithTelemetry.map((module) => {
    if (!chargeableBatteries.some((battery) => battery.id === module.id) || remainingGeneratedKwh <= 0) {
      return module;
    }

    const currentEnergyKwh = getCurrentEnergyKwh(module);
    const energyStorageKwh = getEnergyStorageKwh(module);
    if (currentEnergyKwh === null || energyStorageKwh === null) {
      return module;
    }

    const appliedChargeKwh = Math.min(energyStorageKwh - currentEnergyKwh, remainingGeneratedKwh);
    remainingGeneratedKwh -= appliedChargeKwh;

    return {
      ...module,
      runtimeAttributes: {
        ...module.runtimeAttributes,
        currentEnergyKwh: currentEnergyKwh + appliedChargeKwh,
      },
      updatedAt: timestamp,
    };
  });

  return {
    modules: nextModules,
    generatedKwh: potentialGeneratedKwh - remainingGeneratedKwh,
    statusMessage: `Solar Status: ${solarIrradiance.condition}.`,
  };
}

function getModuleStatus(module: ModuleLike): string {
  const status = module.runtimeAttributes.status;
  return typeof status === "string" ? status : "unknown";
}

function getCurrentEnergyKwh(module: ModuleLike): number | null {
  const currentEnergy = module.runtimeAttributes.currentEnergyKwh;
  return typeof currentEnergy === "number" ? currentEnergy : null;
}

function getEnergyStorageKwh(module: ModuleLike): number | null {
  const energyStorage = module.runtimeAttributes.energyStorageKwh;
  return typeof energyStorage === "number" ? energyStorage : null;
}

function getPowerGenerationKw(module: ModuleLike): number {
  const powerGeneration = module.runtimeAttributes.powerGenerationKw;
  return typeof powerGeneration === "number" ? powerGeneration : 0;
}

function isSolarModule(module: ModuleLike): boolean {
  return module.blueprintId === "small-solar-array" || module.capabilities.includes("power-generation");
}

function isOnlineSolarModule(module: ModuleLike): boolean {
  return isSolarModule(module) && getModuleStatus(module) !== "offline" && getPowerGenerationKw(module) > 0;
}

function isChargeableBattery(module: ModuleLike): boolean {
  if (getModuleStatus(module) === "offline") {
    return false;
  }

  const currentEnergyKwh = getCurrentEnergyKwh(module);
  const energyStorageKwh = getEnergyStorageKwh(module);
  if (currentEnergyKwh === null || energyStorageKwh === null) {
    return false;
  }

  return currentEnergyKwh < energyStorageKwh;
}
