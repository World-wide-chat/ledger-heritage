import React, { useEffect, useMemo, useRef, useState } from 'react';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-110m.json';
import {
  MapPin,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { geocodePlaces, resolveBuiltinPlace, type GeoPoint } from '../lib/geocoding';
import type { Marriage, Person } from '../types';

interface MigrationMapViewProps {
  people: Person[];
  marriages: Marriage[];
  onSelectPersonInTree: (personId: string) => void;
}

interface MapEvent {
  id: string;
  year: number;
  kind: 'birth' | 'marriage' | 'death';
  title: string;
  place: string;
  personId: string;
  point: GeoPoint;
}

interface MigrationArc {
  id: string;
  year: number;
  from: GeoPoint;
  to: GeoPoint;
  label: string;
  kind: 'life' | 'generation';
}

const MAP_W = 960;
const MAP_H = 480;

function extractYear(raw?: string): number | null {
  const m = (raw || '').match(/\b(1\d{3}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

export const MigrationMapView: React.FC<MigrationMapViewProps> = ({
  people,
  marriages,
  onSelectPersonInTree,
}) => {
  const [coordsMap, setCoordsMap] = useState<Map<string, GeoPoint>>(() => new Map());
  const [loadingGeo, setLoadingGeo] = useState(false);
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [showBirths, setShowBirths] = useState(true);
  const [showMarriages, setShowMarriages] = useState(true);
  const [showDeaths, setShowDeaths] = useState(true);
  const [activeEvent, setActiveEvent] = useState<MapEvent | null>(null);

  // Timeline playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackYear, setPlaybackYear] = useState<number>(2026);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);

  // Map zoom / pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ dragging: boolean; x: number; y: number }>({
    dragging: false,
    x: 0,
    y: 0,
  });

  // Collect unique place names from people and marriages
  const uniquePlaces = useMemo(() => {
    const set = new Set<string>();
    people.forEach((p) => {
      if (p.birthPlace?.trim()) set.add(p.birthPlace.trim());
      if (!p.isLiving && p.deathPlace?.trim()) set.add(p.deathPlace.trim());
    });
    marriages.forEach((m) => {
      if (m.marriagePlace?.trim()) set.add(m.marriagePlace.trim());
    });
    return Array.from(set);
  }, [people, marriages]);

  // Pre-seed immediately from built-in gazetteer, then enrich via cached Nominatim
  useEffect(() => {
    const initial = new Map<string, GeoPoint>();
    uniquePlaces.forEach((place) => {
      const pt = resolveBuiltinPlace(place);
      if (pt) initial.set(place, pt);
    });
    setCoordsMap(initial);

    if (uniquePlaces.length === 0) return;
    let cancelled = false;
    setLoadingGeo(true);
    geocodePlaces(uniquePlaces)
      .then((resolved) => {
        if (!cancelled) setCoordsMap(resolved);
      })
      .finally(() => {
        if (!cancelled) setLoadingGeo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [uniquePlaces]);

  // Build world GeoJSON countries once
  const countryPaths = useMemo(() => {
    const topology = countriesAtlas as unknown as Topology<{
      countries: GeometryCollection;
    }>;
    const fc = feature(topology, topology.objects.countries);
    const projection = geoNaturalEarth1().fitSize([MAP_W - 24, MAP_H - 24], fc);
    const pathGen = geoPath(projection);
    return {
      projection,
      paths: fc.features.map((f, i) => ({
        key: String(f.id ?? i),
        d: pathGen(f) || '',
      })),
    };
  }, []);

  // Build geocoded events & migration arcs
  const { allEvents, allArcs, minYear, maxYear } = useMemo(() => {
    const events: MapEvent[] = [];
    const arcs: MigrationArc[] = [];
    const personMap = new Map(people.map((p) => [p.id, p]));

    people.forEach((p) => {
      if (personFilter !== 'all' && p.id !== personFilter) return;
      const bYear = extractYear(p.birthDate);
      const bPlace = p.birthPlace?.trim();
      const bPt = bPlace ? coordsMap.get(bPlace) : undefined;

      if (bPt && bYear && showBirths) {
        events.push({
          id: `b_${p.id}`,
          year: bYear,
          kind: 'birth',
          title: `${p.firstName} ${p.lastName} — Birth`,
          place: bPlace!,
          personId: p.id,
          point: bPt,
        });
      }

      if (!p.isLiving) {
        const dYear = extractYear(p.deathDate);
        const dPlace = p.deathPlace?.trim();
        const dPt = dPlace ? coordsMap.get(dPlace) : undefined;
        if (dPt && dYear && showDeaths) {
          events.push({
            id: `d_${p.id}`,
            year: dYear,
            kind: 'death',
            title: `${p.firstName} ${p.lastName} — Passing`,
            place: dPlace!,
            personId: p.id,
            point: dPt,
          });
        }

        if (
          bPt &&
          dPt &&
          (Math.abs(bPt.lat - dPt.lat) > 0.5 || Math.abs(bPt.lon - dPt.lon) > 0.5)
        ) {
          arcs.push({
            id: `life_${p.id}`,
            year: dYear || bYear || 1950,
            from: bPt,
            to: dPt,
            label: `${p.firstName} ${p.lastName}: ${bPlace} → ${dPlace}`,
            kind: 'life',
          });
        }
      }

      // Inter-generational migration arc from parent birthplace -> child birthplace
      if (bPt) {
        p.parentIds.forEach((pid) => {
          const par = personMap.get(pid);
          if (!par || !par.birthPlace) return;
          const parPt = coordsMap.get(par.birthPlace.trim());
          if (!parPt) return;
          if (
            Math.abs(parPt.lat - bPt.lat) > 0.5 ||
            Math.abs(parPt.lon - bPt.lon) > 0.5
          ) {
            arcs.push({
              id: `gen_${pid}_${p.id}`,
              year: bYear || 1950,
              from: parPt,
              to: bPt,
              label: `${par.firstName} → ${p.firstName}: ${par.birthPlace} → ${bPlace}`,
              kind: 'generation',
            });
          }
        });
      }
    });

    marriages.forEach((m) => {
      if (
        personFilter !== 'all' &&
        m.spouseAId !== personFilter &&
        m.spouseBId !== personFilter
      ) {
        return;
      }
      if (!showMarriages) return;
      const mYear = extractYear(m.marriageDate);
      const mPlace = m.marriagePlace?.trim();
      const mPt = mPlace ? coordsMap.get(mPlace) : undefined;
      if (mPt && mYear) {
        const a = personMap.get(m.spouseAId);
        const b = personMap.get(m.spouseBId);
        events.push({
          id: `m_${m.id}`,
          year: mYear,
          kind: 'marriage',
          title: `Marriage: ${a?.firstName || '?'} & ${b?.firstName || '?'}`,
          place: mPlace!,
          personId: m.spouseAId,
          point: mPt,
        });
      }
    });

    const years = events.map((e) => e.year);
    const minY = years.length > 0 ? Math.min(...years) : 1850;
    const maxY = years.length > 0 ? Math.max(...years) : new Date().getFullYear();

    return {
      allEvents: events.sort((a, b) => a.year - b.year),
      allArcs: arcs.sort((a, b) => a.year - b.year),
      minYear: minY,
      maxYear: Math.max(minY + 1, maxY),
    };
  }, [people, marriages, coordsMap, personFilter, showBirths, showMarriages, showDeaths]);

  // Reset playbackYear to maxYear whenever data bounds change significantly
  useEffect(() => {
    setPlaybackYear(maxYear);
    setIsPlaying(false);
  }, [maxYear]);

  // Animate timeline playback
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setPlaybackYear((prev) => {
        if (prev >= maxYear) {
          setIsPlaying(false);
          return maxYear;
        }
        return Math.min(maxYear, prev + speed);
      });
    }, 110);
    return () => window.clearInterval(timer);
  }, [isPlaying, maxYear, speed]);

  const visibleEvents = useMemo(
    () => allEvents.filter((e) => e.year <= playbackYear),
    [allEvents, playbackYear]
  );

  const visibleArcs = useMemo(
    () => allArcs.filter((a) => a.year <= playbackYear),
    [allArcs, playbackYear]
  );

  const projectPoint = (pt: GeoPoint): [number, number] | null => {
    const projected = countryPaths.projection([pt.lon, pt.lat]);
    if (!projected) return null;
    return [projected[0] + 12, projected[1] + 12];
  };

  return (
    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden">
      {/* Toolbar */}
      <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={personFilter}
            onChange={(e) => setPersonFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
          >
            <option value="all">All Family Members</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-3 text-xs text-zinc-600 dark:text-zinc-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showBirths}
                onChange={(e) => setShowBirths(e.target.checked)}
              />
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" />
              Births
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showMarriages}
                onChange={(e) => setShowMarriages(e.target.checked)}
              />
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
              Marriages
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showDeaths}
                onChange={(e) => setShowDeaths(e.target.checked)}
              />
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
              Passings
            </label>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {loadingGeo && (
            <span className="text-[11px] text-zinc-400">Locating towns...</span>
          )}
          <div className="flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg bg-zinc-50 dark:bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.35).toFixed(2))))}
              aria-label="Zoom out map"
              className="p-1.5 rounded hover:bg-white dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums">
              {zoom.toFixed(1)}×
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.35).toFixed(2))))}
              aria-label="Zoom in map"
              className="p-1.5 rounded hover:bg-white dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Interactive SVG World Map */}
      <div
        className="relative bg-[#ECE9E1] dark:bg-[#0B111A] overflow-hidden select-none cursor-grab active:cursor-grabbing"
        onMouseDown={(e) => {
          dragRef.current = { dragging: true, x: e.clientX - pan.x, y: e.clientY - pan.y };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current.dragging) return;
          setPan({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y });
        }}
        onMouseUp={() => {
          dragRef.current.dragging = false;
        }}
        onMouseLeave={() => {
          dragRef.current.dragging = false;
        }}
      >
        <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="w-full h-[460px] block">
          <g
            transform={`translate(${pan.x + (MAP_W * (1 - zoom)) / 2}, ${
              pan.y + (MAP_H * (1 - zoom)) / 2
            }) scale(${zoom})`}
          >
            {/* Countries */}
            {countryPaths.paths.map((c) => (
              <path
                key={c.key}
                d={c.d}
                transform="translate(12, 12)"
                className="fill-[#FAF8F4] dark:fill-[#1A2433] stroke-zinc-300 dark:stroke-zinc-700/80"
                strokeWidth={0.5 / zoom}
              />
            ))}

            {/* Curved Migration Arcs */}
            {visibleArcs.map((arc) => {
              const p1 = projectPoint(arc.from);
              const p2 = projectPoint(arc.to);
              if (!p1 || !p2) return null;
              const mx = (p1[0] + p2[0]) / 2;
              const my = (p1[1] + p2[1]) / 2 - Math.min(70, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 0.22);
              const d = `M ${p1[0]} ${p1[1]} Q ${mx} ${my}, ${p2[0]} ${p2[1]}`;
              return (
                <path
                  key={arc.id}
                  d={d}
                  fill="none"
                  stroke={arc.kind === 'generation' ? '#047857' : '#d97706'}
                  strokeWidth={1.6 / Math.sqrt(zoom)}
                  strokeOpacity={0.72}
                  strokeDasharray={arc.kind === 'life' ? '4 3' : undefined}
                >
                  <title>{arc.label}</title>
                </path>
              );
            })}

            {/* Event Pins */}
            {visibleEvents.map((ev) => {
              const pt = projectPoint(ev.point);
              if (!pt) return null;
              const fill =
                ev.kind === 'birth'
                  ? '#059669'
                  : ev.kind === 'marriage'
                  ? '#d97706'
                  : '#e11d48';
              const isActive = activeEvent?.id === ev.id;
              return (
                <g
                  key={ev.id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveEvent(ev);
                  }}
                >
                  {isActive && (
                    <circle
                      cx={pt[0]}
                      cy={pt[1]}
                      r={10 / Math.sqrt(zoom)}
                      fill={fill}
                      fillOpacity={0.25}
                    />
                  )}
                  <circle
                    cx={pt[0]}
                    cy={pt[1]}
                    r={(isActive ? 6 : 4.5) / Math.sqrt(zoom)}
                    fill={fill}
                    stroke="#ffffff"
                    strokeWidth={1.5 / Math.sqrt(zoom)}
                  >
                    <title>{`${ev.year}: ${ev.title} (${ev.place})`}</title>
                  </circle>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Active Pin Callout */}
        {activeEvent && (
          <div className="absolute bottom-4 left-4 max-w-xs rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white/95 dark:bg-[#121821]/95 backdrop-blur px-4 py-3 shadow-lg space-y-1">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {activeEvent.year} · {activeEvent.kind.toUpperCase()}
                </p>
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {activeEvent.title}
                </p>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                  <MapPin className="w-3 h-3 shrink-0" />
                  {activeEvent.place}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveEvent(null)}
                className="text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                ×
              </button>
            </div>
            <button
              type="button"
              onClick={() => onSelectPersonInTree(activeEvent.personId)}
              className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-1 cursor-pointer"
            >
              Open relative profile →
            </button>
          </div>
        )}

        {allEvents.length === 0 && !loadingGeo && (
          <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
            <div className="rounded-xl bg-white/90 dark:bg-[#121821]/90 border border-zinc-200 dark:border-zinc-700 px-5 py-4 text-center max-w-sm">
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                No mappable locations yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Add birth, marriage, or passing years and places (e.g. &ldquo;Dublin, Ireland&rdquo; or &ldquo;Boston, Massachusetts&rdquo;) to watch family migration arcs come alive.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Timeline Playback Scrubber */}
      <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-4 bg-zinc-50/70 dark:bg-[#0E131B]">
        <button
          type="button"
          onClick={() => {
            if (playbackYear >= maxYear) setPlaybackYear(minYear);
            setIsPlaying((p) => !p);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer shrink-0"
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>

        <div className="flex-1 min-w-[200px] flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-zinc-500">{minYear}</span>
          <input
            type="range"
            min={minYear}
            max={maxYear}
            value={playbackYear}
            onChange={(e) => {
              setIsPlaying(false);
              setPlaybackYear(parseInt(e.target.value, 10));
            }}
            className="flex-1 accent-emerald-800 dark:accent-emerald-500 cursor-pointer"
          />
          <span className="text-xs font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100 w-10 text-right">
            {playbackYear}
          </span>
        </div>

        <div className="flex items-center gap-1 text-xs shrink-0">
          {([1, 2, 4] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`px-2 py-1 rounded font-mono text-[11px] cursor-pointer ${
                speed === s
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              {s}×
            </button>
          ))}
        </div>

        <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums shrink-0">
          {visibleEvents.length} pins · {visibleArcs.length} routes
        </span>
      </div>
    </div>
  );
};
