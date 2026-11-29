"use client";

import React, { useState, useMemo } from "react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import dynamic from "next/dynamic";
import LocationSearchBar from "@/components/plot-intelligence/LocationSearchBar";

const PlotMapWorkspace = dynamic(
  () => import("@/components/plot-intelligence/PlotMapWorkspace"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full min-h-[550px] rounded-3xl bg-charcoal border border-warm-border flex flex-col items-center justify-center text-white/70 space-y-3">
        <div className="w-8 h-8 border-2 border-copper border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-sans tracking-wide">Initializing Satellite Workspace...</span>
      </div>
    ),
  }
);
import PlotAnalysisSidebar from "@/components/plot-intelligence/PlotAnalysisSidebar";
import PlanRecommendationsView from "@/components/plot-intelligence/PlanRecommendationsView";
import PlotReportModal from "@/components/plot-intelligence/PlotReportModal";
import SavedPlotsDrawer from "@/components/plot-intelligence/SavedPlotsDrawer";
import SavePlotModal from "@/components/plot-intelligence/SavePlotModal";
import ConsultArchitectModal from "@/components/plot-intelligence/ConsultArchitectModal";
import ProjectModal from "@/components/ProjectModal";
import PlotGuideOverlay from "@/components/plot-intelligence/PlotGuideOverlay";

import {
  analyzePlotBoundary,
  generateSampleKeralaPlot,
  getCoordinatesCenter,
} from "@/lib/plot-measurements";
import { matchArchitecturalPlans } from "@/lib/plan-matching";
import { useProjects } from "@/lib/projectsContext";
import { useAuth } from "@/lib/authContext";
import {
  ArchitecturalProject,
  KeralaLandUnit,
  PlotAnalysisData,
  SavedPlotRecord,
} from "@/lib/types";
import {
  Sparkles,
  MapPin,
  Ruler,
  Layers,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  FolderHeart,
} from "lucide-react";

export default function PlotMyLandClient() {
  const { projects } = useProjects();
  const { isLoggedIn, currentUser } = useAuth();

  // Primary Plot State
  const [coordinates, setCoordinates] = useState<[number, number][]>([]);
  const [isClosed, setIsClosed] = useState(false);
  const [roadFacingIndex, setRoadFacingIndex] = useState(0);
  const [selectedUnit, setSelectedUnit] = useState<KeralaLandUnit>("cent");
  const [locationName, setLocationName] = useState("Ernakulam, Kerala");
  const [detectedLabel, setDetectedLabel] = useState<string | null>(null);
  const [activeCoords, setActiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [focusLocation, setFocusLocation] = useState<{
    lat: number;
    lng: number;
    label: string;
    zoom?: number;
    notice?: string;
    isApproximate?: boolean;
  } | null>(null);
  const [userInputs, setUserInputs] = useState<PlotAnalysisData["userInputs"]>({
    roadAccessWidthFt: 14,
    preferredBedrooms: 4,
    preferredStyle: "All",
    parkingCount: 2,
  });

  // UI Flow State
  const [activeView, setActiveView] = useState<"workspace" | "recommendations">("workspace");
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isSavedDrawerOpen, setIsSavedDrawerOpen] = useState(false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [selectedProjectModal, setSelectedProjectModal] = useState<ArchitecturalProject | null>(null);
  const [selectedConsultProject, setSelectedConsultProject] = useState<ArchitecturalProject | null>(null);

  // Plot Guide State (Project same plot in live location with interactive guide)
  const [guideCents, setGuideCents] = useState(10);
  const [guideShape, setGuideShape] = useState("Rectangular");
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  // Compute live geospatial telemetry
  const analysis = useMemo(() => {
    if (coordinates.length < 3) return null;
    return analyzePlotBoundary(coordinates, roadFacingIndex, userInputs);
  }, [coordinates, roadFacingIndex, userInputs]);

  // Compute architectural compatibility rankings
  const compatibilityResults = useMemo(() => {
    if (!analysis) return [];
    const activeProjects = projects.filter((p) => p.status !== "draft");
    return matchArchitecturalPlans(analysis, activeProjects);
  }, [analysis, projects]);

  // Handle location search selection (fly directly to property without placing fake shapes)
  const handleSelectLocation = (
    lat: number,
    lng: number,
    displayName: string,
    meta?: { zoom?: number; notice?: string; isApproximate?: boolean }
  ) => {
    setLocationName(displayName);
    setActiveCoords({ lat, lng });
    setFocusLocation({ lat, lng, label: displayName, ...meta });
  };

  // Load realistic sample plot (10.5 Cent Kerala plot) centered around selected plot, active location, or Central Kerala
  const handleLoadSamplePlot = () => {
    const existingCenter = getCoordinatesCenter(coordinates);
    const lat = existingCenter?.lat ?? focusLocation?.lat ?? activeCoords?.lat ?? 9.9816;
    const lng = existingCenter?.lng ?? focusLocation?.lng ?? activeCoords?.lng ?? 76.2999;
    const sampleCoords = generateSampleKeralaPlot(lng, lat, 10.5);
    setCoordinates(sampleCoords);
    setIsClosed(true);
    setRoadFacingIndex(0);
    setActiveCoords({ lat, lng });
    const baseName =
      locationName && !locationName.includes("(Sample")
        ? locationName
        : "Kerala Residential Plot";
    setLocationName(`${baseName} (Sample 10.5 Cents)`);
  };

  // Load saved plot from drawer or dashboard
  const handleLoadSavedPlot = (saved: SavedPlotRecord) => {
    try {
      const parsedGeo = typeof saved.geojson === "string" ? JSON.parse(saved.geojson) : saved.geojson;
      const ring = parsedGeo.coordinates[0];
      // Strip closed ring duplicate end point
      const cleanCoords = ring.slice(0, ring.length - 1) as [number, number][];
      setCoordinates(cleanCoords);
      setIsClosed(true);
      setRoadFacingIndex(saved.road_side_index || 0);
      if (saved.location_name) setLocationName(saved.location_name);
      if (saved.center_lat && saved.center_lng) {
        setActiveCoords({ lat: saved.center_lat, lng: saved.center_lng });
        setFocusLocation({
          lat: saved.center_lat,
          lng: saved.center_lng,
          label: saved.location_name || saved.name,
        });
      }
      setActiveView("workspace");
    } catch (e) {
      console.error("Failed to parse saved plot coordinates:", e);
    }
  };

  const handleLocateMeDirect = () => {
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          const sampleCoords = generateSampleKeralaPlot(longitude, latitude, guideCents, guideShape);
          setCoordinates(sampleCoords);
          setIsClosed(true);
          setLocationName(`Your Live Location (${guideCents} Cents)`);
          setFocusLocation({ lat: latitude, lng: longitude, label: "Live GPS Location" });
        },
        (err) => {
          console.warn("Geolocation failed:", err);
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
      );
    }
  };

  // Check URL query parameters (plotId, custom cents, live location, and plot guide)
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const urlParams = new URLSearchParams(window.location.search);
    const plotId = urlParams.get("plotId");
    if (plotId) {
      fetch(`/api/plots/${plotId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.plot) {
            handleLoadSavedPlot(data.plot);
          }
        })
        .catch((err) => console.error("Error loading plot from url:", err));
      return;
    }

    const centsParam = urlParams.get("cents");
    const plotParam = urlParams.get("plot");
    const shapeParam = urlParams.get("shape");
    const directionParam = urlParams.get("direction");
    const locationParam = urlParams.get("location");
    const liveParam = urlParams.get("live");
    const guideParam = urlParams.get("guide");

    let parsedCents: number | null = null;
    if (centsParam) {
      const num = parseFloat(centsParam);
      if (!isNaN(num) && num > 0) parsedCents = num;
    } else if (plotParam) {
      const match = plotParam.match(/([\d.]+)\s*Cents/i);
      if (match) {
        const num = parseFloat(match[1]);
        if (!isNaN(num) && num > 0) parsedCents = num;
      }
    }

    if (parsedCents) {
      setGuideCents(parsedCents);
      const targetShape = shapeParam || "Rectangular";
      setGuideShape(targetShape);
      if (guideParam === "true") setIsGuideOpen(true);

      let targetRoadIdx = 0;
      if (directionParam) {
        if (directionParam.includes("East")) targetRoadIdx = 1;
        else if (directionParam.includes("South")) targetRoadIdx = 2;
        else if (directionParam.includes("West")) targetRoadIdx = 3;
      }
      setRoadFacingIndex(targetRoadIdx);

      const districtLookup: Record<string, [number, number]> = {
        ernakulam: [76.2999, 9.9816],
        kochi: [76.2999, 9.9816],
        thiruvananthapuram: [76.9366, 8.5241],
        trivandrum: [76.9366, 8.5241],
        kozhikode: [75.7804, 11.2588],
        calicut: [75.7804, 11.2588],
        thrissur: [76.2144, 10.5276],
        kottayam: [76.5222, 9.5916],
        kannur: [75.3704, 11.8745],
        alappuzha: [76.3388, 9.4981],
        kollam: [76.6141, 8.8932],
        palakkad: [76.6548, 10.7867],
        malappuram: [76.0711, 11.0510],
        wayanad: [76.0827, 11.6103],
        idukki: [76.9667, 9.8500],
        pathanamthitta: [76.7870, 9.2648],
        kasaragod: [74.9869, 12.4996],
      };

      const locKey = locationParam ? locationParam.toLowerCase() : "";
      let foundCenter: [number, number] | null = null;
      for (const [key, coords] of Object.entries(districtLookup)) {
        if (locKey.includes(key)) {
          foundCenter = coords;
          break;
        }
      }

      const applyPlotAtCoords = (lng: number, lat: number, locLabel: string) => {
        const sampleCoords = generateSampleKeralaPlot(lng, lat, parsedCents!, targetShape);
        setCoordinates(sampleCoords);
        setIsClosed(true);
        setLocationName(locLabel);
        setFocusLocation({ lat, lng, label: locLabel });
      };

      if (liveParam === "true" && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            applyPlotAtCoords(
              pos.coords.longitude,
              pos.coords.latitude,
              `Your Live Location (${parsedCents} Cents)`
            );
          },
          () => {
            const fallback = foundCenter || [76.2999, 9.9816];
            applyPlotAtCoords(
              fallback[0],
              fallback[1],
              locationParam || "Kerala Residential Plot"
            );
          },
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
        );
      } else {
        const center = foundCenter || [76.2999, 9.9816];
        applyPlotAtCoords(
          center[0],
          center[1],
          locationParam || "Kerala Residential Plot"
        );
      }
    }
  }, []);

  const compatiblePlansCount = compatibilityResults.filter(
    (r) => r.category !== "not_suitable"
  ).length;

  return (
    <main id="main-content" className="min-h-screen bg-warm-card flex flex-col justify-between">
      <Navbar />

      {/* Main Container */}
      <div className="pt-20 sm:pt-24 pb-8 sm:pb-10 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full flex-1 space-y-5 sm:space-y-6">
        {/* Feature Hero Header */}
        <div className="bg-white rounded-3xl border border-warm-border p-5 sm:p-6 shadow-card flex flex-col md:flex-row md:items-center justify-between gap-5 sm:gap-6 relative overflow-hidden">
          <div className="space-y-2 max-w-2xl relative z-10">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-copper-subtle text-copper text-[11px] font-mono font-medium tracking-wider uppercase border border-copper/30">
                Satellite Survey
              </span>
              <span className="text-xs text-charcoal/50 font-sans">
                Kerala Land Survey Calibration
              </span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-serif text-charcoal font-normal">
              Plot My Land
            </h1>

            <p className="text-xs sm:text-sm text-charcoal/70 font-sans leading-relaxed">
              Identify your parcel on high-resolution satellite imagery, measure boundary dimensions in Cents, and discover matching construction-ready CAD plans from verified South Indian architects.
            </p>
          </div>

          {/* Quick Actions / Tab Navigation */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0 relative z-10">
            <button
              onClick={() => setIsSavedDrawerOpen(true)}
              className="px-4 py-2.5 rounded-2xl border border-warm-border bg-warm-grey hover:bg-white text-charcoal text-xs font-sans font-medium flex items-center justify-center gap-2 transition-all"
            >
              <FolderHeart className="w-4 h-4 text-copper" />
              <span>Saved Plots</span>
            </button>

            {analysis && (
              <button
                onClick={() =>
                  setActiveView(
                    activeView === "workspace" ? "recommendations" : "workspace"
                  )
                }
                className="px-5 py-2.5 rounded-2xl bg-charcoal text-white text-xs font-sans font-medium flex items-center justify-center gap-2 hover:bg-black transition-all shadow-sm"
              >
                {activeView === "workspace" ? (
                  <>
                    <Sparkles className="w-4 h-4 text-copper" />
                    <span>
                      {compatiblePlansCount > 0
                        ? `View Recommended Plans (${compatiblePlansCount})`
                        : "Explore Adaptable Plans"}
                    </span>
                  </>
                ) : (
                  <>
                    <Ruler className="w-4 h-4 text-copper" />
                    <span>Back to Workspace</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* View Switcher: Interactive Map Workspace vs Architectural Recommendations */}
        {activeView === "workspace" ? (
          <div className="space-y-4">
            {/* Search Bar on Top of Workspace */}
            <LocationSearchBar
              onSelectLocation={handleSelectLocation}
              detectedLabel={detectedLabel}
              className="max-w-2xl"
            />

            {/* Split Screen Layout: Map on Left (or full on mobile) and Telemetry Sidebar on Right */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Center Map Workspace: 8 cols on desktop */}
              <div className="lg:col-span-8 h-[460px] sm:h-[650px] w-full">
                <PlotMapWorkspace
                  coordinates={coordinates}
                  onCoordinatesChange={setCoordinates}
                  isClosed={isClosed}
                  onIsClosedChange={setIsClosed}
                  roadFacingIndex={roadFacingIndex}
                  onRoadFacingIndexChange={setRoadFacingIndex}
                  analysis={analysis}
                  selectedUnit={selectedUnit}
                  focusLocation={focusLocation}
                  onLocationDetected={(name, displayName, lat, lng) => {
                    setLocationName(displayName || name);
                    setDetectedLabel(name);
                    setActiveCoords({ lat, lng });
                  }}
                  className="h-full w-full"
                />
              </div>

              {/* Right Analysis Sidebar: 4 cols on desktop */}
              <div className="lg:col-span-4 h-full">
                <PlotAnalysisSidebar
                  analysis={analysis}
                  selectedUnit={selectedUnit}
                  onSelectUnit={setSelectedUnit}
                  roadFacingIndex={roadFacingIndex}
                  onRoadFacingIndexChange={setRoadFacingIndex}
                  userInputs={userInputs}
                  onUserInputsChange={setUserInputs}
                  onMatchPlans={() => setActiveView("recommendations")}
                  onSavePlot={() => setIsSaveModalOpen(true)}
                  onExportReport={() => setIsReportModalOpen(true)}
                  onOpenSavedPlots={() => setIsSavedDrawerOpen(true)}
                  onLoadSamplePlot={handleLoadSamplePlot}
                  matchedCount={compatiblePlansCount}
                  isLoggedIn={isLoggedIn}
                />
              </div>
            </div>
          </div>
        ) : (
          analysis && (
            <PlanRecommendationsView
              analysis={analysis}
              compatibilityResults={compatibilityResults}
              onOpenProjectModal={(p) => setSelectedProjectModal(p)}
              onOpenConsultModal={(p) => setSelectedConsultProject(p)}
              onBackToMap={() => setActiveView("workspace")}
            />
          )
        )}
      </div>

      <Footer />

      {/* Modals & Drawers */}
      {isReportModalOpen && analysis && (
        <PlotReportModal
          plotName={`${analysis.areaCents.toFixed(1)} Cents Plot - ${locationName.split(",")[0]}`}
          analysis={analysis}
          locationName={locationName}
          compatibilityResults={compatibilityResults}
          onClose={() => setIsReportModalOpen(false)}
        />
      )}

      {isSaveModalOpen && analysis && (
        <SavePlotModal
          isOpen={isSaveModalOpen}
          onClose={() => setIsSaveModalOpen(false)}
          analysis={analysis}
          locationName={locationName}
          isLoggedIn={isLoggedIn}
          onSavedSuccessfully={() => setIsSavedDrawerOpen(true)}
        />
      )}

      <SavedPlotsDrawer
        isOpen={isSavedDrawerOpen}
        onClose={() => setIsSavedDrawerOpen(false)}
        onLoadPlot={handleLoadSavedPlot}
        isLoggedIn={isLoggedIn}
      />

      {selectedConsultProject && (
        <ConsultArchitectModal
          project={selectedConsultProject}
          analysis={analysis}
          locationName={locationName}
          onClose={() => setSelectedConsultProject(null)}
        />
      )}

      {selectedProjectModal && (
        <ProjectModal
          project={selectedProjectModal}
          onClose={() => setSelectedProjectModal(null)}
        />
      )}

      {isGuideOpen && (
        <PlotGuideOverlay
          cents={guideCents}
          locationName={locationName}
          shape={guideShape}
          onLocateMe={handleLocateMeDirect}
          onViewRecommendations={() => setActiveView("recommendations")}
          onClose={() => setIsGuideOpen(false)}
        />
      )}
    </main>
  );
}

