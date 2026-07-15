import type { ScanResponse } from "./habitat-api";
import type { WorldScanProbability, WorldScanQuantityEstimate, WorldScanTile } from "./kepler-client";

export type ScanCommandOptions = {
  x: string;
  y: string;
  strength: string;
  radius?: string;
  json?: boolean;
};

export type ParsedScanOptions = {
  x: number;
  y: number;
  sensorStrength: number;
  radiusTiles: number;
  json: boolean;
};

export function parseScanOptions(options: ScanCommandOptions): ParsedScanOptions {
  const x = parseIntegerOption(options.x, "x coordinate");
  const y = parseIntegerOption(options.y, "y coordinate");
  const sensorStrength = parseIntegerOption(options.strength, "sensor strength");
  const radiusTiles = parseIntegerOption(options.radius ?? "0", "radius");

  if (sensorStrength < 0 || sensorStrength > 100) {
    throw new Error(`Invalid sensor strength: ${sensorStrength}. Expected an integer from 0 through 100.`);
  }

  if (radiusTiles < 0 || radiusTiles > 5) {
    throw new Error(`Invalid radius: ${radiusTiles}. Expected an integer from 0 through 5.`);
  }

  return {
    x,
    y,
    sensorStrength,
    radiusTiles,
    json: options.json === true,
  };
}

function parseIntegerOption(value: string, label: string): number {
  const parsed = Number(value);

  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid ${label}: ${value}. Expected an integer.`);
  }

  return parsed;
}

export function formatScanResponse(response: ScanResponse): string {
  const { scan } = response;
  const lines = [
    `Position: ${scan.origin.x},${scan.origin.y}`,
    `Sensor Strength: ${scan.sensorStrength}`,
    `Radius: ${scan.radiusTiles}`,
  ];

  if (scan.radiusTiles === 0 && scan.tiles.length === 1) {
    lines.push(...formatSingleTileScan(scan.tiles[0]));
    return `${lines.join("\n")}\n`;
  }

  lines.push(...formatScanSummary(scan.tiles));
  return `${lines.join("\n")}\n`;
}

function formatSingleTileScan(tile: WorldScanTile): string[] {
  const probabilityRows = tile.probabilities.map((probability) => ({
    resource: formatResourceType(probability.resourceType),
    probability: `${formatNumber(probability.probabilityPct)}%`,
  }));
  const resourceWidth = Math.max("Resource".length, ...probabilityRows.map((row) => row.resource.length));
  const probabilityWidth = Math.max("Probability".length, ...probabilityRows.map((row) => row.probability.length));
  const totalProbability = tile.probabilities.reduce((sum, probability) => sum + probability.probabilityPct, 0);
  const lines = [
    `Tile: ${tile.x},${tile.y}`,
    `Terrain: ${tile.terrain}`,
    `Distance: ${formatNumber(tile.distanceTiles)}`,
    `${"Resource".padEnd(resourceWidth)}  ${"Probability".padEnd(probabilityWidth)}`,
  ];

  for (const row of probabilityRows) {
    lines.push(`${row.resource.padEnd(resourceWidth)}  ${row.probability.padEnd(probabilityWidth)}`);
  }

  lines.push(`Total Probability: ${formatNumber(totalProbability)}%`);
  lines.push(
    `Most Likely: ${formatResourceType(tile.topCandidate.resourceType)} (${formatNumber(tile.topCandidate.probabilityPct)}%)`,
  );
  lines.push(`Estimated Quantity: ${formatQuantityEstimate(tile.quantityEstimate, true)}`);

  return lines;
}

function formatScanSummary(tiles: WorldScanTile[]): string[] {
  const rows = tiles.map((tile) => ({
    x: String(tile.x),
    y: String(tile.y),
    distance: formatNumber(tile.distanceTiles),
    terrain: tile.terrain,
    candidate: formatResourceType(tile.topCandidate.resourceType),
    confidence: `${formatNumber(tile.topCandidate.probabilityPct)}%`,
    quantity: formatQuantityEstimate(tile.quantityEstimate, false),
  }));
  const widths = {
    x: Math.max("X".length, ...rows.map((row) => row.x.length)),
    y: Math.max("Y".length, ...rows.map((row) => row.y.length)),
    distance: Math.max("Distance".length, ...rows.map((row) => row.distance.length)),
    terrain: Math.max("Terrain".length, ...rows.map((row) => row.terrain.length)),
    candidate: Math.max("Top Candidate".length, ...rows.map((row) => row.candidate.length)),
    confidence: Math.max("Confidence".length, ...rows.map((row) => row.confidence.length)),
    quantity: Math.max("Estimated Quantity".length, ...rows.map((row) => row.quantity.length)),
  };
  const lines = [
    `${"X".padEnd(widths.x)}  ${"Y".padEnd(widths.y)}  ${"Distance".padEnd(widths.distance)}  ${"Terrain".padEnd(widths.terrain)}  ${"Top Candidate".padEnd(widths.candidate)}  ${"Confidence".padEnd(widths.confidence)}  ${"Estimated Quantity".padEnd(widths.quantity)}`,
  ];

  for (const row of rows) {
    lines.push(
      `${row.x.padEnd(widths.x)}  ${row.y.padEnd(widths.y)}  ${row.distance.padEnd(widths.distance)}  ${row.terrain.padEnd(widths.terrain)}  ${row.candidate.padEnd(widths.candidate)}  ${row.confidence.padEnd(widths.confidence)}  ${row.quantity.padEnd(widths.quantity)}`,
    );
  }

  return lines;
}

function formatResourceType(resourceType: WorldScanProbability["resourceType"]): string {
  return resourceType ?? "none";
}

function formatQuantityEstimate(estimate: WorldScanQuantityEstimate | null, includeExactLabel: boolean): string {
  if (!estimate) {
    return "-";
  }

  const detail = includeExactLabel ? `, ${estimate.exact ? "exact" : "estimated"}` : "";
  return `${estimate.estimatedKg} ${estimate.unit} (${estimate.minimumKg}-${estimate.maximumKg}${detail})`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}
