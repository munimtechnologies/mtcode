import type { SkyLocation } from "./localSky";

type Place = Pick<SkyLocation, "latitude" | "longitude" | "name">;

/** Coordinates from a provider's payload, or null when it did not supply any. */
function toPlace(
  latitude: unknown,
  longitude: unknown,
  parts: ReadonlyArray<unknown>,
): Place | null {
  const lat = typeof latitude === "string" ? Number(latitude) : latitude;
  const lon = typeof longitude === "string" ? Number(longitude) : longitude;
  if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (typeof lon !== "number" || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
  const name = parts.find(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return { latitude: lat, longitude: lon, name: name?.trim() ?? "Approximate location" };
}

/** Keyless, CORS-enabled IP geolocation, in the order they are tried. */
export const NETWORK_LOCATION_PROVIDERS: ReadonlyArray<{
  readonly url: string;
  readonly parse: (body: unknown) => Place | null;
}> = [
  {
    url: "https://ipwho.is/",
    parse: (body) => {
      const data = body as {
        latitude?: unknown;
        longitude?: unknown;
        city?: unknown;
        region?: unknown;
        country?: unknown;
        success?: unknown;
      };
      if (data?.success === false) return null;
      return toPlace(data?.latitude, data?.longitude, [data?.city, data?.region, data?.country]);
    },
  },
  {
    url: "https://get.geojs.io/v1/ip/geo.json",
    parse: (body) => {
      const data = body as {
        latitude?: unknown;
        longitude?: unknown;
        city?: unknown;
        region?: unknown;
        country?: unknown;
      };
      return toPlace(data?.latitude, data?.longitude, [data?.city, data?.region, data?.country]);
    },
  },
  {
    url: "https://ipinfo.io/json",
    parse: (body) => {
      const data = body as { loc?: unknown; city?: unknown; region?: unknown; country?: unknown };
      const [latitude, longitude] = typeof data?.loc === "string" ? data.loc.split(",") : [];
      return toPlace(latitude, longitude, [data?.city, data?.region, data?.country]);
    },
  },
];

/**
 * City-level location from the IP address, when the device will not say.
 * Several providers in turn: free tiers rate-limit per address and a single
 * one goes silent without warning.
 */
async function locateByNetwork(signal: AbortSignal): Promise<Place | null> {
  for (const provider of NETWORK_LOCATION_PROVIDERS) {
    if (signal.aborted) return null;
    try {
      const response = await fetch(provider.url, {
        signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      // A rate-limited provider answers 429 with a JSON body, so status is
      // what separates "no answer" from "an answer with no coordinates".
      if (!response.ok) continue;
      const place = provider.parse(await response.json());
      if (place !== null) return place;
    } catch {
      // Network error or malformed body: try the next provider.
    }
  }
  return null;
}

/**
 * Whether asking the device's location service could show a permission
 * prompt. A background recheck must never pop one up, so anything short of
 * an existing grant counts as "would prompt".
 */
async function deviceLocationWouldPrompt(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    return status?.state !== "granted";
  } catch {
    return true;
  }
}

function locateByDevice(): Promise<Place | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          name: "Current location",
        }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30 * 60_000 },
    );
  });
}

/**
 * The device's own location service first, then its network address (Linux,
 * location services off, a dismissed prompt). The non-interactive recheck asks
 * the device only when permission is already granted, so it never prompts.
 */
export async function locateDevice(options: {
  readonly interactive: boolean;
  readonly signal?: AbortSignal;
}): Promise<Place | null> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel);
  const timeout = setTimeout(cancel, 25_000);
  try {
    const askDevice = options.interactive || !(await deviceLocationWouldPrompt());
    const fromDevice = askDevice ? await locateByDevice() : null;
    if (controller.signal.aborted) return null;
    return fromDevice ?? (await locateByNetwork(controller.signal));
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", cancel);
  }
}
