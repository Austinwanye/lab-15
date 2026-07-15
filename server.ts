#!/usr/bin/env bun

import path from "node:path";
import { createHabitatApi } from "./server-app";
import { resolveServerConfig } from "./server-config";

const { host, port } = resolveServerConfig(process.env);
const databasePath = path.join(process.cwd(), "habitat.sqlite");
const app = createHabitatApi({ databasePath });

console.log(`Habitat API listening on http://${host}:${port}`);

Bun.serve({
  hostname: host,
  port,
  fetch: app.fetch,
});
