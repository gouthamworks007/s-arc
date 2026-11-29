export interface ResolvedLocation {
  lat: number;
  lng: number;
  name: string;
  displayName: string;
  accuracy?: number;
  source: "gps" | "network-gps" | "ip";
  permissionDenied?: boolean;
  fallbackReason?: string;
}

function getCurrentPositionAsync(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function reverseGeocode(lat: number, lng: number): Promise<{ name: string; displayName: string }> {
  const fallbackName = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  try {
    const res = await fetch(`/api/geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.name) {
        return {
          name: String(data.name),
          displayName: String(data.displayName || data.name),
        };
      }
    }
  } catch {
    // Fall back to coordinate label
  }
  return { name: fallbackName, displayName: `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}` };
}

async function fetchIpFallback(permissionDenied: boolean, fallbackReason: string): Promise<ResolvedLocation> {
  const res = await fetch("/api/geolocation");
  if (!res.ok) {
    throw new Error("Unable to detect location. Please search for your locality manually.");
  }
  const data = await res.json();
  const lat = Number(data?.latitude ?? data?.lat);
  const lng = Number(data?.longitude ?? data?.lng);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    throw new Error("Approximate network location unavailable. Please search for your locality.");
  }
  const city = String(data.city || "Ernakulam");
  const region = String(data.region || "Kerala");
  const country = String(data.country || "India");
  const name = region && region !== city ? `${city}, ${region}` : city;
  const displayName = country && country !== region ? `${name}, ${country}` : name;

  return {
    lat,
    lng,
    name,
    displayName,
    source: "ip",
    permissionDenied,
    fallbackReason,
  };
}

/**
 * Formats a concise human-readable status message describing how the user's location was resolved.
 */
export function formatLocationNotice(loc: ResolvedLocation): string {
  if (loc.source === "ip") {
    return loc.permissionDenied
      ? `Location permission denied — showing approximate network area (${loc.name})`
      : `GPS unavailable — showing approximate network area (${loc.name})`;
  }
  if (loc.source === "network-gps") {
    return `Network location detected (${loc.name})`;
  }
  return loc.accuracy
    ? `Exact GPS location (~${Math.round(loc.accuracy)}m): ${loc.name}`
    : `Located: ${loc.name}`;
}

/**
 * Resolves the user's current location with high-accuracy GPS, automatic low-accuracy
 * network/Wi-Fi retry on desktop/indoor timeouts, and Cloudflare edge IP fallback.
 */
export async function resolveBrowserLocation(): Promise<ResolvedLocation> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return fetchIpFallback(false, "Browser geolocation is unsupported");
  }

  let permissionDenied = false;
  let fallbackReason = "Device GPS unavailable";

  try {
    const pos = await getCurrentPositionAsync({
      enableHighAccuracy: true,
      timeout: 5500,
      maximumAge: 60000,
    });
    const { latitude: lat, longitude: lng, accuracy } = pos.coords;
    const { name, displayName } = await reverseGeocode(lat, lng);
    return { lat, lng, name, displayName, accuracy, source: "gps" };
  } catch (err: unknown) {
    const code = typeof err === "object" && err !== null && "code" in err ? Number((err as { code: unknown }).code) : 0;
    if (code === 1) {
      permissionDenied = true;
      fallbackReason = "Location permission was denied";
    } else {
      fallbackReason = code === 3 ? "High-accuracy GPS timed out" : "High-accuracy GPS unavailable";
      try {
        const pos = await getCurrentPositionAsync({
          enableHighAccuracy: false,
          timeout: 6000,
          maximumAge: 300000,
        });
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        const { name, displayName } = await reverseGeocode(lat, lng);
        return { lat, lng, name, displayName, accuracy, source: "network-gps" };
      } catch (retryErr: unknown) {
        const retryCode =
          typeof retryErr === "object" && retryErr !== null && "code" in retryErr
            ? Number((retryErr as { code: unknown }).code)
            : 0;
        if (retryCode === 1) {
          permissionDenied = true;
          fallbackReason = "Location permission was denied";
        } else if (retryCode === 3) {
          fallbackReason = "Location request timed out";
        }
      }
    }
  }

  return fetchIpFallback(permissionDenied, fallbackReason);
}
