"use client";

import Link from "next/link";
import { Bookmark, Map as MapIcon, Route, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { stationsByCode, type Station } from "@/data/stations";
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

export function MobileNav({ trips, onJourney, onStation, onTrip, onExplore, active }: {
  trips: { from: string; to: string }[];
  onJourney: () => void;
  onStation: (s: Station) => void;
  onTrip: (from: Station, to: Station) => void;
  onExplore: () => void;
  active: boolean;
}) {
  const { lang, t } = useT();
  const th = lang === "th";
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  const close = () => setSaved(null);
  useBackLayer(saved !== null, close);
  useEffect(() => {
    if (saved) dialog.current?.showModal();
    else dialog.current?.close();
  }, [saved]);
  const items = [
    { icon: MapIcon, label: th ? "สำรวจ" : "Explore", run: onExplore },
    { icon: Route, label: th ? "การเดินทาง" : "Journey", run: onJourney },
    { icon: Bookmark, label: th ? "บันทึกไว้" : "Saved", run: () => setSaved(readSaved()) },
  ];
  return (
    <>
      <nav className="bt-tabs" aria-label={th ? "เมนูหลัก" : "Main"}>
        {items.map(({ icon: Icon, label, run }, index) => (
          <button key={label} aria-current={index === (saved ? 2 : active ? 1 : 0) ? "page" : undefined}
            onClick={() => { tapFeedback(); run(); }}>
            <Icon size={21} strokeWidth={1.8} aria-hidden="true" />{label}
          </button>
        ))}
      </nav>
      <dialog ref={dialog} className="bt-saved" aria-labelledby="bt-saved-title" onCancel={close}>
        <div className="flex items-center justify-between">
          <h2 id="bt-saved-title" className="text-lg font-semibold">{items[2].label}</h2>
          <button onClick={close} aria-label={t.close} className="grid size-11 place-items-center"><X size={20}/></button>
        </div>
        {saved?.length === 0 && <p className="py-4 text-sm">{th ? "แตะไอคอนบุ๊กมาร์กที่สถานีเพื่อบันทึก" : "Tap the bookmark on a station to save it here."}</p>}
        {saved?.map(code => {
          const station = stationsByCode.get(code)!;
          return <button key={code} onClick={() => { close(); onStation(station); }}>
            <span className="mr-3 text-xs tabular-nums">{code}</span>{stationName(station, lang)}
          </button>;
        })}
        {trips.length > 0 && <h3 className="pt-5 pb-2 text-sm font-semibold">{th ? "การเดินทางล่าสุด" : "Recent journeys"}</h3>}
        {trips.map(({ from, to }) => {
          const a = stationsByCode.get(from), b = stationsByCode.get(to);
          return a && b && <button key={from + "-" + to} onClick={() => { close(); onTrip(a,b); }}>
            {stationName(a, lang)} → {stationName(b, lang)}
          </button>;
        })}
        <Link prefetch={false} href="/" className="mt-5 block py-3 text-sm underline">{th ? "แผนที่แบบเดิม" : "Classic map"}</Link>
      </dialog>
    </>
  );
}
