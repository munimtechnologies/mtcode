import { useEffect, useRef, useState } from "react";
import { locateDevice } from "../../artwork/deviceLocation";
import { setSkyLocation, useLocalSky, type SkyLocation } from "../../artwork/localSky";
import { Button } from "../ui/button";

async function searchCities(name: string, signal: AbortSignal): Promise<SkyLocation[]> {
  const response = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: "5", language: "en", format: "json" })}`,
    { signal, credentials: "omit", referrerPolicy: "no-referrer" },
  );
  if (!response.ok) throw new Error("Search unavailable");
  const data = (await response.json()) as {
    results?: {
      latitude: number;
      longitude: number;
      name: string;
      admin1?: string;
      country?: string;
    }[];
  };
  return (data.results ?? [])
    .filter(
      (place) =>
        Number.isFinite(place.latitude) &&
        Number.isFinite(place.longitude) &&
        typeof place.name === "string",
    )
    .map((place) => ({
      latitude: place.latitude,
      longitude: place.longitude,
      name: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    }));
}

export function LocalSkySettings() {
  const sky = useLocalSky(true);
  const [city, setCity] = useState("");
  const [results, setResults] = useState<SkyLocation[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);

  const search = async () => {
    if (city.trim().length < 2 || busy) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    setBusy(true);
    setMessage(null);
    setResults([]);
    try {
      const places = await searchCities(city.trim(), controller.signal);
      if (mounted.current) {
        setResults(places);
        if (!places.length) setMessage("No cities found. Try a nearby city.");
      }
    } catch {
      if (mounted.current) setMessage("City search is unavailable. Try again shortly.");
    }
    clearTimeout(timeout);
    if (mounted.current) setBusy(false);
  };

  const locate = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const place = await locateDevice({ interactive: true, signal: controller.signal });
    if (!mounted.current) return;
    setBusy(false);
    if (place === null) {
      setMessage("Could not work out where you are. Search for your city instead.");
      return;
    }
    setSkyLocation({ ...place, followDevice: true, locatedAt: Date.now() });
    setResults([]);
  };

  return (
    <div className="w-full max-w-sm space-y-2 text-left text-xs">
      <p className="text-muted-foreground">
        Use a city or this device’s location — and if the device will not say, its network address
        is looked up instead. Your location is checked again every hour, so the sky follows you; a
        city you pick stays put. Approximate coordinates are sent to Open-Meteo for weather (MET
        Norway, then wttr.in, if it does not answer), and saved only on this device.
      </p>
      <div className="flex gap-2">
        <input
          aria-label="City for sidebar artwork"
          placeholder="Search for a city"
          value={city}
          onChange={(event) => setCity(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void search();
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5"
        />
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || city.trim().length < 2}
          onClick={() => void search()}
        >
          Search
        </Button>
      </div>
      {results.map((place) => (
        <Button
          key={`${place.latitude},${place.longitude}`}
          type="button"
          size="xs"
          variant="ghost"
          className="h-auto w-full justify-start whitespace-normal text-left"
          onClick={() => {
            setSkyLocation({ ...place, followDevice: false });
            setResults([]);
            setMessage(null);
          }}
        >
          {place.name}
        </Button>
      ))}
      <div className="flex gap-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => void locate()}
        >
          {busy ? "Locating / searching…" : "Use my location"}
        </Button>
        {sky.location ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              setSkyLocation(null);
              setMessage(null);
            }}
          >
            Clear location
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-muted-foreground">
        {message ??
          `${sky.location ? `${sky.location.name}${sky.location.followDevice ? " (follows this device)" : ""}. ` : ""}${sky.status}`}
      </p>
      <a
        href={sky.source?.site ?? "https://open-meteo.com/"}
        target="_blank"
        rel="noreferrer"
        className="text-muted-foreground underline"
      >
        Weather data by {sky.source?.name ?? "Open-Meteo"}
      </a>
    </div>
  );
}
