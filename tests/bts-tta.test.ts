import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptRequest, fetchUpstream, mapTtaResponse, pkcs1v15Encrypt, type TtaResponse } from "@/lib/bts-tta";
import { isValidArrivals } from "@/lib/bts";

const NOW = Date.UTC(2026, 11, 6, 1, 0); // 08:00 Bangkok

/** The shape the origin answers with, trimmed to what we read. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    ErrCode: 0,
    IsSuccess: true,
    ErrMessage: "Success",
    data: {
      StationName_TH: "ราชเทวี",
      StationName_EN: "Ratchathewi",
      StationKey: "N1",
      LineColor: "#7AB420",
      time: "06/12/2026 08:00",
      platform_list: [
        {
          platform: "1",
          LineColor: "#7AB420",
          LineId: 1,
          DestinationStation: "เคหะฯ  | Kheha",
          DestinationStation_key: "E23",
          train_list: [
            { trainNo: "021", station: "เคหะฯ  | Kheha", station_key: "E23", time_come: "--", time_come_num: -14, time_come_double: -14.4, status: "pending" },
            { trainNo: "032", station: "สำโรง | Samrong", station_key: "E15", time_come: "5", time_come_num: 0, time_come_double: 0.19, status: "pending" },
            { trainNo: "003", station: "เคหะฯ  | Kheha", station_key: "E23", time_come: "180", time_come_num: 3, time_come_double: 2.7, status: "pending" },
          ],
        },
      ],
      ...overrides,
    },
  };
}

describe("TTA request encryption", () => {
  it("pads to a full 2048-bit PKCS#1 v1.5 block", () => {
    const message = new TextEncoder().encode("hello");
    const block = pkcs1v15Encrypt(message);
    expect(block).toHaveLength(256);
    expect(block[0]).toBe(0x00);
    expect(block[1]).toBe(0x02);
    const separator = block.indexOf(0x00, 2);
    expect(separator).toBeGreaterThan(9); // at least 8 non-zero padding bytes
    expect(block.slice(separator + 1)).toEqual(message);
    // Padding bytes must all be non-zero, or decryption breaks.
    expect(block.slice(2, separator).every((byte) => byte !== 0)).toBe(true);
  });

  it("surrounds the AES-GCM ciphertext with the IV and its tag", async () => {
    const { data, authKey } = await encryptRequest({ StationKey: "N1" });
    const body = Buffer.from(data, "base64");
    // 12-byte IV + ciphertext + 16-byte tag.
    expect(body.length).toBeGreaterThan(12 + 16);
    expect(Buffer.from(authKey, "base64")).toHaveLength(256);
    // Every call uses a fresh key and IV.
    const second = await encryptRequest({ StationKey: "N1" });
    expect(second.data).not.toBe(data);
    expect(second.authKey).not.toBe(authKey);
  });
});

describe("mapTtaResponse", () => {
  it("keeps coming trains, drops the ones that already left", () => {
    const arrivals = mapTtaResponse(payload() as unknown as TtaResponse, "N1", NOW);
    expect(isValidArrivals(arrivals)).toBe(true);
    expect(arrivals.station).toEqual({ code: "N1", name_en: "Ratchathewi", name_th: "ราชเทวี", line_color: "#7AB420" });
    const trains = arrivals.platforms[0].trains;
    expect(trains.map((t) => t.train_no)).toEqual(["032", "003"]);
    expect(trains[0].eta_minutes).toBe(0);
    expect(trains[0].eta_precise).toBeCloseTo(0.19);
    expect(arrivals.platforms[0].direction_key).toBe("E23");
  });

  it("stamps the reading now, so countdowns run against our clock", () => {
    const arrivals = mapTtaResponse(payload() as unknown as TtaResponse, "N1", NOW);
    expect(arrivals.timestamp).toBe(new Date(NOW).toISOString());
    // "06/12/2026 08:00" is Bangkok time (UTC+7).
    expect(arrivals.server_time).toBe("2026-12-06T01:00:00.000Z");
  });

  it("keeps an empty platform rather than dropping the direction", () => {
    const empty = payload({
      platform_list: [
        {
          platform: "1",
          LineColor: "#7AB420",
          LineId: 1,
          DestinationStation: "เคหะฯ  | Kheha",
          DestinationStation_key: "E23",
          train_list: [{ trainNo: "021", station: "x", station_key: "E23", time_come: "--", time_come_num: -14, time_come_double: -14.4, status: "pending" }],
        },
      ],
    });
    const arrivals = mapTtaResponse(empty as unknown as TtaResponse, "N1", NOW);
    expect(arrivals.platforms).toHaveLength(1);
    expect(arrivals.platforms[0].trains).toEqual([]);
    expect(isValidArrivals(arrivals)).toBe(true);
  });
});

describe("fetchUpstream", () => {
  afterEach(() => vi.restoreAllMocks());

  it("posts an encrypted request and returns the mapped reading", async () => {
    const realFetch = globalThis.fetch;
    let seen: RequestInit | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      seen = init;
      return Response.json(payload());
    });
    try {
      const arrivals = await fetchUpstream("N1");
      expect(arrivals.station.code).toBe("N1");
      expect(seen?.method).toBe("POST");
      const headers = seen?.headers as Record<string, string>;
      expect(headers.Authkey).toBeTruthy();
      // Nothing relay-shaped leaks into a direct call.
      expect(headers["x-relay-key"]).toBeUndefined();
      expect(JSON.parse(String(seen?.body))).toMatchObject({ lang: "en", data: expect.any(String) });
    } finally {
      vi.restoreAllMocks();
      globalThis.fetch = realFetch;
    }
  });

  it("sends through the relay when one is configured", async () => {
    let url = "";
    let headers: Record<string, string> = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      headers = init?.headers as Record<string, string>;
      return Response.json(payload());
    });
    const key = "relay-key-for-the-tests-0123456789";
    const arrivals = await fetchUpstream("N1", undefined, { base: "https://bts-relay.example.com/", key });
    expect(arrivals.station.code).toBe("N1");
    // Same path on the relay as on the origin; the trailing slash collapses.
    expect(url).toBe("https://bts-relay.example.com/api/TTA/TrainTimeArrival?station=N1");
    expect(headers["x-relay-key"]).toBe(key);
    expect(headers.Authkey).toBeTruthy();
  });

  it("fails loudly when the origin rejects the request", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ErrCode: 9, IsSuccess: false, ErrMessage: "forbidden" }));
    await expect(fetchUpstream("N1")).rejects.toThrow(/forbidden/);
  });

  it("fails loudly on a non-2xx answer", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 403 }));
    await expect(fetchUpstream("N1")).rejects.toThrow(/403/);
  });
});
