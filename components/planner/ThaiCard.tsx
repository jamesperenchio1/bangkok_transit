import { useRef } from "react";
import { Languages, X } from "lucide-react";
import { shownCode, type Station } from "@/data/stations";
import { useT } from "@/lib/i18n";
import { lineName } from "@/lib/line-colors";

export function ThaiCard({ station }: { station: Station }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { lang, t } = useT();
  return <>
    <button className="driver-trigger" onClick={() => dialog.current?.showModal()}>
      <Languages size={19}/>{lang === "th" ? "แสดงชื่อสถานี" : "Show station in Thai"}
    </button>
    <dialog className="driver-card" ref={dialog} aria-label={station.nameTh}
      onKeyDown={event => event.stopPropagation()}>
      <button aria-label={t.close} onClick={() => dialog.current?.close()}><X/></button>
      <div lang="th">กรุณาไปส่งที่สถานี
        <strong>{station.nameTh}</strong>
        {station.lines.map(l => lineName(l.line, "th")).join(" · ")}
      </div>
      <p lang="en">{station.nameEn} · {shownCode(station)}</p>
    </dialog>
  </>;
}
