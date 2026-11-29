import * as turf from "@turf/turf";
import {
  BoundarySegment,
  KeralaLandUnit,
  PlotAnalysisData,
  PlotCornerPoint,
} from "./types";

/**
 * Standard Kerala Land Measurement Constants
 * 1 Cent = 435.6 sq ft
 * 1 Cent = 40.468564224 sq metres
 * 1 Acre = 100 Cents = 43,560 sq ft
 * 1 Hectare = 247.105381 Cents = 10,000 sq metres
 */
export const SQM_PER_CENT = 40.468564224;
export const SQFT_PER_CENT = 435.6;
export const CENTS_PER_ACRE = 100.0;
export const CENTS_PER_HECTARE = 247.105381;
export const FEET_PER_METER = 3.28084;

export interface ValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
}

/**
 * Validates a polygon coordinate array [ [lng, lat], ... ]
 */
export function validatePolygonCoordinates(
  coordinates: [number, number][]
): ValidationResult {
  if (!coordinates || coordinates.length < 3) {
    return {
      valid: false,
      error: "At least 3 corner points are required to form a property boundary.",
    };
  }

  // Check valid numbers
  for (let i = 0; i < coordinates.length; i++) {
    const [lng, lat] = coordinates[i];
    if (
      typeof lng !== "number" ||
      typeof lat !== "number" ||
      isNaN(lng) ||
      isNaN(lat) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return {
        valid: false,
        error: `Point #${i + 1} has invalid geographic coordinates.`,
      };
    }
  }

  // Check duplicate consecutive points
  for (let i = 0; i < coordinates.length; i++) {
    const nextIdx = (i + 1) % coordinates.length;
    const [lng1, lat1] = coordinates[i];
    const [lng2, lat2] = coordinates[nextIdx];
    if (Math.abs(lng1 - lng2) < 1e-7 && Math.abs(lat1 - lat2) < 1e-7) {
      if (coordinates.length <= 3) {
        return {
          valid: false,
          error: "Plot boundary contains identical overlapping corner points.",
        };
      }
    }
  }

  // Create closed ring for Turf GeoJSON
  const closedRing = [...coordinates];
  const first = closedRing[0];
  const last = closedRing[closedRing.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closedRing.push([first[0], first[1]]);
  }

  try {
    const poly = turf.polygon([closedRing]);
    // Self-intersection check using turf.kinks
    const kinks = turf.kinks(poly);
    if (kinks.features.length > 0) {
      return {
        valid: false,
        error: "Boundary lines intersect each other. Please adjust corner handles to form a clean perimeter.",
      };
    }

    const areaSqm = turf.area(poly);
    const areaCents = areaSqm / SQM_PER_CENT;

    if (areaCents < 0.2) {
      return {
        valid: false,
        error: "Marked area is too small for residential planning (< 0.2 Cents). Zoom in further to mark property corners.",
      };
    }

    if (areaCents > 500) {
      return {
        valid: true,
        warning: "Marked area exceeds 500 Cents (5 Acres). Residential architectural plans are calibrated for sub-50 cent parcels.",
      };
    }

    return { valid: true };
  } catch (err: any) {
    return {
      valid: false,
      error: err?.message || "Invalid geometry. Please check marked boundary points.",
    };
  }
}

/**
 * Computes full geospatial measurements and plot analysis from boundary points
 */
export function analyzePlotBoundary(
  coordinates: [number, number][],
  roadFacingIndex = 0,
  userInputs?: PlotAnalysisData["userInputs"]
): PlotAnalysisData | null {
  const validation = validatePolygonCoordinates(coordinates);
  if (!validation.valid) return null;

  // Closed ring
  const closedCoords: [number, number][] = [...coordinates];
  const first = closedCoords[0];
  const last = closedCoords[closedCoords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closedCoords.push([first[0], first[1]]);
  }

  const poly = turf.polygon([closedCoords]);
  const areaSqMeters = turf.area(poly);
  const areaCents = areaSqMeters / SQM_PER_CENT;
  const areaSqFt = areaCents * SQFT_PER_CENT;
  const areaAcres = areaCents / CENTS_PER_ACRE;
  const areaHectares = areaCents / CENTS_PER_HECTARE;

  // Bounding box [minX, minY, maxX, maxY]
  const bbox = turf.bbox(poly) as [number, number, number, number];
  const centerPoint = turf.center(poly).geometry.coordinates as [number, number];

  // Calculate perimeter and segment lengths
  const segments: BoundarySegment[] = [];
  const corners: PlotCornerPoint[] = [];
  let totalPerimeterMeters = 0;

  for (let i = 0; i < coordinates.length; i++) {
    corners.push({
      index: i,
      label: `P${i + 1}`,
      coordinates: coordinates[i],
    });

    const nextIdx = (i + 1) % coordinates.length;
    const from = coordinates[i];
    const to = coordinates[nextIdx];

    const fromPt = turf.point(from);
    const toPt = turf.point(to);
    const distanceKm = turf.distance(fromPt, toPt, { units: "kilometers" });
    const distanceMeters = distanceKm * 1000;
    const distanceFeet = distanceMeters * FEET_PER_METER;
    const bearing = turf.bearing(fromPt, toPt);

    totalPerimeterMeters += distanceMeters;

    const charCode = 65 + (i % 26);
    const sideSuffix = i >= 26 ? Math.floor(i / 26) : "";
    const label = `Side ${String.fromCharCode(charCode)}${sideSuffix}`;

    segments.push({
      index: i,
      label,
      lengthMeters: distanceMeters,
      lengthFeet: distanceFeet,
      startPoint: from,
      endPoint: to,
      bearingDeg: bearing,
    });
  }

  const perimeterFeet = totalPerimeterMeters * FEET_PER_METER;

  // Safe road facing segment index
  const safeRoadIdx =
    roadFacingIndex >= 0 && roadFacingIndex < segments.length
      ? roadFacingIndex
      : 0;

  const roadSegment = segments[safeRoadIdx];
  const frontageFeet = roadSegment ? roadSegment.lengthFeet : Math.sqrt(areaSqFt);
  const roadFacingDirection = getRoadFacingDirection(coordinates, centerPoint, safeRoadIdx);

  // Depth approximation: based on average perpendicular dimension or Area / Frontage
  let depthFeet = frontageFeet > 0 ? areaSqFt / frontageFeet : Math.sqrt(areaSqFt);

  // Bound depth against bbox extent
  const latDistKm = turf.distance(
    turf.point([bbox[0], bbox[1]]),
    turf.point([bbox[0], bbox[3]]),
    { units: "kilometers" }
  );
  const lngDistKm = turf.distance(
    turf.point([bbox[0], bbox[1]]),
    turf.point([bbox[2], bbox[1]]),
    { units: "kilometers" }
  );
  const maxBboxFeet = Math.max(latDistKm, lngDistKm) * 1000 * FEET_PER_METER;
  if (depthFeet > maxBboxFeet * 1.5) {
    depthFeet = maxBboxFeet * 0.9;
  }

  const aspectRatio = frontageFeet > 0 ? depthFeet / frontageFeet : 1.0;

  // Determine shape category
  let shapeCategory: PlotAnalysisData["shapeCategory"] = "regular";
  if (coordinates.length > 4) {
    shapeCategory = "irregular";
  } else if (aspectRatio > 2.2 || aspectRatio < 0.45) {
    shapeCategory = "narrow";
  }

  return {
    geojson: poly,
    areaSqMeters,
    areaSqFt,
    areaCents,
    areaAcres,
    areaHectares,
    perimeterMeters: totalPerimeterMeters,
    perimeterFeet,
    segments,
    corners,
    roadFacingSegmentIndex: safeRoadIdx,
    roadFacingDirection,
    frontageFeet,
    depthFeet,
    aspectRatio,
    shapeCategory,
    center: centerPoint,
    boundingBox: bbox,
    userInputs,
  };
}

/**
 * Format any area into chosen Kerala or international unit
 */
export function formatArea(cents: number, unit: KeralaLandUnit): string {
  switch (unit) {
    case "cent":
      return `${cents.toFixed(2)} Cents`;
    case "sqft":
      return `${(cents * SQFT_PER_CENT).toLocaleString("en-IN", {
        maximumFractionDigits: 1,
      })} sq ft`;
    case "sqm":
      return `${(cents * SQM_PER_CENT).toLocaleString("en-IN", {
        maximumFractionDigits: 1,
      })} m²`;
    case "acre":
      return `${(cents / CENTS_PER_ACRE).toFixed(4)} Acres`;
    case "hectare":
      return `${(cents / CENTS_PER_HECTARE).toFixed(4)} Ha`;
    default:
      return `${cents.toFixed(2)} Cents`;
  }
}

/**
 * Returns formatted breakdown of all unit conversions
 */
export function getUnitBreakdown(cents: number) {
  return {
    cents: `${cents.toFixed(2)} Cents`,
    sqft: `${(cents * SQFT_PER_CENT).toLocaleString("en-IN", {
      maximumFractionDigits: 1,
    })} sq ft`,
    sqm: `${(cents * SQM_PER_CENT).toLocaleString("en-IN", {
      maximumFractionDigits: 1,
    })} m²`,
    acres: `${(cents / CENTS_PER_ACRE).toFixed(4)} Acres`,
    hectares: `${(cents / CENTS_PER_HECTARE).toFixed(4)} Hectares`,
  };
}

/**
 * Generates an authentic rectangular Kerala residential sample plot (~10.5 Cents / 425 m²)
 * centered around a specific [lng, lat] (defaulting to Ernakulam / Central Kerala).
 * Road frontage is aligned along side 0 (North edge, ~53.5 ft frontage x ~85.6 ft depth).
 */
export function generateSampleKeralaPlot(
  centerLng = 76.2999,
  centerLat = 9.9816,
  targetCents = 10.5,
  shape = "Rectangular"
): [number, number][] {
  const targetAreaSqm = targetCents * SQM_PER_CENT;
  let aspect = 1.6;
  if (shape === "Square") aspect = 1.0;
  if (shape === "Narrow Frontage") aspect = 2.4;

  const widthMeters = Math.sqrt(targetAreaSqm / aspect);
  const depthMeters = widthMeters * aspect;

  const halfWidth = widthMeters / 2;
  const halfDepth = depthMeters / 2;

  const deltaLat = halfDepth / 111320;
  const deltaLng = halfWidth / (111320 * Math.cos((centerLat * Math.PI) / 180));

  if (shape === "Corner Plot") {
    const cutLng = deltaLng * 0.35;
    const cutLat = deltaLat * 0.35;
    return [
      [Number((centerLng - deltaLng).toFixed(6)), Number((centerLat + deltaLat).toFixed(6))],
      [Number((centerLng + deltaLng - cutLng).toFixed(6)), Number((centerLat + deltaLat).toFixed(6))],
      [Number((centerLng + deltaLng).toFixed(6)), Number((centerLat + deltaLat - cutLat).toFixed(6))],
      [Number((centerLng + deltaLng).toFixed(6)), Number((centerLat - deltaLat).toFixed(6))],
      [Number((centerLng - deltaLng).toFixed(6)), Number((centerLat - deltaLat).toFixed(6))],
    ];
  }

  return [
    [Number((centerLng - deltaLng).toFixed(6)), Number((centerLat + deltaLat).toFixed(6))], // P1: NW
    [Number((centerLng + deltaLng).toFixed(6)), Number((centerLat + deltaLat).toFixed(6))], // P2: NE
    [Number((centerLng + deltaLng).toFixed(6)), Number((centerLat - deltaLat).toFixed(6))], // P3: SE
    [Number((centerLng - deltaLng).toFixed(6)), Number((centerLat - deltaLat).toFixed(6))], // P4: SW
  ];
}

/**
 * Returns the bounding-box center of a coordinate list, or null when empty.
 */
export function getCoordinatesCenter(
  coords: [number, number][]
): { lng: number; lat: number } | null {
  if (!coords || coords.length === 0) return null;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return {
    lng: (minLng + maxLng) / 2,
    lat: (minLat + maxLat) / 2,
  };
}

/**
 * Computes the 8-point compass facing direction of a road-facing boundary edge
 * pointing outward from the plot centroid.
 */
export function getRoadFacingDirection(
  coords: [number, number][],
  center: [number, number],
  roadSegmentIndex: number
): string {
  if (coords.length < 2) return "North";
  const i = ((roadSegmentIndex % coords.length) + coords.length) % coords.length;
  const p1 = coords[i];
  const p2 = coords[(i + 1) % coords.length];
  const midLng = (p1[0] + p2[0]) / 2;
  const midLat = (p1[1] + p2[1]) / 2;
  const cosLat = Math.cos((center[1] * Math.PI) / 180);
  const dx = (midLng - center[0]) * cosLat;
  const dy = midLat - center[1];
  const angleDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  const dirs = [
    "North",
    "North-East",
    "East",
    "South-East",
    "South",
    "South-West",
    "West",
    "North-West",
  ];
  return dirs[Math.round(angleDeg / 45) % 8];
}

/**
 * Generates an orthogonal plot rectangle around [centerLng, centerLat] from exact width & depth in feet.
 */
export function generateRectPlotByFeet(
  centerLng: number,
  centerLat: number,
  widthFt: number,
  depthFt: number
): [number, number][] {
  const safeWidthM = Math.max(10, widthFt) / FEET_PER_METER;
  const safeDepthM = Math.max(10, depthFt) / FEET_PER_METER;
  const halfLat = safeDepthM / 2 / 111320;
  const halfLng = safeWidthM / 2 / (111320 * Math.cos((centerLat * Math.PI) / 180));
  return [
    [Number((centerLng - halfLng).toFixed(6)), Number((centerLat + halfLat).toFixed(6))],
    [Number((centerLng + halfLng).toFixed(6)), Number((centerLat + halfLat).toFixed(6))],
    [Number((centerLng + halfLng).toFixed(6)), Number((centerLat - halfLat).toFixed(6))],
    [Number((centerLng - halfLng).toFixed(6)), Number((centerLat - halfLat).toFixed(6))],
  ];
}

/**
 * Clips the plot polygon inward by KMBR setbacks (Front 3.0m on road edge,
 * Rear 1.5m on opposite edge, Sides 1.1m) and returns inner buildable coordinates.
 */
export function getBuildableEnvelopePolygon(
  coords: [number, number][],
  roadFacingIndex: number,
  frontSetbackM = 3.0,
  rearSetbackM = 1.5,
  sideSetbackM = 1.1
): [number, number][] | null {
  if (!coords || coords.length < 3) return null;

  const center = getCoordinatesCenter(coords);
  if (!center) return null;

  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((center.lat * Math.PI) / 180);

  let pts: [number, number][] = coords.map(([lng, lat]) => [
    (lng - center.lng) * mPerDegLng,
    (lat - center.lat) * mPerDegLat,
  ]);

  // Signed shoelace area (positive = CCW)
  let signedArea = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    signedArea += x1 * y2 - x2 * y1;
  }
  const isCCW = signedArea >= 0;

  // Outward unit normal for edge i
  const edgeNormal = (i: number): [number, number] => {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    // For CCW polygon interior is left (-dy, dx), so outward normal is (dy, -dx)
    return isCCW ? [dy / len, -dx / len] : [-dy / len, dx / len];
  };

  const safeRoadIdx = ((roadFacingIndex % pts.length) + pts.length) % pts.length;
  const roadN = edgeNormal(safeRoadIdx);

  let poly: [number, number][] = [...pts];

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const n = edgeNormal(i);
    const dot = n[0] * roadN[0] + n[1] * roadN[1];
    const setback = i === safeRoadIdx ? frontSetbackM : dot < -0.55 ? rearSetbackM : sideSetbackM;

    // Half-plane inward: (p - a) . (-n) >= setback  <=>  (p - a) . n <= -setback
    const inHalfPlane = (p: [number, number]) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] <= -setback;
    const intersect = (p1: [number, number], p2: [number, number]): [number, number] => {
      const d1 = (p1[0] - a[0]) * n[0] + (p1[1] - a[1]) * n[1] + setback;
      const d2 = (p2[0] - a[0]) * n[0] + (p2[1] - a[1]) * n[1] + setback;
      const denom = d1 - d2;
      const t = Math.abs(denom) < 1e-9 ? 0.5 : d1 / denom;
      return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
    };

    const clipped: [number, number][] = [];
    for (let j = 0; j < poly.length; j++) {
      const curr = poly[j];
      const prev = poly[(j + poly.length - 1) % poly.length];
      const currIn = inHalfPlane(curr);
      const prevIn = inHalfPlane(prev);
      if (currIn) {
        if (!prevIn) clipped.push(intersect(prev, curr));
        clipped.push(curr);
      } else if (prevIn) {
        clipped.push(intersect(prev, curr));
      }
    }
    poly = clipped;
    if (poly.length < 3) return null;
  }

  let clipArea = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    clipArea += x1 * y2 - x2 * y1;
  }
  if (Math.abs(clipArea) / 2 < 4) return null;

  return poly.map(([x, y]) => [center.lng + x / mPerDegLng, center.lat + y / mPerDegLat]);
}


