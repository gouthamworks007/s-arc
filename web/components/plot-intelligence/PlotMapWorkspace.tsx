"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import * as turf from "@turf/turf";
import {
  Map as MapLibreMap,
  Marker,
  GeoJSONSource,
  MapMouseEvent,
  config as maplibreConfig,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  ZoomIn,
  ZoomOut,
  Locate,
  Crosshair,
  Undo2,
  Redo2,
  Trash2,
  Check,
  Pencil,
  Sparkles,
  MapPin,
  Ruler,
  ShieldCheck,
} from "lucide-react";
import {
  buildMapStyle,
  KERALA_DEFAULT_CENTER,
  KERALA_DEFAULT_ZOOM,
} from "@/lib/map-config";
import {
  validatePolygonCoordinates,
  generateSampleKeralaPlot,
  generateRectPlotByFeet,
  getBuildableEnvelopePolygon,
  getCoordinatesCenter,
  formatArea,
} from "@/lib/plot-measurements";
import { KeralaLandUnit, PlotAnalysisData } from "@/lib/types";

// Configure MapLibre Web Worker to use the local bundle in /public
if (typeof window !== "undefined") {
  try {
    maplibreConfig.WORKER_URL = "/maplibre-gl-worker.mjs";
  } catch {
    // Fallback handled by browser
  }
}

import { formatLocationNotice, resolveBrowserLocation } from "@/lib/geolocation";

interface PlotMapWorkspaceProps {
  coordinates: [number, number][];
  onCoordinatesChange: (coords: [number, number][]) => void;
  isClosed?: boolean;
  onIsClosedChange?: (closed: boolean) => void;
  roadFacingIndex: number;
  onRoadFacingIndexChange: (idx: number) => void;
  analysis: PlotAnalysisData | null;
  selectedUnit?: KeralaLandUnit;
  focusLocation?: {
    lat: number;
    lng: number;
    label?: string;
    zoom?: number;
    notice?: string;
    isApproximate?: boolean;
  } | null;
  onLocationDetected?: (name: string, displayName: string, lat: number, lng: number) => void;
  onLoadSamplePlot?: () => void;
  className?: string;
}

export default function PlotMapWorkspace({
  coordinates,
  onCoordinatesChange,
  isClosed: isClosedProp,
  onIsClosedChange,
  roadFacingIndex,
  onRoadFacingIndexChange,
  analysis,
  selectedUnit = "cent",
  focusLocation,
  onLocationDetected,
  onLoadSamplePlot,
  className = "",
}: PlotMapWorkspaceProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  // Drawing & Tool state
  const [isDrawing, setIsDrawing] = useState(true);
  const [isClosed, setIsClosed] = useState(isClosedProp ?? false);
  const [isNearStartPoint, setIsNearStartPoint] = useState(false);
  const [liveDistanceFt, setLiveDistanceFt] = useState<number | null>(null);
  const [showKmbrEnvelope, setShowKmbrEnvelope] = useState(true);
  const [showSizePopover, setShowSizePopover] = useState(false);
  const [customWidthFt, setCustomWidthFt] = useState("45");
  const [customDepthFt, setCustomDepthFt] = useState("55");

  // Sync external isClosed state
  useEffect(() => {
    if (isClosedProp !== undefined) {
      setIsClosed(isClosedProp);
    }
  }, [isClosedProp]);

  // Undo History
  const [history, setHistory] = useState<[number, number][][]>([coordinates]);
  const [historyIdx, setHistoryIdx] = useState(0);

  // Geolocation & Feedback
  const [geoLocating, setGeoLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const noticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledFocusRef = useRef<PlotMapWorkspaceProps["focusLocation"]>(null);
  const [liveLocation, setLiveLocation] = useState<{ lat: number; lng: number; name: string } | null>(null);
  const liveLocationRef = useRef<{ lat: number; lng: number; name: string } | null>(null);

  const showGeoNotice = useCallback((message: string | null, durationMs = 5000) => {
    if (noticeTimeoutRef.current) {
      clearTimeout(noticeTimeoutRef.current);
      noticeTimeoutRef.current = null;
    }
    setGeoNotice(message);
    if (message && durationMs > 0) {
      noticeTimeoutRef.current = setTimeout(() => {
        setGeoNotice(null);
        noticeTimeoutRef.current = null;
      }, durationMs);
    }
  }, []);

  // Markers
  const cornerMarkersRef = useRef<Marker[]>([]);
  const segmentMarkersRef = useRef<Marker[]>([]);
  const centerMarkerRef = useRef<Marker | null>(null);
  const locationPinMarkerRef = useRef<Marker | null>(null);

  // Reset history and drawing state if coordinates are cleared from outside
  useEffect(() => {
    if (coordinates.length === 0) {
      setHistory([[]]);
      setHistoryIdx(0);
      setIsClosed(false);
      onIsClosedChange?.(false);
    }
  }, [coordinates.length, onIsClosedChange]);

  // Push to history
  const pushHistory = useCallback(
    (newCoords: [number, number][]) => {
      setHistory((prev) => {
        const next = prev.slice(0, historyIdx + 1);
        return [...next, newCoords];
      });
      setHistoryIdx((prev) => prev + 1);
      onCoordinatesChange(newCoords);
    },
    [historyIdx, onCoordinatesChange]
  );

  const handleUndo = () => {
    if (historyIdx > 0) {
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      const prevCoords = history[nextIdx] || [];
      onCoordinatesChange(prevCoords);
      if (prevCoords.length < 3) {
        setIsClosed(false);
        onIsClosedChange?.(false);
      }
    }
  };

  const handleRedo = () => {
    if (historyIdx < history.length - 1) {
      const nextIdx = historyIdx + 1;
      setHistoryIdx(nextIdx);
      const nextCoords = history[nextIdx] || [];
      onCoordinatesChange(nextCoords);
      if (nextCoords.length >= 3) {
        setIsClosed(true);
        onIsClosedChange?.(true);
      }
    }
  };

  const handleClear = () => {
    pushHistory([]);
    setIsClosed(false);
    onIsClosedChange?.(false);
    setIsDrawing(true);
    clearRubberband();
    if (locationPinMarkerRef.current) {
      locationPinMarkerRef.current.remove();
      locationPinMarkerRef.current = null;
    }
  };

  // Complete / Close boundary polygon
  const handleCompleteBoundary = () => {
    if (coordinates.length >= 3) {
      setIsClosed(true);
      onIsClosedChange?.(true);
      setIsDrawing(false);
      clearRubberband();
      fitPlotBounds();
    }
  };

  // Generate authentic Kerala residential sample plot at explicit coordinates
  const applySamplePlotAt = useCallback(
    (centerLng: number, centerLat: number, label?: string) => {
      const map = mapRef.current;
      const sampleCoords = generateSampleKeralaPlot(centerLng, centerLat, 10.5);

      pushHistory(sampleCoords);
      setIsClosed(true);
      onIsClosedChange?.(true);
      setIsDrawing(false);
      clearRubberband();
      onRoadFacingIndexChange(0);

      if (locationPinMarkerRef.current) {
        locationPinMarkerRef.current.remove();
        locationPinMarkerRef.current = null;
      }

      if (map) {
        const line = turf.lineString(sampleCoords);
        const [minX, minY, maxX, maxY] = turf.bbox(line);
        const isSmallViewport = typeof window !== "undefined" && window.innerWidth < 640;
        map.fitBounds(
          [
            [minX, minY],
            [maxX, maxY],
          ],
          {
            padding: isSmallViewport
              ? { top: 68, bottom: 112, left: 48, right: 64 }
              : { top: 90, bottom: 100, left: 90, right: 90 },
            maxZoom: 19.5,
            duration: 900,
            pitch: 0,
            bearing: 0,
          }
        );
      }

      if (onLocationDetected) {
        const detectedName = label || "Live Location";
        onLocationDetected(
          detectedName,
          `${detectedName} (Sample 10.5 Cents)`,
          centerLat,
          centerLng
        );
      }
    },
    [pushHistory, onIsClosedChange, onRoadFacingIndexChange, onLocationDetected]
  );

  // Generate sample plot immediately around existing selected plot/points, detected live location, active focus, or current map center
  const handleSamplePlotClick = useCallback(() => {
    const existingCenter = getCoordinatesCenter(coordinates);
    if (existingCenter) {
      applySamplePlotAt(
        existingCenter.lng,
        existingCenter.lat,
        liveLocationRef.current?.name || focusLocation?.label || "Selected Plot"
      );
      return;
    }

    if (liveLocationRef.current) {
      applySamplePlotAt(
        liveLocationRef.current.lng,
        liveLocationRef.current.lat,
        liveLocationRef.current.name
      );
      return;
    }

    if (focusLocation) {
      applySamplePlotAt(
        focusLocation.lng,
        focusLocation.lat,
        focusLocation.label
      );
      return;
    }

    let centerLng = 76.2999;
    let centerLat = 9.9816;
    const map = mapRef.current;
    if (map) {
      const c = map.getCenter();
      if (c.lng >= 74 && c.lng <= 79 && c.lat >= 8 && c.lat <= 14) {
        centerLng = c.lng;
        centerLat = c.lat;
      }
    }
    applySamplePlotAt(centerLng, centerLat, "Kerala Residential Plot");
  }, [applySamplePlotAt, coordinates, focusLocation]);

  // Clear rubberband lines
  const clearRubberband = () => {
    const map = mapRef.current;
    if (!map) return;
    const lineSrc = map.getSource("rubberband-source") as GeoJSONSource;
    if (lineSrc) lineSrc.setData({ type: "FeatureCollection", features: [] });
    const polySrc = map.getSource("rubberband-poly-source") as GeoJSONSource;
    if (polySrc) polySrc.setData({ type: "FeatureCollection", features: [] });
    setLiveDistanceFt(null);
  };

  // 1. Initialize MapLibre (Pure 2D Top-Down Survey View)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialStyle = buildMapStyle("satellite");

    const map = new MapLibreMap({
      container: mapContainerRef.current,
      style: initialStyle,
      center: KERALA_DEFAULT_CENTER,
      zoom: KERALA_DEFAULT_ZOOM,
      pitch: 0,
      maxPitch: 0, // Strict top-down 0°
      bearing: 0,
      dragRotate: false, // Disables rotation
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: false,
      cooperativeGestures: true,
    });

    map.touchZoomRotate.disableRotation();

    map.on("load", () => {
      // Polygon Source & Layers
      if (!map.getSource("plot-polygon-source")) {
        map.addSource("plot-polygon-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        // Blueprint Fill
        map.addLayer({
          id: "plot-polygon-fill",
          type: "fill",
          source: "plot-polygon-source",
          filter: ["==", "type", "plot-fill"],
          paint: {
            "fill-color": "#0284c7",
            "fill-opacity": 0.28,
          },
        });

        // Outer Glow Stroke
        map.addLayer({
          id: "plot-boundary-stroke-glow",
          type: "line",
          source: "plot-polygon-source",
          paint: {
            "line-color": "#38bdf8",
            "line-width": 5,
            "line-opacity": 0.5,
            "line-blur": 3,
          },
        });

        // Crisp White Boundary
        map.addLayer({
          id: "plot-boundary-stroke",
          type: "line",
          source: "plot-polygon-source",
          paint: {
            "line-color": "#ffffff",
            "line-width": 2.5,
            "line-opacity": 1.0,
          },
        });

        // Amber Road Frontage Highlight
        map.addLayer({
          id: "plot-road-frontage-stroke",
          type: "line",
          source: "plot-polygon-source",
          filter: ["==", "isRoad", true],
          paint: {
            "line-color": "#fbbf24",
            "line-width": 6,
            "line-dasharray": [2, 1],
          },
        });
      }

      // KMBR Buildable Setback Envelope Source & Layers
      if (!map.getSource("kmbr-envelope-source")) {
        map.addSource("kmbr-envelope-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        map.addLayer({
          id: "kmbr-envelope-fill",
          type: "fill",
          source: "kmbr-envelope-source",
          paint: {
            "fill-color": "#10b981",
            "fill-opacity": 0.22,
          },
        });

        map.addLayer({
          id: "kmbr-envelope-stroke",
          type: "line",
          source: "kmbr-envelope-source",
          paint: {
            "line-color": "#34d399",
            "line-width": 2,
            "line-dasharray": [2, 2],
            "line-opacity": 0.9,
          },
        });
      }

      // Rubberband Guide Line
      if (!map.getSource("rubberband-source")) {
        map.addSource("rubberband-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        map.addLayer({
          id: "rubberband-line",
          type: "line",
          source: "rubberband-source",
          paint: {
            "line-color": "#38bdf8",
            "line-width": 2.5,
            "line-dasharray": [3, 2],
          },
        });
      }

      // Rubberband Polygon Fill Preview
      if (!map.getSource("rubberband-poly-source")) {
        map.addSource("rubberband-poly-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        map.addLayer({
          id: "rubberband-poly-fill",
          type: "fill",
          source: "rubberband-poly-source",
          paint: {
            "fill-color": "#38bdf8",
            "fill-opacity": 0.15,
          },
        });
      }

      updateMapLayers(coordinates);
    });

    mapRef.current = map;

    const container = mapContainerRef.current;
    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current) {
        mapRef.current.resize();
      }
    });
    if (container) {
      resizeObserver.observe(container);
    }

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Builds polygon + segment GeoJSON features for both initial render and 60fps vertex dragging
  const syncPolygonSources = useCallback(
    (map: MapLibreMap, coords: [number, number][]) => {
      const source = map.getSource("plot-polygon-source") as GeoJSONSource | undefined;
      if (source) {
        const features: GeoJSON.Feature[] = [];
        if (coords.length >= 3 && isClosed) {
          features.push({
            type: "Feature",
            properties: { type: "plot-fill" },
            geometry: { type: "Polygon", coordinates: [[...coords, coords[0]]] },
          });
          for (let i = 0; i < coords.length; i++) {
            const nextIdx = (i + 1) % coords.length;
            features.push({
              type: "Feature",
              properties: { type: "segment", index: i, isRoad: i === roadFacingIndex },
              geometry: { type: "LineString", coordinates: [coords[i], coords[nextIdx]] },
            });
          }
        } else if (coords.length >= 2) {
          for (let i = 0; i < coords.length - 1; i++) {
            features.push({
              type: "Feature",
              properties: { type: "segment", index: i, isRoad: false },
              geometry: { type: "LineString", coordinates: [coords[i], coords[i + 1]] },
            });
          }
        }
        source.setData({ type: "FeatureCollection", features });
      }

      const kmbrSource = map.getSource("kmbr-envelope-source") as GeoJSONSource | undefined;
      if (kmbrSource) {
        if (isClosed && showKmbrEnvelope && coords.length >= 3) {
          const envelope = getBuildableEnvelopePolygon(coords, roadFacingIndex);
          if (envelope && envelope.length >= 3) {
            kmbrSource.setData({
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: { type: "kmbr-envelope" },
                  geometry: { type: "Polygon", coordinates: [[...envelope, envelope[0]]] },
                },
              ],
            });
          } else {
            kmbrSource.setData({ type: "FeatureCollection", features: [] });
          }
        } else {
          kmbrSource.setData({ type: "FeatureCollection", features: [] });
        }
      }
    },
    [isClosed, roadFacingIndex, showKmbrEnvelope]
  );

  // 2. Render Geometry & Draggable Corner Markers
  const updateMapLayers = useCallback(
    (coords: [number, number][]) => {
      const map = mapRef.current;
      if (!map || !map.getSource("plot-polygon-source")) return;

      syncPolygonSources(map, coords);

      // Clean existing markers
      cornerMarkersRef.current.forEach((m) => m.remove());
      cornerMarkersRef.current = [];
      segmentMarkersRef.current.forEach((m) => m.remove());
      segmentMarkersRef.current = [];

      if (centerMarkerRef.current) {
        centerMarkerRef.current.remove();
        centerMarkerRef.current = null;
      }

      const dragCoords = coords.map((c) => [...c] as [number, number]);

      // Add Corner Pins (keep root element free of `relative`/`transform` so MapLibre keeps exact vertex anchoring)
      coords.forEach((coord, i) => {
        const isStart = i === 0;
        const canRemove = isClosed && coords.length > 3;
        const el = document.createElement("div");
        el.className = "cursor-move select-none";

        el.innerHTML = `
          <div class="group relative w-6 h-6 flex items-center justify-center">
            ${
              isStart && !isClosed && coords.length >= 3
                ? `<div class="absolute w-8 h-8 rounded-full bg-cyan-400/40 animate-ping pointer-events-none"></div>`
                : ""
            }
            <div class="w-6 h-6 rounded-full bg-charcoal text-cyan-300 font-mono text-[10px] font-bold flex items-center justify-center border-2 border-white shadow-xl group-hover:scale-125 group-hover:bg-cyan-500 group-hover:text-black transition-all">
              ${i + 1}
            </div>
            <div class="absolute -bottom-6 opacity-0 group-hover:opacity-100 transition-opacity bg-black/90 text-white font-mono text-[9px] px-1.5 py-0.5 rounded shadow pointer-events-none whitespace-nowrap z-30">
              Corner ${i + 1} • Drag${canRemove ? " • Right-click remove" : ""}
            </div>
          </div>
        `;

        const marker = new Marker({
          element: el,
          draggable: true,
          anchor: "center",
        })
          .setLngLat(coord)
          .addTo(map);

        marker.on("drag", () => {
          const newPos = marker.getLngLat();
          dragCoords[i] = [newPos.lng, newPos.lat];
          syncPolygonSources(map, dragCoords);
          // Live update adjacent side badges & lengths while dragging
          const segs = segmentMarkersRef.current;
          const totalSegs = isClosed ? dragCoords.length : dragCoords.length - 1;
          for (let s = 0; s < totalSegs; s++) {
            const p1 = dragCoords[s];
            const p2 = dragCoords[(s + 1) % dragCoords.length];
            const mLng = (p1[0] + p2[0]) / 2;
            const mLat = (p1[1] + p2[1]) / 2;
            const distFt = turf.distance(turf.point(p1), turf.point(p2), { units: "kilometers" }) * 3280.84;
            const segMarker = segs[s];
            if (segMarker) {
              segMarker.setLngLat([mLng, mLat]);
              const lenSpan = segMarker.getElement().querySelector("[data-seg-length]");
              if (lenSpan) lenSpan.textContent = `${distFt.toFixed(1)} ft`;
            }
          }
        });

        marker.on("dragend", () => {
          const newPos = marker.getLngLat();
          const nextCoords = [...coords];
          nextCoords[i] = [newPos.lng, newPos.lat];
          pushHistory(nextCoords);
        });

        el.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isClosed && coords.length > 3) {
            const nextCoords = coords.filter((_, idx) => idx !== i);
            pushHistory(nextCoords);
            if (roadFacingIndex >= nextCoords.length) {
              onRoadFacingIndexChange(0);
            }
          }
        });

        // Click start point to close boundary
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isStart && !isClosed && coords.length >= 3) {
            handleCompleteBoundary();
          }
        });

        cornerMarkersRef.current.push(marker);
      });

      // Add Interactive Side Length Badges (Clicking sets Road Frontage; '+' splits edge to add corner)
      if (coords.length >= 2) {
        const segCount = isClosed ? coords.length : coords.length - 1;
        for (let i = 0; i < segCount; i++) {
          const nextIdx = (i + 1) % coords.length;
          const p1 = coords[i];
          const p2 = coords[nextIdx];
          const midLng = (p1[0] + p2[0]) / 2;
          const midLat = (p1[1] + p2[1]) / 2;

          const distKm = turf.distance(turf.point(p1), turf.point(p2), { units: "kilometers" });
          const distFt = distKm * 3280.84;

          const isRoad = i === roadFacingIndex;
          const roadDirShort = isRoad && analysis?.roadFacingDirection
            ? analysis.roadFacingDirection.replace("North", "N").replace("South", "S").replace("East", "E").replace("West", "W").replace("-", "")
            : "";

          const badgeRoot = document.createElement("div");
          badgeRoot.className = "select-none";

          const pillClass = isRoad
            ? "bg-amber-500 text-black border border-amber-300 ring-2 ring-amber-400/50 font-bold"
            : "bg-black/85 hover:bg-black text-white/90 border border-white/20 hover:border-cyan-400 font-medium";

          badgeRoot.innerHTML = `
            <div class="flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] shadow-lg cursor-pointer transition-colors ${pillClass}">
              <span data-seg-role>${isRoad ? `★ ${roadDirShort ? `${roadDirShort} ` : ""}Road` : ""}</span>
              <span data-seg-length>${distFt.toFixed(1)} ft</span>
              ${
                isClosed
                  ? `<button type="button" data-split-edge="${i}" title="Split edge to add corner" class="ml-0.5 w-3.5 h-3.5 rounded-full flex items-center justify-center text-[10px] leading-none font-bold ${
                      isRoad ? "bg-black/20 hover:bg-black/35 text-black" : "bg-white/15 hover:bg-cyan-400 hover:text-black text-cyan-300"
                    }">+</button>`
                  : ""
              }
            </div>
          `;
          badgeRoot.title = isRoad ? "Designated Road Frontage (click + to split edge)" : "Click to set Road Frontage (or + to add corner)";

          const splitBtn = badgeRoot.querySelector("[data-split-edge]");
          if (splitBtn) {
            splitBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              const inserted: [number, number] = [Number(midLng.toFixed(6)), Number(midLat.toFixed(6))];
              const nextCoords = [...coords.slice(0, i + 1), inserted, ...coords.slice(i + 1)];
              pushHistory(nextCoords);
            });
          }

          badgeRoot.addEventListener("click", (e) => {
            e.stopPropagation();
            onRoadFacingIndexChange(i);
          });

          const segMarker = new Marker({ element: badgeRoot, anchor: "center" })
            .setLngLat([midLng, midLat])
            .addTo(map);

          segmentMarkersRef.current.push(segMarker);
        }
      }

      // Add High-Tech Centroid Area Badge (anchor: "center" alone without extra translate offsets!)
      if (coords.length >= 3 && analysis && isClosed) {
        const centerEl = document.createElement("div");
        centerEl.className = "pointer-events-none select-none";
        const primaryMetric = formatArea(analysis.areaCents, selectedUnit);
        const secondaryMetric =
          selectedUnit === "sqft"
            ? `${analysis.areaCents.toFixed(2)} Cents`
            : `${analysis.areaSqFt.toLocaleString(undefined, { maximumFractionDigits: 0 })} Sq.Ft`;
        centerEl.innerHTML = `
          <div class="px-3 py-1.5 rounded-2xl bg-black/85 backdrop-blur-md border border-cyan-400/50 shadow-2xl text-center">
            <div class="font-mono text-xs sm:text-sm font-bold text-cyan-300 leading-tight whitespace-nowrap">
              ${primaryMetric}
            </div>
            <div class="text-[10px] font-sans text-white/75 whitespace-nowrap">
              ${secondaryMetric}
            </div>
          </div>
        `;
        const centerMarker = new Marker({ element: centerEl, anchor: "center" })
          .setLngLat(analysis.center)
          .addTo(map);
        centerMarkerRef.current = centerMarker;
      }
    },
    [isClosed, roadFacingIndex, analysis, selectedUnit, syncPolygonSources, pushHistory, onRoadFacingIndexChange]
  );

  useEffect(() => {
    updateMapLayers(coordinates);
  }, [coordinates, isClosed, roadFacingIndex, showKmbrEnvelope, selectedUnit, updateMapLayers]);

  // 4. Map Mouse Move & Click Handling (Adding Corners)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleMouseMove = (e: MapMouseEvent) => {
      if (isClosed) return;
      const curPt: [number, number] = [e.lngLat.lng, e.lngLat.lat];

      if (coordinates.length > 0) {
        const lastPt = coordinates[coordinates.length - 1];
        const fromPt = turf.point(lastPt);
        const toPt = turf.point(curPt);

        const distKm = turf.distance(fromPt, toPt, { units: "kilometers" });
        setLiveDistanceFt(distKm * 3280.84);

        // Snap check to Start Point (P1)
        if (coordinates.length >= 3) {
          const startPt = turf.point(coordinates[0]);
          const distToStartKm = turf.distance(startPt, toPt, { units: "kilometers" });
          setIsNearStartPoint(distToStartKm * 1000 < 5);
        } else {
          setIsNearStartPoint(false);
        }

        // Update Guide Line
        const rubberLineSrc = map.getSource("rubberband-source") as GeoJSONSource;
        if (rubberLineSrc) {
          rubberLineSrc.setData({
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: {
                  type: "LineString",
                  coordinates: [lastPt, curPt],
                },
              },
            ],
          });
        }

        // Update Preview Polygon
        if (coordinates.length >= 2) {
          const polySrc = map.getSource("rubberband-poly-source") as GeoJSONSource;
          if (polySrc) {
            const previewRing = [...coordinates, curPt, coordinates[0]];
            polySrc.setData({
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: {
                    type: "Polygon",
                    coordinates: [previewRing],
                  },
                },
              ],
            });
          }
        }
      }
    };

    const handleMapClick = (e: MapMouseEvent) => {
      if (isClosed) return;

      // If clicked near starting point, complete boundary!
      if (isNearStartPoint && coordinates.length >= 3) {
        handleCompleteBoundary();
        return;
      }

      const newPoint: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const newCoords = [...coordinates, newPoint];
      pushHistory(newCoords);
    };

    map.on("mousemove", handleMouseMove);
    map.on("click", handleMapClick);

    return () => {
      map.off("mousemove", handleMouseMove);
      map.off("click", handleMapClick);
    };
  }, [coordinates, isClosed, isNearStartPoint, pushHistory]);

  // 5. Fit Plot Bounds
  const fitPlotBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map || coordinates.length < 2) return;

    const line = turf.lineString(coordinates);
    const [minX, minY, maxX, maxY] = turf.bbox(line);

    const isSmallViewport = typeof window !== "undefined" && window.innerWidth < 640;
    map.fitBounds(
      [
        [minX, minY],
        [maxX, maxY],
      ],
      {
        padding: isSmallViewport
          ? { top: 68, bottom: 112, left: 48, right: 64 }
          : { top: 80, bottom: 90, left: 80, right: 80 },
        maxZoom: 19.5,
        duration: 900,
        pitch: 0,
        bearing: 0,
      }
    );
  }, [coordinates]);

  // Auto-fit bounds whenever a completed/closed plot is loaded
  useEffect(() => {
    if (isClosed && coordinates.length >= 3) {
      const timer = setTimeout(() => {
        fitPlotBounds();
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [isClosed, coordinates.length, fitPlotBounds]);

  // 6. External Focus Location Handling with "Try Sample Plot Here" Action Button
  const placeLocationPin = useCallback(
    (lat: number, lng: number, label = "Selected Location") => {
      const map = mapRef.current;
      if (!map) return;

      if (locationPinMarkerRef.current) {
        locationPinMarkerRef.current.remove();
        locationPinMarkerRef.current = null;
      }

      const pinEl = document.createElement("div");
      pinEl.className = "flex flex-col items-center select-none z-30 animate-in zoom-in-95 duration-200 pointer-events-auto";
      pinEl.innerHTML = `
        <div class="flex flex-col items-center bg-black/95 backdrop-blur-md px-3.5 py-2.5 rounded-2xl border border-cyan-400 shadow-2xl text-center space-y-2 mb-2 pointer-events-auto">
          <div class="flex items-center justify-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-cyan-400 animate-ping shrink-0"></span>
            <span class="text-xs font-bold text-white font-sans truncate max-w-[200px]">${label}</span>
          </div>
          <button id="btn-sample-at-pin" class="w-full px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-sans font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/20 transition-all active:scale-95 cursor-pointer">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
            <span>Try Sample Plot Here</span>
          </button>
        </div>
        <div class="w-4 h-4 rounded-full bg-cyan-400 border-2 border-white shadow-xl"></div>
      `;

      const btn = pinEl.querySelector("#btn-sample-at-pin");
      if (btn) {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          applySamplePlotAt(lng, lat, label);
        });
      }

      const pin = new Marker({ element: pinEl, anchor: "bottom" })
        .setLngLat([lng, lat])
        .addTo(map);

      locationPinMarkerRef.current = pin;
    },
    [applySamplePlotAt]
  );

  useEffect(() => {
    if (!focusLocation || !mapRef.current || handledFocusRef.current === focusLocation) return;
    handledFocusRef.current = focusLocation;
    const { lat, lng, label, zoom, notice, isApproximate } = focusLocation;

    if (!isApproximate) {
      const loc = { lat, lng, name: label || "Selected Property" };
      liveLocationRef.current = loc;
      setLiveLocation(loc);
    }

    mapRef.current.flyTo({
      center: [lng, lat],
      zoom: zoom ?? 17,
      pitch: 0,
      bearing: 0,
      duration: 1400,
      essential: true,
    });

    placeLocationPin(lat, lng, label || "Selected Property");
    if (notice) {
      showGeoNotice(notice, 5000);
    }
  }, [focusLocation, placeLocationPin, showGeoNotice]);

  // 7. High-Precision Device Geolocation with Low-Accuracy Retry, Reverse Geocoding & Edge IP Fallback
  const handleCurrentLocation = async () => {
    setGeoLocating(true);
    showGeoNotice("Detecting property location...", 0);

    try {
      const loc = await resolveBrowserLocation();
      const detected = { lat: loc.lat, lng: loc.lng, name: loc.name };
      if (loc.source !== "ip") {
        liveLocationRef.current = detected;
        setLiveLocation(detected);
      }

      const map = mapRef.current;
      if (map) {
        map.flyTo({
          center: [loc.lng, loc.lat],
          zoom: loc.source === "ip" ? 15 : 18,
          pitch: 0,
          bearing: 0,
          duration: 1400,
          essential: true,
        });
      }

      placeLocationPin(loc.lat, loc.lng, loc.name);
      showGeoNotice(formatLocationNotice(loc), 5000);

      if (onLocationDetected) {
        onLocationDetected(loc.name, loc.displayName, loc.lat, loc.lng);
      }
    } catch {
      showGeoNotice("Please search your locality or PIN code in the search bar above.", 5000);
    } finally {
      setGeoLocating(false);
    }
  };

  const getActiveTargetCenter = useCallback((): { lng: number; lat: number; label: string } => {
    const existing = getCoordinatesCenter(coordinates);
    if (existing) {
      return {
        ...existing,
        label: liveLocationRef.current?.name || focusLocation?.label || "Selected Plot",
      };
    }
    if (liveLocationRef.current) {
      return {
        lng: liveLocationRef.current.lng,
        lat: liveLocationRef.current.lat,
        label: liveLocationRef.current.name,
      };
    }
    if (focusLocation) {
      return {
        lng: focusLocation.lng,
        lat: focusLocation.lat,
        label: focusLocation.label || "Selected Location",
      };
    }
    const c = mapRef.current?.getCenter();
    if (c) {
      return { lng: c.lng, lat: c.lat, label: "Map Location" };
    }
    return { lng: 76.2999, lat: 9.9816, label: "Kerala Residential Plot" };
  }, [coordinates, focusLocation]);

  const applyGeneratedCoords = useCallback(
    (nextCoords: [number, number][], target: { lng: number; lat: number; label: string }, noticeText?: string) => {
      pushHistory(nextCoords);
      setIsClosed(true);
      onIsClosedChange?.(true);
      setIsDrawing(false);
      clearRubberband();
      onRoadFacingIndexChange(0);
      setShowSizePopover(false);

      if (locationPinMarkerRef.current) {
        locationPinMarkerRef.current.remove();
        locationPinMarkerRef.current = null;
      }

      const map = mapRef.current;
      if (map && nextCoords.length >= 3) {
        const line = turf.lineString(nextCoords);
        const [minX, minY, maxX, maxY] = turf.bbox(line);
        const isSmallViewport = typeof window !== "undefined" && window.innerWidth < 640;
        map.fitBounds(
          [
            [minX, minY],
            [maxX, maxY],
          ],
          {
            padding: isSmallViewport
              ? { top: 68, bottom: 112, left: 48, right: 64 }
              : { top: 90, bottom: 100, left: 90, right: 90 },
            maxZoom: 19.5,
            duration: 900,
            pitch: 0,
            bearing: 0,
          }
        );
      }

      if (onLocationDetected) {
        onLocationDetected(target.label, target.label, target.lat, target.lng);
      }
      if (noticeText) {
        showGeoNotice(noticeText, 4000);
      }
    },
    [pushHistory, onIsClosedChange, onRoadFacingIndexChange, onLocationDetected, showGeoNotice]
  );

  const handleApplyBySize = (e: React.FormEvent) => {
    e.preventDefault();
    const w = parseFloat(customWidthFt);
    const d = parseFloat(customDepthFt);
    if (Number.isNaN(w) || Number.isNaN(d) || w < 10 || d < 10) {
      showGeoNotice("Enter plot width and depth of at least 10 ft.", 4000);
      return;
    }
    const target = getActiveTargetCenter();
    const rectCoords = generateRectPlotByFeet(target.lng, target.lat, w, d);
    applyGeneratedCoords(rectCoords, target, `Placed ${w.toFixed(0)} ft × ${d.toFixed(0)} ft boundary`);
  };

  const handleApplyPresetCents = (cents: number) => {
    const target = getActiveTargetCenter();
    const coordsForCents = generateSampleKeralaPlot(target.lng, target.lat, cents);
    applyGeneratedCoords(coordsForCents, target, `Placed ${cents}-Cent boundary at ${target.label}`);
  };

  const validation = validatePolygonCoordinates(coordinates);

  return (
    <div
      className={`relative w-full h-full min-h-[500px] overflow-hidden rounded-3xl border border-warm-border shadow-card bg-charcoal select-none ${className}`}
    >
      {/* MapLibre Canvas Container */}
      <div
        ref={mapContainerRef}
        className={`w-full h-full ${!isClosed ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
      />

      {/* Top Right: Zoom, Locate & Fit Controls */}
      <div className="absolute top-4 right-4 z-20 flex flex-col items-center gap-2">
        {/* Zoom Controls */}
        <div className="bg-black/80 backdrop-blur-md rounded-2xl p-1 border border-white/15 shadow-xl flex flex-col items-center">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
            title="Zoom In"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <div className="w-4 h-px bg-white/15" />
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
            title="Zoom Out"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
        </div>

        {/* Locate Me */}
        <button
          type="button"
          onClick={handleCurrentLocation}
          disabled={geoLocating}
          className={`p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border backdrop-blur-md shadow-xl transition-all ${
            geoLocating
              ? "bg-cyan-500/20 text-cyan-300 border-cyan-400 animate-pulse"
              : "bg-black/80 text-white/80 border-white/15 hover:text-white hover:border-cyan-400"
          }`}
          title="Detect Live Location (GPS)"
          aria-label="Detect live property location with GPS"
        >
          <Locate className="w-4 h-4" />
        </button>

        {/* Draw By Dimensions / Presets */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowSizePopover((prev) => !prev)}
            className={`p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border backdrop-blur-md shadow-xl transition-all ${
              showSizePopover
                ? "bg-cyan-500 text-black border-cyan-300"
                : "bg-black/80 text-white/80 border-white/15 hover:text-white hover:border-cyan-400"
            }`}
            title="Draw Plot by Dimensions (ft × ft or Cents)"
            aria-label="Draw plot by exact dimensions"
          >
            <Ruler className="w-4 h-4" />
          </button>

          {showSizePopover && (
            <form
              onSubmit={handleApplyBySize}
              className="absolute right-14 top-0 w-64 bg-black/95 backdrop-blur-md border border-white/20 rounded-2xl p-3.5 shadow-2xl space-y-3 text-white z-30"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 font-semibold">
                  Plot by Size
                </span>
                <button
                  type="button"
                  onClick={() => setShowSizePopover(false)}
                  className="text-white/50 hover:text-white text-xs px-1"
                  aria-label="Close plot size tool"
                >
                  ×
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1">
                {[5, 8, 10, 15].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleApplyPresetCents(c)}
                    className="py-1 rounded-lg bg-white/10 hover:bg-cyan-500 hover:text-black text-[11px] font-mono font-semibold transition-colors"
                  >
                    {c}¢
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-white/60 mb-1 font-sans">Frontage (ft)</label>
                  <input
                    type="number"
                    min="10"
                    max="1000"
                    step="0.5"
                    value={customWidthFt}
                    onChange={(e) => setCustomWidthFt(e.target.value)}
                    className="w-full px-2 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-white/60 mb-1 font-sans">Depth (ft)</label>
                  <input
                    type="number"
                    min="10"
                    max="1000"
                    step="0.5"
                    value={customDepthFt}
                    onChange={(e) => setCustomDepthFt(e.target.value)}
                    className="w-full px-2 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-sans font-bold transition-colors"
              >
                Place Boundary on Map
              </button>
            </form>
          )}
        </div>

        {/* Toggle KMBR Setback Zone Overlay */}
        {isClosed && coordinates.length >= 3 && (
          <button
            type="button"
            onClick={() => setShowKmbrEnvelope((prev) => !prev)}
            className={`p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border backdrop-blur-md shadow-xl transition-all ${
              showKmbrEnvelope
                ? "bg-emerald-500/25 text-emerald-300 border-emerald-400/70"
                : "bg-black/80 text-white/60 border-white/15 hover:text-white"
            }`}
            title={showKmbrEnvelope ? "Hide KMBR Buildable Zone" : "Show KMBR Buildable Zone"}
            aria-label="Toggle KMBR buildable zone overlay"
          >
            <ShieldCheck className="w-4 h-4" />
          </button>
        )}

        {/* Fit Bounds */}
        {coordinates.length >= 2 && (
          <button
            type="button"
            onClick={fitPlotBounds}
            className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl bg-black/80 backdrop-blur-md border border-white/15 text-white/80 hover:text-white hover:border-cyan-400 shadow-xl transition-colors"
            title="Fit Plot in View"
            aria-label="Fit boundary plot in view"
          >
            <Crosshair className="w-4 h-4 text-cyan-400" />
          </button>
        )}
      </div>

      {/* Notification Toast */}
      {geoNotice && (
        <div className="absolute top-16 left-1/2 transform -translate-x-1/2 z-30 bg-black/90 border border-cyan-400/60 text-cyan-200 px-4 py-2 rounded-2xl shadow-2xl text-xs font-sans flex items-center gap-2 backdrop-blur-md max-w-md text-center animate-in fade-in">
          <Locate className="w-4 h-4 text-cyan-400 shrink-0" />
          <span>{geoNotice}</span>
          <button onClick={() => setGeoNotice(null)} className="ml-1 text-white/60 hover:text-white font-bold">×</button>
        </div>
      )}

      {/* Floating Live Distance & Snap Indicator while drawing */}
      {coordinates.length > 0 && !isClosed && liveDistanceFt !== null && (
        <div className="absolute bottom-20 left-1/2 transform -translate-x-1/2 z-20 pointer-events-none">
          {isNearStartPoint && coordinates.length >= 3 ? (
            <div className="bg-emerald-500 text-black px-4 py-1.5 rounded-full font-sans text-xs font-bold shadow-2xl flex items-center gap-2 animate-bounce">
              <Check className="w-4 h-4 stroke-[3]" />
              <span>Click Corner #1 to Close Boundary!</span>
            </div>
          ) : (
            <div className="bg-black/85 backdrop-blur-md border border-cyan-400/40 text-cyan-200 px-3.5 py-1 rounded-full font-mono text-xs shadow-xl flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
              <span>Current Side: <strong className="text-white">{liveDistanceFt.toFixed(1)} ft</strong></span>
            </div>
          )}
        </div>
      )}

      {/* Bottom Center: Simple, Intuitive Plot Marking Toolbar */}
      <div className="absolute bottom-5 left-1/2 transform -translate-x-1/2 z-20 w-auto max-w-[95%]">
        <div className="bg-black/90 backdrop-blur-md px-4 py-2.5 rounded-2xl border border-white/20 shadow-2xl flex items-center gap-3">
          {/* State 1: Empty - prompt to click */}
          {coordinates.length === 0 ? (
            <div className="flex items-center gap-2 text-xs font-sans text-white/90">
              <Pencil className="w-4 h-4 text-cyan-400 animate-pulse shrink-0" />
              <span>Click anywhere on the map to place <strong>Corner #1</strong></span>
              <button
                onClick={handleSamplePlotClick}
                className="ml-2 px-2.5 py-1 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 hover:bg-cyan-500 hover:text-black font-medium transition-all flex items-center gap-1 text-[11px]"
              >
                <Sparkles className="w-3 h-3" />
                <span>{liveLocation ? `Try Sample Plot at ${liveLocation.name}` : "Try Sample 10.5-Cent Plot"}</span>
              </button>
            </div>
          ) : !isClosed ? (
            /* State 2: Plot in progress (placing corners: 3, 4, 5, 10, 20+ supported) */
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-mono font-bold text-cyan-300">
                  Corner #{coordinates.length + 1}
                </span>
                <span className="text-[11px] font-sans text-white/60 hidden sm:inline">
                  • Click map to add corner #{coordinates.length + 1}
                </span>
              </div>

              {/* Offer quick sample plot centered around placed corner(s) when < 3 points exist */}
              {coordinates.length < 3 ? (
                <button
                  type="button"
                  onClick={handleSamplePlotClick}
                  className="px-2.5 py-1.5 min-h-[34px] rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 hover:bg-cyan-500 hover:text-black font-medium transition-all flex items-center gap-1 text-[11px]"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Try Sample Around Here</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCompleteBoundary}
                  aria-label={`Close property boundary with ${coordinates.length} marked corners`}
                  className="px-3.5 py-2 min-h-[38px] rounded-xl bg-cyan-500 text-black text-xs font-sans font-bold hover:bg-cyan-400 transition-all flex items-center gap-1.5 shadow-lg shadow-cyan-500/20"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Close Boundary ({coordinates.length} Corners)</span>
                </button>
              )}

              {/* Undo Last Point */}
              <button
                type="button"
                onClick={handleUndo}
                className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
                title="Undo last point"
                aria-label="Undo last placed corner point"
              >
                <Undo2 className="w-4 h-4" />
              </button>

              {/* Reset */}
              <button
                type="button"
                onClick={handleClear}
                className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-500/20 transition-colors"
                title="Reset plot"
                aria-label="Reset and clear all corner points"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ) : (
            /* State 3: Boundary Closed & Complete */
            <div className="flex items-center gap-2 sm:gap-3 whitespace-nowrap">
              <div className="flex items-center gap-1.5 text-xs font-sans text-cyan-300">
                <Check className="w-4 h-4 text-emerald-400 stroke-[3] shrink-0" />
                <span className="font-medium text-white">{coordinates.length} Corners</span>
                <span className="text-white/50 hidden sm:inline">• Drag corners or + to split</span>
              </div>

              {showKmbrEnvelope && (
                <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  KMBR Zone
                </span>
              )}

              {!validation.valid && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-200 border border-rose-400/50">
                  Check Edges
                </span>
              )}

              <div className="h-4 w-px bg-white/20" />

              <button
                type="button"
                onClick={handleUndo}
                disabled={historyIdx <= 0}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
                title="Undo edit"
                aria-label="Undo last boundary edit"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleRedo}
                disabled={historyIdx >= history.length - 1}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
                title="Redo edit"
                aria-label="Redo boundary edit"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleClear}
                className="px-2.5 py-1 rounded-xl text-xs font-sans text-white/80 hover:text-white hover:bg-white/10 transition-colors flex items-center gap-1"
                title="Clear and redraw"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                <span>Clear</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
