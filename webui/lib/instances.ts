/*
 * SPDX-FileCopyrightText: 2026 Sven Shi
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { normalizeEndpoint, type Instance } from "./auth-store";
import { WEBUI, tClient } from "./i18n";

export function changeAddress(instance: Instance, url: string): Instance {
  const config = instance.serverConfig;
  return {
    ...instance,
    serverConfig:
      normalizeEndpoint(config.url) === normalizeEndpoint(url)
        ? { ...config, url }
        : { url, requiresAuth: false, username: "", password: "" },
  };
}

// Probe without going through the active API client: a 401 here must never
// log the current instance out.
export async function probeInstance(
  { serverConfig: config }: Instance,
  signal: AbortSignal,
) {
  const url = normalizeEndpoint(config.url);
  if (!url) throw new Error(tClient(WEBUI.instances.invalid));
  const headers = new Headers({ Accept: "application/json" });
  if (config.requiresAuth)
    headers.set(
      "Authorization",
      "Basic " + btoa(config.username + ":" + config.password),
    );
  const response = await fetch(url.replace(/\/$/, "") + "/health", {
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const data = await response.json();
  if (typeof data?.version !== "string" || typeof data.status !== "string")
    throw new Error(tClient(WEBUI.storeErrors.connectionFailed));
  return data.version as string;
}
