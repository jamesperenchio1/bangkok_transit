import { stations } from "@/data/stations";
import sequences from "@/data/line-sequences.json";
import { LINE_COLORS } from "@/lib/line-colors";
import type { LineKey } from "@/data/stations";

const WIDTH = 1000;
const HEIGHT = 1000;
const PADDING = 0.06;

function buildGeometry() {
  if (stations.length === 0) return { lines: [] as { line: LineKey; points: string }[], dots: [] as { x: number; y: number; color: string }[] };
  const lats = stations.map((s) => s.lat);
  const lons = stations.map((s) => s.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latSpan = Math.max(maxLat - minLat, 0.01);
  const lonSpan = Math.max(maxLon - minLon, 0.01);
  const padLat = latSpan * PADDING;
  const padLon = lonSpan * PADDING;

  const project = (lat: number, lon: number): [number, number] => [
    ((lon - minLon + padLon) / (lonSpan + padLon * 2)) * WIDTH,
    ((maxLat - lat + padLat) / (latSpan + padLat * 2)) * HEIGHT,
  ];

  const byCode = new Map(stations.map((s) => [s.code, s]));
  const lines: { line: LineKey; points: string }[] = [];
  for (const [line, segments] of Object.entries(sequences as Record<string, string[][]>)) {
    for (const segment of segments) {
      const points = segment
        .map((code) => byCode.get(code))
        .filter((station): station is NonNullable<typeof station> => !!station)
        .map((station) => {
          const [x, y] = project(station.lat, station.lon);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
      if (points.length >= 2) lines.push({ line: line as LineKey, points: points.join(" ") });
    }
  }

  const dots = stations.map((station) => {
    const [x, y] = project(station.lat, station.lon);
    const color = LINE_COLORS[station.lines[0]?.line as LineKey] ?? "#8b8170";
    return { x, y, color };
  });

  return { lines, dots };
}

const GEOMETRY = buildGeometry();

export function NetworkSketch({
  variant = "full",
  label,
  className = "",
}: {
  variant?: "backdrop" | "full";
  label?: string;
  className?: string;
}) {
  const backdrop = variant === "backdrop";
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      className={`v2-network v2-network--${variant} ${className}`.trim()}
      role={backdrop ? undefined : "img"}
      aria-hidden={backdrop ? "true" : undefined}
      aria-label={backdrop ? undefined : label}
      focusable="false"
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {GEOMETRY.lines.map((segment, index) => (
          <polyline
            key={`${segment.line}-${index}`}
            points={segment.points}
            stroke={LINE_COLORS[segment.line] ?? "#8b8170"}
            strokeWidth={backdrop ? 9 : 6}
          />
        ))}
      </g>
      {GEOMETRY.dots.map((dot, index) => (
        <circle
          key={index}
          cx={dot.x}
          cy={dot.y}
          r={backdrop ? 4 : 5}
          fill="var(--v2-card)"
          stroke={dot.color}
          strokeWidth={backdrop ? 2.5 : 3}
        />
      ))}
    </svg>
  );
}
