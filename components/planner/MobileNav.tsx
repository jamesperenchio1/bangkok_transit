"use client";

import { MapLegend } from "@/components/MapLegend";
import highlights from "@/data/highlights.json";
import type { Place } from "@/lib/google-places";
import { Bookmark, Landmark, ShoppingBag, Plane, Menu, Map as MapIcon, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shownCode, stationsByCode, type Station } from "@/data/stations";
import { useT, stationName } from "@/lib/i18n";
import { useBackLayer } from "@/lib/use-back-layer";
import { tapFeedback } from "@/lib/haptics";

const KEY = "bts:bookmarks:v1";

function readSaved(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (Array.isArray(list)) return list.filter(code => stationsByCode.has(code));
  } catch {}
  return [];
}

export function BookmarkStation({ code }: { code: string }) {
  const { lang } = useT();
  const [saved, setSaved] = useState(() => readSaved().includes(code));
  const [error, setError] = useState(false);
  return (
    <button
      className="grid min-h-11 min-w-11 place-items-center"
      aria-pressed={saved}
      aria-label={lang === "th" ? "บันทึกสถานี" : "Save station"}
      onClick={() => {
        const list = readSaved().filter(id => id !== code);
        if (!saved) list.unshift(code);
        try {
          localStorage.setItem(KEY, JSON.stringify(list));
          tapFeedback();
          setSaved(!saved);
          setError(false);
        } catch { setError(true); }
      }}
    >
      <Bookmark size={20} fill={saved ? "currentColor" : "none"} />
      {error && <span role="alert">{lang === "th" ? "บันทึกไม่ได้" : "Storage full"}</span>}
    </button>
  );
}

export function MobileNav({ trips, onStation, onTrip, onAirport, onPlace }: {
  trips: { from: string; to: string }[];
  onStation: (s: Station) => void;
  onAirport: (s: Station) => void;
  onPlace: (p: Place) => void;
  onTrip: (from: Station, to: Station) => void;
}) {
  const { lang, t } = useT();
  const th = lang === "th";
  const dialog = useRef<HTMLDialogElement>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const close = () => setGroup(null);
  useBackLayer(Boolean(group), close);
  useEffect(() => {
    if (group) dialog.current?.showModal();
    else dialog.current?.close();
  }, [group]);
  const items = [
    { id: "airports", icon: Plane, label: th ? "สนามบิน" : "Airports" },
    { id: "sights", icon: Landmark, label: th ? "ที่เที่ยว" : "Sights" },
    { id: "shops", icon: ShoppingBag, label: th ? "ช้อปปิ้ง" : "Shopping" },
    { id: "legend", icon: MapIcon, label: th ? "สีสายรถไฟฟ้า" : "Line colors" },
    { id: "saved", icon: Bookmark, label: th ? "บันทึกไว้" : "Saved" },
  ];
  return (
    <>
      <button type="button" className="bt-menu" aria-label={th ? "เมนูจุดหมาย" : "Destinations menu"}
        aria-haspopup="dialog" onClick={() => setGroup("menu")}><Menu size={23}/></button>
      <dialog ref={dialog} className="bt-saved" aria-labelledby="bt-saved-title" onCancel={close}>
        <div className="flex items-center gap-2">
          {group !== "menu" && <button aria-label={th ? "ย้อนกลับ" : "Back"} className="grid size-11 place-items-center" onClick={() => setGroup("menu")}><ChevronLeft size={20}/></button>}
          <h2 id="bt-saved-title" className="flex-1 text-xl font-bold">
            {group === "menu" ? (th ? "จุดหมาย" : "Destinations") : items.find(i => i.id === group)?.label}
          </h2>
          <button onClick={close} aria-label={t.close} className="grid size-11 place-items-center"><X size={20}/></button>
        </div>
        {group === "menu" && items.map(({id, icon:Icon, label}) => (
          <button key={id} onClick={() => {
            tapFeedback();
            if (id === "saved") setSaved(readSaved());
            setGroup(id);
          }}>
            <Icon size={20} aria-hidden="true"/><span className="flex-1">{label}</span><ChevronRight size={18} aria-hidden="true"/>
          </button>
        ))}
        {group === "legend" && <MapLegend />}
        {group === "airports" && [["A08", "BKK", "Airport Rail Link"], ["RD11", "DMK", th ? "สายสีแดง" : "SRT Red Line"]].map(([code, airport, line]) => {
          const station = stationsByCode.get(code)!;
          return <button key={code} onClick={() => { close(); onAirport(station); }}>
            <span>{stationName(station, lang)} · {airport}
              <small>{line} · {shownCode(station)} · {stationName(station, th ? "en" : "th")}</small>
            </span><ChevronRight size={18}/>
          </button>;
        })}
        {highlights.filter(p => p.group === group).map(p => {
          const station = stationsByCode.get(p.stationCode)!;
          return <button key={p.id} onClick={() => {
            close();
            onPlace({ id: "local:" + p.id, name: th ? p.th : p.name, lat: p.lat, lon: p.lon, kind: "place", detail: stationName(station, lang) });
          }}>
            <span>{th ? p.th : p.name}<small>{th ? p.name : p.th} · {shownCode(station)} {stationName(station, lang)}</small></span>
            <ChevronRight size={18}/>
          </button>;
        })}
        {group === "saved" && <>
          {saved.length === 0 && <p className="py-4 text-sm">{th ? "แตะไอคอนบุ๊กมาร์กที่สถานีเพื่อบันทึก" : "Tap the bookmark on a station to save it here."}</p>}
          {saved.map(code => {
            const station = stationsByCode.get(code)!;
            return <button key={code} onClick={() => { close(); onStation(station); }}>
              <span>{stationName(station, lang)}<small>{stationName(station, th ? "en" : "th")}</small></span>{shownCode(station)}
            </button>;
          })}
          {trips.length > 0 && <h3 className="pt-5 pb-2 text-sm font-semibold">{th ? "การเดินทางล่าสุด" : "Recent journeys"}</h3>}
          {trips.map(({ from, to }) => {
            const a = stationsByCode.get(from), b = stationsByCode.get(to);
            return a && b && <button key={from + "-" + to} onClick={() => { close(); onTrip(a,b); }}>
              {stationName(a, lang)} → {stationName(b, lang)}
            </button>;
          })}
        </>}
      </dialog>
    </>
  );
}
