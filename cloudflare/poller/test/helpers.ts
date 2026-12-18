import { vi } from "vitest";
import { env } from "cloudflare:workers";
import type { Arrivals } from "../../../lib/bts";

/**
 * A minimal TTA payload (the shape www.ebm.co.th answers with) for `code`.
 * ETAs are minutes from the reading, and already-departed trains are
 * included as the real API does them - so the mapping is exercised too.
 */
export function ttaFor(code: string, at = Date.now()) {
  return {
    ErrCode: 0,
    IsSuccess: true,
    ErrMessage: "Success",
    data: {
      StationName_TH: code,
      StationName_EN: code,
      StationKey: code,
      LineColor: "#7AB420",
      time: new Date(at).toISOString(),
      platform_list: [
        {
          platform: "1",
          LineColor: "#7AB420",
          LineId: 1,
          DestinationStation: "เคหะฯ  | Kheha",
          DestinationStation_key: "E23",
          train_list: [
            {
              trainNo: "021",
              station: "เคหะฯ  | Kheha",
              station_key: "E23",
              time_come: "--",
              time_come_num: -9,
              time_come_double: -9.4,
              status: "pending",
            },
            {
              trainNo: "1",
              station: "เคหะฯ  | Kheha",
              station_key: "E23",
              time_come: "180",
              time_come_num: 3,
              time_come_double: 2.6,
              status: "pending",
            },
          ],
        },
      ],
    },
  };
}

/** A minimal valid arrivals reading for `code` (what the poller stores). */
export function arrivalsFor(code: string, at = Date.now()): Arrivals {
  return {
    station: { code, name_en: code, name_th: code, line_color: "#76b729" },
    platforms: [
      {
        platform: "1",
        line_color: "#76b729",
        line_id: 1,
        direction: "เคหะฯ | Kheha",
        direction_key: "E23",
        trains: [{ train_no: "1", destination: "Kheha", destination_key: "E23", eta_minutes: 3, status: "" }],
      },
    ],
    near_end_of_service: false,
    service_active: true,
    next_service: "",
    server_time: new Date(at).toISOString(),
    timestamp: new Date(at).toISOString().replace("Z", ""),
  };
}

type Responder = (code: string) => Response | Promise<Response>;

/**
 * Hosts the poller may talk to: the origin, plus whatever `UPSTREAM_BASE`
 * points at. Tests run with the real `wrangler.jsonc` bindings, so this keeps
 * them exercising the production route (the Thai relay) instead of quietly
 * mocking only the origin and letting the relay URL hit the network.
 */
function upstreamHosts(): Set<string> {
  const hosts = new Set(["www.ebm.co.th"]);
  const base = (env as { UPSTREAM_BASE?: string }).UPSTREAM_BASE;
  if (base) {
    try {
      hosts.add(new URL(base).hostname);
    } catch {
      // A malformed base is the Worker's problem, not the mock's.
    }
  }
  return hosts;
}

/**
 * Replaces the global fetch for the upstream API only. Returns the list of
 * station codes requested, in order.
 *
 * The station code travels in the URL as `?station=` (the origin ignores
 * query parameters) purely so a test can see which station a POST was for:
 * the body itself is AES-GCM encrypted.
 */
export function mockUpstream(respond: Responder): string[] {
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    // Anything else (the test runtime's own plumbing) goes through untouched.
    if (!upstreamHosts().has(url.hostname)) return realFetch(input, init);
    // The timetable endpoints (lib/bts-schedule) are not what these tests are
    // about: answer them with an empty, valid shape and don't count them as
    // live polls. A test that cares about timetables uses tests/bts-schedule.
    if (!url.searchParams.has("station")) return Response.json({ data: [] });
    const code = url.searchParams.get("station") ?? "";
    calls.push(code);
    return respond(code);
  });
  return calls;
}

export const ok: Responder = (code) => Response.json(ttaFor(code));
export const status = (code: number): Responder => () => new Response("error", { status: code });
