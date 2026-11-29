"use client";

import React, { useState, useEffect, useRef } from "react";
import { Search, MapPin, Loader2, X, Navigation } from "lucide-react";

interface LocationResult {
  placeId: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
}

interface LocationSearchBarProps {
  onSelectLocation: (lat: number, lng: number, displayName: string) => void;
  className?: string;
}

// All 14 Districts of Kerala with administrative headquarters coordinates
const KERALA_DISTRICTS = [
  { name: "Ernakulam", lat: 9.9816, lng: 76.2999 },
  { name: "Thiruvananthapuram", lat: 8.5241, lng: 76.9366 },
  { name: "Kozhikode", lat: 11.2588, lng: 75.7804 },
  { name: "Thrissur", lat: 10.5276, lng: 76.2144 },
  { name: "Kottayam", lat: 9.5916, lng: 76.5222 },
  { name: "Kannur", lat: 11.8745, lng: 75.3704 },
  { name: "Alappuzha", lat: 9.4981, lng: 76.3388 },
  { name: "Kollam", lat: 8.8932, lng: 76.6141 },
  { name: "Palakkad", lat: 10.7867, lng: 76.6548 },
  { name: "Malappuram", lat: 11.0510, lng: 76.0711 },
  { name: "Wayanad", lat: 11.6103, lng: 76.0827 },
  { name: "Idukki", lat: 9.8500, lng: 76.9667 },
  { name: "Pathanamthitta", lat: 9.2648, lng: 76.7870 },
  { name: "Kasaragod", lat: 12.4996, lng: 74.9869 },
];

export default function LocationSearchBar({
  onSelectLocation,
  className = "",
}: LocationSearchBarProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LocationResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const fallbackIpLocate = async () => {
    try {
      const res = await fetch("/api/geolocation");
      if (res.ok) {
        const data = await res.json();
        if (data.latitude && data.longitude) {
          const name = data.city ? `${data.city}, ${data.region || "Kerala"}` : "Regional Location";
          setQuery(name);
          onSelectLocation(data.latitude, data.longitude, name);
          return;
        }
      }
    } catch (e) {}
  };

  const handleLocateMe = () => {
    setLocating(true);

    const onGeoSuccess = async (pos: GeolocationPosition) => {
      setLocating(false);
      const { latitude, longitude } = pos.coords;

      // Reverse geocode to find real locality name
      try {
        const res = await fetch(`/api/geocode?lat=${latitude}&lng=${longitude}`);
        if (res.ok) {
          const data = await res.json();
          const placeName = data.name || "Your Location";
          setQuery(placeName);
          onSelectLocation(latitude, longitude, data.displayName || placeName);
          return;
        }
      } catch (err) {}

      setQuery("Your Location");
      onSelectLocation(latitude, longitude, "Your Location");
    };

    const onGeoError = async () => {
      await fallbackIpLocate();
      setLocating(false);
    };

    try {
      if (!navigator.geolocation) {
        fallbackIpLocate();
        setLocating(false);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        onGeoSuccess,
        onGeoError,
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
    } catch (e) {
      fallbackIpLocate();
      setLocating(false);
    }
  };

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearch = (value: string) => {
    setQuery(value);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    if (!value.trim()) {
      setResults([]);
      setIsOpen(false);
      return;
    }

    setIsLoading(true);
    searchTimeoutRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(value)}`);
        if (res.ok) {
          const data = await res.json();
          setResults(data.results || []);
          setIsOpen(true);
        }
      } catch (err) {
        console.error("Geocoding lookup error:", err);
      } finally {
        setIsLoading(false);
      }
    }, 350);
  };

  const handleSelect = (item: LocationResult) => {
    setQuery(item.name);
    setIsOpen(false);
    onSelectLocation(item.lat, item.lng, item.displayName);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Search Bar Input */}
      <div className="relative flex items-center bg-white/95 backdrop-blur-md rounded-2xl border border-warm-border shadow-card hover:border-copper/60 transition-all">
        <div className="pl-4 pr-2 text-charcoal/50 flex items-center">
          {isLoading ? (
            <Loader2 className="w-4 h-4 animate-spin text-copper" />
          ) : (
            <Search className="w-4 h-4 text-charcoal/60" />
          )}
        </div>

        <input
          type="text"
          value={query}
          onChange={(e) => handleSearch(e.target.value)}
          onFocus={() => {
            if (results.length > 0) setIsOpen(true);
          }}
          placeholder="Search place, PIN, address, or lat,lng..."
          className="w-full py-3 pr-9 text-xs sm:text-sm font-sans bg-transparent text-charcoal placeholder-charcoal/40 focus:outline-none"
        />

        {query && (
          <button
            onClick={() => {
              setQuery("");
              setResults([]);
              setIsOpen(false);
            }}
            className="absolute right-3 p-1 rounded-full text-charcoal/40 hover:text-charcoal hover:bg-warm-grey transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Quick Kerala Hub Pills & Live Location */}
      <div className="relative mt-2">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pr-8 no-scrollbar text-[11px] font-sans">
          <button
            onClick={handleLocateMe}
            disabled={locating}
            className="px-2.5 py-1 rounded-lg bg-copper-subtle border border-copper/40 text-copper hover:bg-copper hover:text-white transition-all shrink-0 font-medium flex items-center gap-1 shadow-xs disabled:opacity-50"
            title="Detect my location on the map"
          >
            {locating ? (
              <Loader2 className="w-3 h-3 animate-spin text-copper" />
            ) : (
              <Navigation className="w-3 h-3" />
            )}
            <span>{locating ? "Locating..." : "Locate Me"}</span>
          </button>

          <span className="text-[10px] tracking-wider uppercase text-charcoal/40 font-semibold shrink-0 pl-1">
            Districts:
          </span>
          {KERALA_DISTRICTS.map((dist) => (
            <button
              key={dist.name}
              onClick={() => {
                setQuery(dist.name);
                onSelectLocation(dist.lat, dist.lng, `${dist.name} District, Kerala, India`);
              }}
              className="px-2.5 py-1 rounded-lg bg-white/90 backdrop-blur-sm border border-warm-border text-charcoal/70 hover:border-copper hover:text-copper transition-all shrink-0 font-medium"
            >
              {dist.name}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 bottom-1 w-10 bg-gradient-to-l from-warm-card via-warm-card/70 to-transparent md:hidden"
        />
      </div>

      {/* Autocomplete Dropdown */}
      {isOpen && results.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-white/95 backdrop-blur-md rounded-2xl border border-warm-border shadow-floating overflow-hidden z-50 animate-fadeIn max-h-72 overflow-y-auto">
          <div className="p-1.5 space-y-1">
            {results.map((item) => (
              <button
                key={item.placeId}
                onClick={() => handleSelect(item)}
                className="w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-copper-subtle/60 flex items-start gap-3 transition-colors group"
              >
                <div className="p-1.5 rounded-lg bg-warm-grey text-charcoal/60 group-hover:bg-copper group-hover:text-white transition-colors shrink-0 mt-0.5">
                  <MapPin className="w-3.5 h-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-charcoal group-hover:text-copper transition-colors truncate">
                    {item.name}
                  </div>
                  <div className="text-[11px] text-charcoal/50 truncate font-sans">
                    {item.displayName}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

