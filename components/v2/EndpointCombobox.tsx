"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MapPin, Star, X } from "lucide-react";
import { shownCode } from "@/data/stations";
import { LINE_COLORS } from "@/lib/line-colors";
import { stationName, type Lang } from "@/lib/i18n";
import { searchEndpointResults } from "./search";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName } from "./types";

export interface EndpointComboboxProps {
  id: string;
  label: string;
  placeholder: string;
  lang: Lang;
  s: V2Strings;
  clearLabel: string;
  value: Endpoint | null;
  onChange: (next: Endpoint | null) => void;
  favorite?: {
    active: boolean;
    onToggle: () => void;
  };
}

export function EndpointCombobox({
  id,
  label,
  placeholder,
  lang,
  s,
  clearLabel,
  value,
  onChange,
  favorite,
}: EndpointComboboxProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selectedName = value ? endpointName(value, lang) : "";

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQuery(selectedName);
    }
  }, [selectedName, open]);

  const results = useMemo(
    () => (open && query.trim() ? searchEndpointResults(query, lang) : []),
    [open, query, lang],
  );
  const current = results.length ? Math.min(active, results.length - 1) : 0;
  const optionId = (index: number) => `${listId}-option-${index}`;

  const close = (restore = true) => {
    setOpen(false);
    setActive(0);
    if (restore) setQuery(selectedName);
  };

  const select = (index: number) => {
    const item = results[index];
    if (!item) return;
    const endpoint: Endpoint =
      item.kind === "station"
        ? { kind: "station", station: item.station }
        : { kind: "place", place: item.place };
    onChange(endpoint);
    setQuery(endpointName(endpoint, lang));
    setOpen(false);
    setActive(0);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      if (results.length) {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          setActive(0);
        } else {
          setActive((current + 1) % results.length);
        }
      }
      return;
    }
    if (event.key === "ArrowUp") {
      if (results.length) {
        event.preventDefault();
        setActive((current - 1 + results.length) % results.length);
      }
      return;
    }
    if (event.key === "Enter" && open && results[current]) {
      event.preventDefault();
      select(current);
    }
  };

  return (
    <div className="v2-field" ref={containerRef}>
      <div className="v2-field-head">
        <label htmlFor={id} className="v2-field-label">
          {label}
        </label>
        {value && favorite && (
          <button
            type="button"
            className={`v2-fav-toggle ${favorite.active ? "is-active" : ""}`}
            aria-pressed={favorite.active}
            aria-label={favorite.active ? s.removeFavorite : s.saveFavorite}
            title={favorite.active ? s.removeFavorite : s.saveFavorite}
            onMouseDown={(event) => event.preventDefault()}
            onClick={favorite.onToggle}
          >
            <Star size={16} aria-hidden="true" fill={favorite.active ? "currentColor" : "none"} />
          </button>
        )}
      </div>
      <div className="v2-combobox">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results[current] ? optionId(current) : undefined}
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            setOpen(true);
            setActive(0);
            if (value && next !== selectedName) onChange(null);
          }}
          onFocus={(event) => {
            event.currentTarget.select();
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={(event) => {
            if (!containerRef.current?.contains(event.relatedTarget as Node | null)) close(true);
          }}
        />
        {(value || query) && (
          <button
            type="button"
            className="v2-combobox-clear"
            aria-label={clearLabel}
            title={clearLabel}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange(null);
              setQuery("");
              setActive(0);
              setOpen(true);
              inputRef.current?.focus();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
        <p className="v2-sr-only" role="status">
          {open && query.trim() ? (results.length ? s.searchResults(results.length) : s.noMatches) : ""}
        </p>
        {open && query.trim() && (
          <div className="v2-combobox-pop">
            {results.length > 0 ? (
              <ul id={listId} role="listbox" aria-label={label} className="v2-combobox-list">
                {results.map((item, index) => {
                  const previous = results[index - 1];
                  const groupStart = !previous || previous.kind !== item.kind;
                  return (
                    <li key={item.key} role="presentation" className="v2-combobox-row-wrap">
                      {groupStart && (
                        <div className="v2-combobox-group" role="presentation">
                          {item.kind === "station" ? s.stationsGroup : s.placesGroup}
                        </div>
                      )}
                      <div
                        id={optionId(index)}
                        role="option"
                        aria-selected={index === current}
                        className={`v2-combobox-option ${index === current ? "is-active" : ""}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseMove={() => setActive(index)}
                        onClick={() => select(index)}
                      >
                        {item.kind === "station" ? (
                          <>
                            <span
                              className="v2-line-dot"
                              aria-hidden="true"
                              style={{ background: LINE_COLORS[item.station.lines[0]?.line] ?? "var(--v2-muted)" }}
                            />
                            <span className="v2-combobox-name">
                              <span className="v2-combobox-primary">{stationName(item.station, lang)}</span>
                              <span className="v2-combobox-secondary">
                                {item.station.nameEn === item.station.nameTh ? "" : lang === "en" ? item.station.nameTh : item.station.nameEn}
                              </span>
                            </span>
                            <span className="v2-code">{shownCode(item.station)}</span>
                            <span className="v2-type-badge">{s.stationType}</span>
                          </>
                        ) : (
                          <>
                            <MapPin size={15} aria-hidden="true" className="v2-place-icon" />
                            <span className="v2-combobox-name">
                              <span className="v2-combobox-primary">{item.place.name}</span>
                              <span className="v2-combobox-secondary">
                                {[item.place.kind, item.place.detail].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            <span className="v2-type-badge">{s.placeType}</span>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="v2-combobox-empty">{s.noMatches}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
