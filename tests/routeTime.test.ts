// Tests for route times (src/routeTime.ts): every route's date and time is in Eastern Time, on
// the 24-hour clock, whatever time zone this computer is in. The inputs are fixed UTC moments, so
// the tests give the same result in any time zone.
import { describe, expect, it } from "vitest";
import { routeIdDate, uploadAgeDays, uploadDateTime, zonedIso } from "../src/routeTime";

describe("uploadDateTime", () => {
  it("shows the date and the Eastern Time clock from 00:00 to 23:59", () => {
    expect(uploadDateTime("2026-12-18T23:36:05.644Z")).toBe("18 Dec 2026, 18:36");
    expect(uploadDateTime("2026-12-19T04:59:00Z")).toBe("18 Dec 2026, 23:59");
    expect(uploadDateTime("2026-12-19T05:00:00Z")).toBe("19 Dec 2026, 00:00");
    expect(uploadDateTime("2026-12-18T14:05:00Z")).toBe("18 Dec 2026, 09:05");
  });

  it("follows daylight saving time", () => {
    expect(uploadDateTime("2026-07-04T16:05:00Z")).toBe("4 Jul 2026, 12:05");
  });

  it("reads times written with any offset", () => {
    expect(uploadDateTime("2026-12-18T18:36:05.644-05:00")).toBe("18 Dec 2026, 18:36");
    expect(uploadDateTime("2026-12-19T00:36:05+01:00")).toBe("18 Dec 2026, 18:36");
  });
});

describe("zonedIso", () => {
  it("writes the moment in Eastern Time with its offset", () => {
    expect(zonedIso(new Date("2026-12-18T23:36:05.644Z"))).toBe("2026-12-18T18:36:05.644-05:00");
    expect(zonedIso(new Date("2026-07-04T16:05:00.007Z"))).toBe("2026-07-04T12:05:00.007-04:00");
  });

  it("names the same moment as the UTC form", () => {
    for (const iso of ["2026-12-18T23:36:05.644Z", "2026-03-08T06:59:59.999Z", "2026-03-08T07:00:00.000Z", "2026-11-01T05:30:00.000Z"])
      expect(Date.parse(zonedIso(new Date(iso)))).toBe(Date.parse(iso));
  });
});

describe("routeIdDate", () => {
  it("is the Eastern Time date", () => {
    expect(routeIdDate(new Date("2026-12-18T23:36:00Z"))).toBe("20261218");
    expect(routeIdDate(new Date("2026-12-19T02:30:00Z"))).toBe("20261218");
    expect(routeIdDate(new Date("2026-12-19T05:00:00Z"))).toBe("20261219");
  });
});

describe("uploadAgeDays", () => {
  // 08:00 on 18 Dec 2026 in New York.
  const now = Date.parse("2026-12-18T13:00:00Z");

  it("counts Eastern Time calendar days, for the over-a-month warning", () => {
    expect(uploadAgeDays("2026-12-18T05:01:00Z", now)).toBe(0);
    // 23:00 on the 17th in New York: the day before, though only 9 hours ago.
    expect(uploadAgeDays("2026-12-18T04:00:00Z", now)).toBe(1);
    expect(uploadAgeDays("2026-11-01T16:00:00Z", now)).toBe(47);
  });
});
