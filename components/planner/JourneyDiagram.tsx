import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Map as MapIcon, Route } from "lucide-react";
import { shownCode } from "@/data/stations";
import { stationName, useT } from "@/lib/i18n";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { locate, type GoStep } from "@/lib/go-steps";

type Ride = Extract<GoStep, {kind:"ride"}>;

// Each ride has its own continuous rail. A transfer deliberately repeats
// the interchange when its station code changes between operators.
export function JourneyDiagram({ activeRide, rides, position, map, toggle }: {
  activeRide: number;
  rides: Ride[];
  position: { lat:number; lon:number } | null;
  map: boolean;
  toggle: () => void;
}) {
  const {lang,t} = useT();
  const th = lang === "th";
  const track = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [lastRide, setLastRide] = useState(activeRide);
  if (lastRide !== activeRide) {
    setLastRide(activeRide);
    setPreview(null);
  }
  const index = Math.min(preview ?? activeRide, rides.length - 1);
  const ride = rides[index];
  const { stopsLeft } = locate([ride], 0, position);
  const current = stopsLeft === null ? -1 : ride.stations.length - 1 - stopsLeft;
  useEffect(() => {
    if (map || !track.current) return;
    const dot = track.current.querySelector('[aria-current="step"]');
    if (dot) dot.scrollIntoView({block:"nearest",inline:"center"});
    else track.current.scrollLeft = 0;
  }, [current, map, index]);
  if (map) return <button className="show-stops" onClick={toggle}><Route size={17}/>{th ? "สถานี" : "Stops"}</button>;
  return <section className="journey-diagram" aria-label={th ? "แผนผังการเดินทาง" : "Journey diagram"}>
    <div className="diagram-bar">
      <div><small>{th ? "ปลายทาง" : "Destination"}</small>
        <h2>{stationName(rides[rides.length-1].stations.at(-1)!, lang)}</h2>
      </div>
      <button onClick={toggle}><MapIcon size={17}/>{th ? "แผนที่" : "Map"}</button>
    </div>
    <div className="diagram-track" ref={track} tabIndex={0}>
      <div key={index} style={{"--rail":LINE_COLORS[ride.line]} as CSSProperties}>
        <div className="diagram-line"><b>{index+1}</b>{lineName(ride.line,lang)}
          {rides.length > 1 ? <div className="diagram-pager">
            <button disabled={index === 0} aria-label={th ? "สายก่อนหน้า" : "Previous line"} onClick={() => setPreview(index-1)}><ChevronLeft size={18}/></button>
            {index+1}/{rides.length}
            <button disabled={index === rides.length-1} aria-label={th ? "สายถัดไป" : "Next line"} onClick={() => setPreview(index+1)}><ChevronRight size={18}/></button>
          </div> : <span> · {t.stops(ride.stations.length-1)}</span>}</div>
        <ol>{ride.stations.map((station,j) =>
          <li key={j} aria-current={current === j ? "step" : undefined}>
            <span>{shownCode(station)}</span>
            <i/>
            <strong>{stationName(station,lang)}</strong>
            <small lang={th ? "en":"th"}>{stationName(station,th ? "en":"th")}</small>
          </li>)}</ol>
      </div>
    </div>
  </section>;
}
