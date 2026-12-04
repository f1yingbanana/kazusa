import type { LocationRecord, Place } from "@kazusa/client";
import { describe, expect, it } from "vitest";
import {
  computeMapGeometry,
  type MapGeometry,
  type MapNode,
} from "./map-layout";
import {
  computeRegions,
  computeReveal,
  curveBetween,
  edgesAt,
  markerFor,
  planLabels,
  pointOnCurve,
  revealAt,
  REVEAL_STEP,
  roadPath,
  routeStops,
  travelerPoint,
} from "./map-view";
import { buildPlaceIndex } from "./places";

function place(
  id: string,
  parent?: string,
  connections: Record<string, number> = {},
): Place {
  return {
    id,
    name: id,
    aliases: [],
    ...(parent ? { parent } : {}),
    summary: "",
    entryMinutes: 2,
    connections: Object.entries(connections).map(([to, minutes]) => ({
      to,
      ways: [{ by: "walk", minutes }],
    })),
    bodyMarkdown: "",
  };
}

const geometry = computeMapGeometry(
  buildPlaceIndex([
    place("town", undefined, { port: 30 }),
    place("square", "town", { market: 1, dock: 9 }),
    place("market", "town", { dock: 20 }),
    place("port"),
    place("dock", "port"),
    place("ferry", "port"),
  ]),
  {},
);
const reveal = computeReveal(geometry);

describe("reveal", () => {
  it("shows an area's inside only after the area itself", () => {
    expect(reveal.get("town")).toBe(0);
    expect(reveal.get("square")).toBeGreaterThan(0);
  });

  it("stands a hidden place in for its area", () => {
    expect(markerFor(geometry, reveal, "square", 0.001)).toBe("town");
    expect(markerFor(geometry, reveal, "square", 5)).toBe("square");
  });
});

describe("revealAt", () => {
  const shownAt = (zoom: number, options = {}) => {
    const at = revealAt(geometry, { zoom, ...options });
    return new Set([...geometry.nodes.keys()].filter((id) => at.get(id) === 0));
  };

  it("always shows the top of the map, and an area's inside once it has room", () => {
    expect(shownAt(0.0001)).toEqual(new Set(["town", "port"]));
    expect(shownAt(5)).toEqual(new Set(geometry.nodes.keys()));
  });

  it("opens an area as soon as one place inside it fits", () => {
    const opened = [0.02, 0.05, 0.1, 0.2, 0.5, 1].map((zoom) => {
      const at = revealAt(geometry, { zoom });
      return at.get("open:town") === 0;
    });
    expect(opened).toContain(true);
    expect(opened[0]).toBe(false);
  });

  it("lets the busiest place in first when only one fits", () => {
    const first = [0.02, 0.05, 0.1, 0.2, 0.5]
      .map((zoom) =>
        shownAt(zoom, { weight: (id: string) => (id === "market" ? 9 : 0) }),
      )
      .find((busy) => busy.has("square") || busy.has("market"));
    expect(first?.has("market")).toBe(true);
  });

  it("keeps a place out when its whole name has no room", () => {
    const tight = shownAt(1, { nameWidth: () => 10_000 });
    expect(tight.has("square") && tight.has("market")).toBe(false);
  });

  it("never takes back a place as you zoom in", () => {
    // "quiet" shows once the west opens; later the east opens and its busier
    // "busy" would claim the same spot, before both fit further in.
    const node = (
      id: string,
      x: number,
      radius: number,
      parent?: string,
    ): MapNode => ({
      id,
      x,
      y: 0,
      radius,
      isArea: radius > 100,
      depth: parent ? (parent === "city" ? 1 : 2) : 0,
      ...(parent ? { parent } : {}),
    });
    const nodes = [
      node("city", -9000, 3000),
      node("west", -2000, 600, "city"),
      node("east", 2000, 200, "city"),
      node("quiet", 0, 40, "west"),
      node("busy", 50, 40, "east"),
    ];
    const crowded: MapGeometry = {
      nodes: new Map(nodes.map((n) => [n.id, n])),
      order: nodes.map((n) => n.id),
      coordinates: {},
      edges: [],
    };
    const weight = (id: string) => (id === "busy" ? 9 : 0);
    const shown = (zoom: number) =>
      revealAt(crowded, { zoom, weight }).get("quiet") === 0;
    const steps = Array.from({ length: 30 }, (_, k) => REVEAL_STEP ** (k - 20));
    const first = steps.findIndex(shown);
    expect(first).toBeGreaterThan(-1);
    for (const zoom of steps.slice(first))
      expect(shown(zoom), `at ${zoom}`).toBe(true);
  });

  it("shows a pinned place and the areas around it, whatever the room", () => {
    expect(shownAt(0.0001, { pinned: ["dock"] })).toEqual(
      new Set(["town", "port", "dock"]),
    );
  });
});

describe("planLabels", () => {
  const plan = (zoom: number, people: Record<string, number> = {}) =>
    planLabels({
      geometry,
      regions: computeRegions(geometry),
      reveal,
      edges: edgesAt(geometry, reveal, zoom),
      zoom,
      nameOf: (id) => id,
      peopleAt: (id) => people[id] ?? 0,
      maxAvatars: 4,
    });

  it("names areas first when zoomed out, and never on top of each other", () => {
    const far = plan(0.2);
    expect([...far.areaNames.keys()].sort()).toEqual(["port", "town"]);
    expect(plan(0.001).areaNames.size).toBeLessThanOrEqual(1);
  });

  it("writes everything once there's room", () => {
    const near = plan(5);
    expect(near.names).toEqual(new Set(["square", "market", "dock", "ferry"]));
    expect(near.times.size).toBeGreaterThan(0);
  });

  it("reduces a crowd that won't fit to a count", () => {
    const crowded = plan(0.01, { town: 30, port: 2 });
    expect(crowded.avatars.get("town")).toBeLessThanOrEqual(4);
    expect(crowded.avatars.has("port")).toBe(true);
  });
});

describe("edgesAt", () => {
  it("merges roads between closed areas and drops those inside them", () => {
    const far = edgesAt(geometry, reveal, 0.001);
    expect(far).toHaveLength(1);
    expect(far[0]).toMatchObject({ exact: false, minutes: 9 });
    expect(new Set([far[0].from, far[0].to])).toEqual(
      new Set(["town", "port"]),
    );
  });

  it("draws every road once zoomed in", () => {
    const near = edgesAt(geometry, reveal, 5);
    expect(near.map((edge) => edge.exact)).toEqual(near.map(() => true));
    expect(near).toHaveLength(geometry.edges.length);
  });
});

describe("computeRegions", () => {
  it("makes one closed region per area, parents first", () => {
    const regions = computeRegions(geometry);
    expect(regions.map((region) => region.id).sort()).toEqual(["port", "town"]);
    for (const region of regions) expect(region.path.endsWith("Z")).toBe(true);
  });
});

describe("travelers", () => {
  const record: LocationRecord = {
    placeId: "square",
    since: 0,
    trip: {
      to: "dock",
      departAt: 100,
      arriveAt: 300,
      legs: [{ placeId: "market", at: 200 }],
    },
  } as unknown as LocationRecord;

  it("lists a trip's stops in order", () => {
    expect(routeStops(record)).toEqual(["square", "market", "dock"]);
  });

  it("puts a traveler on the road between stops", () => {
    const a = geometry.nodes.get("square")!;
    const b = geometry.nodes.get("market")!;
    const mid = travelerPoint(record, 150, geometry)!;
    const expected = pointOnCurve(curveBetween(a, b), 0.5);
    expect(mid.x).toBeCloseTo(expected.x);
    expect(mid.y).toBeCloseTo(expected.y);
    expect(travelerPoint(record, 50, geometry)).toBeUndefined();
    expect(travelerPoint(record, 400, geometry)).toBeUndefined();
  });
});

describe("roadPath", () => {
  it("draws the same curve from whichever end it starts", () => {
    const a = { id: "a", x: 0, y: 0 };
    const b = { id: "b", x: 100, y: 0 };
    expect(roadPath(a, b)).toMatch(/^M0\.0 0\.0Q.* 100\.0 0\.0$/);
    expect(roadPath(b, a)).toMatch(/^M100\.0 0\.0Q.* 0\.0 0\.0$/);
    const control = (path: string) => path.split("Q")[1].split(" ").slice(0, 2);
    expect(control(roadPath(a, b))).toEqual(control(roadPath(b, a)));
  });
});

describe("island shapes", () => {
  const town = buildPlaceIndex([
    place("town"),
    place("north", "town"),
    place("east", "town"),
    place("west", "town"),
    place("block", "town"),
    place("shop", "block"),
  ]);
  const at = {
    town: { x: 0, y: 0 },
    north: { x: 0, y: -0.02 },
    east: { x: 0.02, y: 0 },
    west: { x: -0.02, y: 0 },
    block: { x: 0, y: 0.02 },
    shop: { x: 0, y: 0.025 },
  };
  const xs = (path: string) =>
    [...path.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) =>
      Number(m[1]),
    );
  /** The drawn outline: each quadratic piece sampled along its curve. */
  const traced = (path: string) => {
    const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map(Number);
    const points: { x: number; y: number }[] = [];
    let from = { x: numbers[0], y: numbers[1] };
    for (let i = 2; i + 3 < numbers.length; i += 4) {
      const control = { x: numbers[i], y: numbers[i + 1] };
      const to = { x: numbers[i + 2], y: numbers[i + 3] };
      for (let t = 0; t < 1; t += 0.1)
        points.push({
          x:
            (1 - t) ** 2 * from.x + 2 * (1 - t) * t * control.x + t ** 2 * to.x,
          y:
            (1 - t) ** 2 * from.y + 2 * (1 - t) * t * control.y + t ** 2 * to.y,
        });
      from = to;
    }
    return points;
  };
  /** Whether a point is inside a closed outline (even-odd ray casting). */
  const inside = (
    outline: readonly { x: number; y: number }[],
    { x, y }: { x: number; y: number },
  ) => {
    let hit = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const a = outline[i];
      const b = outline[j];
      if (
        a.y > y !== b.y > y &&
        x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
      )
        hit = !hit;
    }
    return hit;
  };
  const island = (moved: typeof at) =>
    computeRegions(computeMapGeometry(town, moved)).find(
      (region) => region.id === "town",
    )!;

  {
    it("stretches only the side a place is dragged out on", () => {
      const before = xs(island(at).path);
      const after = xs(island({ ...at, east: { x: 0.08, y: 0 } }).path);
      // The far side stays where it was; the dragged side reaches out.
      expect(Math.abs(Math.min(...after) - Math.min(...before))).toBeLessThan(
        20,
      );
      expect(Math.max(...after)).toBeGreaterThan(Math.max(...before) + 400);
    });

    it("holds every place inside, and a sub-area's island inside its area's", () => {
      const geometry = computeMapGeometry(town, at);
      const regions = computeRegions(geometry);
      const outer = traced(regions.find((r) => r.id === "town")!.path);
      const inner = traced(regions.find((r) => r.id === "block")!.path);
      for (const id of ["north", "east", "west", "block", "shop"])
        expect(inside(outer, geometry.nodes.get(id)!)).toBe(true);
      for (const point of inner) expect(inside(outer, point)).toBe(true);
    });

    it("tells a point past the island's top from one in it", () => {
      const outer = traced(island(at).path);
      const top = Math.min(...outer.map(({ y }) => y));
      expect(inside(outer, { x: 0, y: top - 10 })).toBe(false);
      expect(inside(outer, { x: 0, y: top + 10 })).toBe(true);
    });
  }
});
