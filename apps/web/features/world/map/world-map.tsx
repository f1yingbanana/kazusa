"use client";

import type { CharacterSummary } from "@kazusa/client";
import { useQueryState } from "nuqs";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslations } from "use-intl";
import { toast } from "@/ui/toast";
import { useSWRConfig } from "swr";
import { useAccess } from "@/hooks/use-access";
import { useCharacters } from "@/hooks/use-characters";
import { useBackdrop } from "@/hooks/use-scene";
import { useSimNow } from "@/hooks/use-clock";
import {
  useLocationRecord,
  useOccupancy,
  usePlayer,
} from "@/hooks/use-location";
import { useSelection } from "@/hooks/use-selection";
import { useUiStore } from "@/lib/state/ui-store";
import { useShowOnMapAsks } from "./show-on-map";
import { useLiveStore } from "@/lib/live/state";
import {
  MAP_SCALE,
  boundsOf,
  computeMapGeometry,
  coordinatesOf,
  freeSpot,
  shiftPlace,
  type MapGeometry,
  type Point,
} from "@/lib/location/map-layout";
import {
  applyDraft,
  createPlace,
  descendants,
  draftId,
  freshName,
  moveInto,
  pairKey,
  positionsAfter,
  removePlace,
  renamePlace,
  roadsOf,
  setEntry,
  setRoad,
  toEdit,
} from "@/lib/location/map-edit";
import {
  commitEdit,
  pickInEditor,
  redoEdit,
  seedPositions,
  setSaving,
  startEditing,
  stopEditing,
  undoEdit,
  useEditSteps,
  useMapEditStore,
} from "@/lib/state/map-edit-store";
import { usePageLookup } from "@/hooks/use-wiki";
import { AlertDialog, AlertPanel } from "@/ui/dialog";
import { usePageTarget } from "../../wiki/links";
import {
  computeRegions,
  computeReveal,
  edgeMiddle,
  edgesAt,
  isClosed,
  markerFor,
  opensAt,
  planLabels,
  revealAt,
  revealBand,
  roadPath,
  routeStops,
  travelerPoint,
} from "@/lib/location/map-view";
import {
  ancestors,
  areaPath,
  buildPlaceIndex,
  placeName,
  connectionsOf,
  placesOnPlane,
  planesOf,
  positionAt,
  type PlaceIndex,
} from "@/lib/location/places";
import {
  PLACES_KEY,
  isLocationsKey,
  savePlaceEdit,
} from "@/lib/source/location/http";
import { useFormatters } from "@/lib/i18n/format";
import { serializeEntityRef } from "@/lib/state/entity-ref";
import { useWatchlist } from "@/lib/state/preferences-store";
import { markQuietSelection } from "@/lib/state/ui-store";
import {
  Canvas,
  useCanvasCamera,
  type CanvasMoveReason,
  type CanvasViewport as Viewport,
} from "@/ui/canvas";
import { cx } from "@/ui/cx";
import { worldParsers } from "../world-state";
import { LookingAt, MapControls, PlanePicker } from "./map-hud";
import {
  DropHint,
  EditBar,
  EditButton,
  RoadDraft,
  RoadHandle,
  RoadHits,
  useEditLabels,
} from "./map-editor";
import { MapEditCard, type MapEditActions } from "./map-edit-card";
import {
  MapHighlight,
  MapRegions,
  MapRoads,
  type Highlight,
} from "./map-ground";
import {
  AreaLabel,
  CountBubble,
  PersonFace,
  PlaceMarker,
  PEEK_WIDTH,
  PersonPeek,
  PlacePeek,
  RoadTime,
  Traveler,
} from "./map-marker";
import { useNameWidth } from "./measure";
import { trackPointer } from "./track-pointer";
import { useLingering } from "./use-lingering";
import { together, useTalks } from "../talks";

/** Faces drawn at a place before the rest become "+N". */
const SHOWN_PEOPLE = 4;
/** Beyond this many on the road at once, only those you'd look for are drawn. */
const MAX_TRAVELERS = 40;
/**
 * The camera reports zoom in steps: everything that depends on it changes only
 * then.
 */
const ZOOM_STEP = 1.25;
/** At most this often, in ms, does a moving camera re-plan the map. */
const PLAN_EVERY = 100;
/** Roads a peek lists, nearest first. */
const PEEK_ROADS = 3;
const MAX_ZOOM = 2.6;
/** Map units are large: a phone needs to stand far back to see a whole plane. */
const MIN_ZOOM = 0.002;

/**
 * What's drawn: the zoom step, and the canvas box (a screen past each edge)
 * worth rendering.
 */
interface View {
  readonly zoom: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly cx: number;
  readonly cy: number;
}

const stepOf = (zoom: number) =>
  ZOOM_STEP ** Math.round(Math.log(zoom) / Math.log(ZOOM_STEP));

/**
 * The world as a living atlas: areas as islands inside islands, roads between
 * places, and everyone where they are, moving as the clock runs. Positions on
 * it mean nothing to the simulation; they're only where things are drawn.
 */
export function WorldMap({
  places: served,
  members,
  focusPlaceId,
}: {
  places: PlaceIndex;
  /** Whose faces show. The player always does. */
  members: readonly CharacterSummary[];
  /** Fly here when it changes, and start here. */
  focusPlaceId: string | undefined;
}) {
  const t = useTranslations("world.map");
  const fmt = useFormatters();
  const editLabel = useEditLabels();
  const zoomMessage = useCallback(
    (zoom: number) => t("zoomMessage", { percent: Math.round(zoom * 100) }),
    [t],
  );
  const formatWay = useCallback(
    (way: { by: string; minutes: number }) =>
      way.by === "walk"
        ? t("road.onFoot", { minutes: Math.round(way.minutes) })
        : t("road.byMode", { minutes: Math.round(way.minutes), by: way.by }),
    [t],
  );
  const camera = useCanvasCamera();

  const { byId } = useCharacters();
  const { mutate } = useSWRConfig();
  const talks = useTalks();
  // Keyed by the places alone: a typing event changes the talks, not where.
  // Only talks between people: the map stays about who is together.
  const talkingKey = [...talks]
    .filter(([, list]) => list.some(together))
    .map(([placeId]) => placeId)
    .sort()
    .join("\n");
  const talking = useMemo(
    () => new Set(talkingKey ? talkingKey.split("\n") : []),
    [talkingKey],
  );
  const [planeParam, setPlane] = useQueryState(
    "world.plane",
    worldParsers["world.plane"],
  );
  const player = usePlayer();
  const { canManage } = useAccess();
  const [selection, select] = useSelection();
  const watchlist = useWatchlist();
  const locations = useLiveStore((state) => state.locations);
  const now = useSimNow();

  const [view, setView] = useState<View | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredPerson, setHoveredPerson] = useState<string | null>(null);
  const hoverPerson = useCallback((id: string, on: boolean) => {
    setHoveredPerson((current) => (on ? id : current === id ? null : current));
  }, []);
  const [dragging, setDragging] = useState<string | null>(null);
  // Editing, the map drawn is the draft over the map as served.
  const editing = useMapEditStore((state) => state.editing) && canManage;
  const committed = useMapEditStore((state) => state.committed);
  const editPick = useMapEditStore((state) => state.pick);
  const seed = useMapEditStore((state) => state.seed);
  const saving = useMapEditStore((state) => state.saving);
  const world = useMemo(
    () =>
      editing
        ? buildPlaceIndex(
            applyDraft(served.places, {
              ...committed,
              positions: { ...seed, ...committed.positions },
            }),
          )
        : served,
    [editing, served, committed, seed],
  );
  const roadIndex = useMemo(() => roadsOf(world.places), [world]);

  // Each plane is its own map; a place being looked at picks the plane.
  const planes = useMemo(() => planesOf(world), [world]);
  const planeList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const plane of planes.values())
      counts.set(plane, (counts.get(plane) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([plane]) => plane);
  }, [planes]);
  const focusPlane = focusPlaceId ? planes.get(focusPlaceId) : undefined;
  const playerPlane = player.placeId ? planes.get(player.placeId) : undefined;
  const plane =
    planeParam !== null && planeList.includes(planeParam)
      ? planeParam
      : (focusPlane ?? playerPlane ?? planeList[0] ?? "");
  const places = useMemo(
    () => placesOnPlane(world, planes, plane),
    [world, planes, plane],
  );

  const stored = useMemo(() => coordinatesOf(places), [places]);
  // Mid-drag, the map as letting go now would leave it: what's dragged where
  // the pointer is, in the area it would go into, that area grown to hold it.
  const [lift, setLift] = useState<{
    readonly id: string;
    readonly inside: ReadonlySet<string>;
    readonly start: MapGeometry;
    readonly dx: number;
    readonly dy: number;
    readonly into: string | null;
  } | null>(null);
  const settled = useMemo(
    () => computeMapGeometry(places, stored),
    [places, stored],
  );
  const geometry = useMemo(() => {
    if (!lift) return settled;
    const { id, into, start, dx, dy } = lift;
    return computeMapGeometry(
      buildPlaceIndex(
        places.places.map((place) => {
          if (place.id !== id) return place;
          const { parent: _parent, ...rest } = place;
          return into ? { ...rest, parent: into } : rest;
        }),
      ),
      {
        ...start.coordinates,
        ...shiftPlace(
          start,
          start.coordinates,
          id,
          dx / MAP_SCALE,
          dy / MAP_SCALE,
        ),
      },
    );
  }, [lift, settled, places]);
  const regions = useMemo(() => computeRegions(geometry), [geometry]);
  // Where each area would open with nothing competing: how far a flight zooms.
  const thresholds = useMemo(() => computeReveal(geometry), [geometry]);
  const zoom = view?.zoom ?? 0;

  // Editing, what's picked in the editor is the place called out.
  const selectedPlace = editing
    ? editPick?.kind === "place"
      ? editPick.id
      : null
    : selection?.kind === "place"
      ? selection.id
      : null;
  const selectedCharacter =
    selection?.kind === "character" ? selection.id : null;
  // Whoever and wherever the details panel holds stay pinned while its tabs
  // switch between them, so faces don't regroup and the camera stays put.
  const openTabs = useUiStore((state) => state.inspectorTabs);
  const onYou = useUiStore((state) => state.inspectorTab === "you");
  const pickedCharacter =
    (onYou ? openTabs.character : undefined) ??
    selectedCharacter ??
    openTabs.character ??
    null;
  const pinnedPlace = selectedPlace ?? openTabs.place ?? null;

  // Everyone drawn: the folder, plus the player wherever they are.
  const shownIds = useMemo(() => {
    const ids = new Set(members.map((member) => member.id));
    if (player.id) ids.add(player.id);
    return [...ids];
  }, [members, player.id]);
  const occupied = useOccupancy(shownIds);
  const peoplePerPlane = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [placeId, ids] of occupied.at) {
      const on = planes.get(placeId);
      if (on !== undefined) counts.set(on, (counts.get(on) ?? 0) + ids.length);
    }
    return counts;
  }, [occupied, planes]);

  // From the whole world: a road can lead to a place on another plane.
  const nameOf = useCallback((id: string) => placeName(world, id), [world]);
  const measure = useNameWidth();
  const nameWidth = useCallback(
    (id: string) => measure(nameOf(id), "place"),
    [measure, nameOf],
  );
  const areaNameWidth = useCallback(
    (id: string) =>
      measure(
        nameOf(id),
        geometry.nodes.get(id)?.depth === 0 ? "region" : "area",
      ),
    [measure, nameOf, geometry],
  );

  // Everyone inside each place, its inside included: busy places show first.
  const peopleWithin = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [placeId, ids] of occupied.at) {
      for (
        let at: string | undefined = placeId;
        at;
        at = geometry.nodes.get(at)?.parent
      ) {
        counts.set(at, (counts.get(at) ?? 0) + ids.length);
      }
    }
    return counts;
  }, [occupied, geometry]);

  // Whoever is picked stands at their own place, whatever the room.
  const pickedRecord = useLocationRecord(pickedCharacter ?? undefined);
  const pickedPlace =
    pickedRecord && positionAt(pickedRecord, now).kind === "at"
      ? (positionAt(pickedRecord, now) as { placeId: string }).placeId
      : undefined;

  // What shows at this zoom, by room on screen, settled a whole band at once.
  const band = revealBand(zoom);
  // What the editor has picked always shows, however far out.
  // So do places made in this edit: hidden by the zoom, they'd seem lost.
  const editPinned = !editing
    ? ""
    : [
        ...Object.keys(committed.created),
        // What's dragged stays drawn, whatever a zoom mid-drag would hide.
        ...(lift ? [lift.id] : []),
        ...(editPick?.kind === "place"
          ? [editPick.id]
          : editPick?.kind === "road"
            ? [editPick.a, editPick.b]
            : []),
      ].join("\n");
  // Mid-drag, what shows stays what showed when it was picked up: the dragged
  // place would otherwise claim the room of whatever it passes over.
  const revealFrom = lift?.start ?? geometry;
  const reveal = useMemo(
    () =>
      revealAt(revealFrom, {
        zoom: band,
        weight: (id) => peopleWithin.get(id) ?? 0,
        nameWidth,
        pinned: [
          pinnedPlace,
          pickedPlace,
          ...(editPinned ? editPinned.split("\n") : []),
        ].filter((id): id is string => !!id && revealFrom.nodes.has(id)),
      }),
    [
      revealFrom,
      band,
      peopleWithin,
      nameWidth,
      pinnedPlace,
      pickedPlace,
      editPinned,
    ],
  );
  const edges = useMemo(
    () => edgesAt(geometry, reveal, zoom),
    [geometry, reveal, zoom],
  );
  const shown = useCallback((id: string) => reveal.get(id) === 0, [reveal]);

  const watched = useMemo(() => new Set(watchlist), [watchlist]);
  // A stack's order doesn't follow the selection, so picking a face never shuffles it.
  const rank = useCallback(
    (person: CharacterSummary) =>
      person.id === player.id ? 0 : watched.has(person.id) ? 1 : 2,
    [player.id, watched],
  );

  // People count toward the nearest place still shown.
  const clusters = useMemo(() => {
    const here = new Map<string, CharacterSummary[]>();
    for (const [placeId, ids] of occupied.at) {
      if (!geometry.nodes.has(placeId)) continue;
      const shownAt = markerFor(geometry, reveal, placeId, zoom);
      for (const id of ids) {
        const person = byId.get(id);
        if (person) here.set(shownAt, [...(here.get(shownAt) ?? []), person]);
      }
    }
    for (const people of here.values()) {
      people.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    }
    return here;
  }, [occupied, geometry, reveal, zoom, byId, rank]);

  const plan = useMemo(
    () =>
      planLabels({
        geometry,
        regions,
        reveal,
        edges,
        zoom,
        nameOf,
        peopleAt: (id) => clusters.get(id)?.length ?? 0,
        maxAvatars: SHOWN_PEOPLE,
        nameWidth,
        areaNameWidth,
      }),
    [
      geometry,
      regions,
      reveal,
      edges,
      zoom,
      nameOf,
      clusters,
      nameWidth,
      areaNameWidth,
    ],
  );

  const inView = useCallback(
    ({ x, y }: Point) =>
      !view ||
      (x >= view.minX && x <= view.maxX && y >= view.minY && y <= view.maxY),
    [view],
  );

  /*
   * The camera moves every frame without React; React hears about it when the
   * zoom crosses a step or the view drifts a third of a screen from what was
   * rendered, at most every PLAN_EVERY ms while it keeps moving (and once more
   * when it stops), and then renders half a screen past every edge.
   */
  const lastView = useRef<View | null>(null);
  const planned = useRef(0);
  const trailing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // While the whole plane is what's shown, a resize frames it again.
  const showingAll = useRef(false);
  const replan = useCallback(() => {
    {
      const api = camera.current;
      if (!api) return;
      const viewport = api.viewport.get();
      const seen = api.viewport.visible();
      const width = seen.right - seen.left;
      const height = seen.bottom - seen.top;
      const step = stepOf(viewport.zoom);
      const cx = (seen.left + seen.right) / 2;
      const cy = (seen.top + seen.bottom) / 2;
      const last = lastView.current;
      if (
        last &&
        last.zoom === step &&
        Math.abs(last.cx - cx) < width / 3 &&
        Math.abs(last.cy - cy) < height / 3 &&
        seen.left >= last.minX &&
        seen.right <= last.maxX &&
        seen.top >= last.minY &&
        seen.bottom <= last.maxY
      ) {
        return;
      }
      // Half a screen past each edge: the plan is redone well before a pan
      // reaches what wasn't drawn, and fewer markers restyle every frame.
      const next = {
        zoom: step,
        minX: seen.left - width / 2,
        minY: seen.top - height / 2,
        maxX: seen.right + width / 2,
        maxY: seen.bottom + height / 2,
        cx,
        cy,
      };
      lastView.current = next;
      planned.current = performance.now();
      setView(next);
    }
  }, [camera]);
  const onViewportChange = useCallback(
    (_viewport: Viewport, reason: CanvasMoveReason) => {
      if (reason !== "imperative") showingAll.current = false;
      const wait = planned.current + PLAN_EVERY - performance.now();
      if (wait <= 0) {
        clearTimeout(trailing.current);
        trailing.current = undefined;
        replan();
      } else {
        trailing.current ??= setTimeout(() => {
          trailing.current = undefined;
          replan();
        }, wait);
      }
    },
    [replan],
  );
  useEffect(() => () => clearTimeout(trailing.current), []);

  const flyTo = useCallback(
    (id: string) => {
      const node = geometry.nodes.get(id);
      if (!node) return;
      showingAll.current = false;
      camera.current?.flyTo(
        {
          left: node.x - node.radius,
          top: node.y - node.radius,
          right: node.x + node.radius,
          bottom: node.y + node.radius,
        },
        // A step past where an area opens, so its inside shows on landing.
        {
          maxZoom: 1.6,
          minZoom: node.isArea ? opensAt(thresholds, id) * 1.2 : 0,
        },
      );
    },
    [camera, geometry, thresholds],
  );

  const wholeMap = useCallback(() => {
    const top = [...geometry.nodes.values()].filter((n) => n.depth === 0);
    if (top.length === 0) return undefined;
    const box = boundsOf(top);
    return { left: box.minX, top: box.minY, right: box.maxX, bottom: box.maxY };
  }, [geometry]);
  const fitAll = useCallback(
    (animate = true) => {
      const rect = wholeMap();
      if (!rect) return;
      showingAll.current = true;
      // Room past the islands for the names set on their edges.
      const options = { maxZoom: MAX_ZOOM, padding: 88 };
      if (animate) camera.current?.flyTo(rect, options);
      else camera.current?.jumpTo(rect, options);
    },
    [camera, wholeMap],
  );

  // First view: the whole plane, once the canvas is attached, has a size and
  // the map has places. One loop, so renders while loading can't restart it.
  const [ready, setReady] = useState(false);
  const startup = useRef({ fitAll, empty: geometry.order.length === 0 });
  startup.current = { fitAll, empty: geometry.order.length === 0 };
  useEffect(() => {
    if (ready) return;
    let id = 0;
    const attempt = () => {
      const seen = camera.current?.viewport.visible();
      if (!seen || seen.right - seen.left <= 0 || startup.current.empty) {
        id = requestAnimationFrame(attempt);
        return;
      }
      startup.current.fitAll(false);
      setReady(true);
    };
    id = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(id);
  }, [ready, camera]);

  // A pane switch, a turned phone or a drawer changes the canvas's size.
  useEffect(() => {
    const el = camera.current?.surface();
    if (!el) return;
    let width = el.clientWidth;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (showingAll.current) fitAll(false);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [camera, fitAll]);

  // Auto-arrange moves everything: frame it once it's drawn.
  const refit = useRef(false);
  useEffect(() => {
    if (!refit.current) return;
    refit.current = false;
    fitAll();
  }, [geometry, fitAll]);

  // A different plane is a different map: look at all of it.
  const lastPlane = useRef(plane);
  useEffect(() => {
    if (lastPlane.current === plane) return;
    lastPlane.current = plane;
    fitAll(false);
  }, [plane, fitAll]);

  // Each place asked for gets one flight, once its plane is showing and it's
  // on the map, and another each time "On the map" is pressed for it; asking
  // for none shows the whole plane.
  const asks = useShowOnMapAsks();
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ask = focusPlaceId ? `${focusPlaceId}#${asks}` : undefined;
    if (!ready || handled.current === ask) return;
    if (!focusPlaceId) {
      handled.current = undefined;
      fitAll();
      return;
    }
    const on = planes.get(focusPlaceId);
    if (on === undefined) return;
    if (on !== plane) {
      void setPlane(on, { history: "replace" });
      return;
    }
    if (!geometry.nodes.has(focusPlaceId)) return;
    handled.current = ask;
    flyTo(focusPlaceId);
  }, [
    ready,
    focusPlaceId,
    asks,
    planes,
    plane,
    geometry,
    flyTo,
    fitAll,
    setPlane,
  ]);

  /*
   * Picking someone, on the map or in the list beside it, shows where they are:
   * a glide when they're already on screen, a flight when they aren't, close
   * enough that their own place shows, onto their plane if it's another.
   */
  const shownPerson = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || pickedCharacter === shownPerson.current) return;
    if (!pickedCharacter) {
      shownPerson.current = null;
      return;
    }
    const record = locations.get(pickedCharacter);
    const api = camera.current;
    if (!record || !api) return;
    const position = positionAt(record, now);
    const placeId = position.kind === "at" ? position.placeId : position.next;
    const on = planes.get(placeId);
    if (on === undefined) {
      shownPerson.current = pickedCharacter;
      return;
    }
    if (on !== plane) {
      void setPlane(on, { history: "replace" });
      return;
    }
    const point =
      position.kind === "at"
        ? geometry.nodes.get(placeId)
        : travelerPoint(record, now, geometry);
    if (!point) return;
    shownPerson.current = pickedCharacter;
    const current = api.viewport.get().zoom;
    // Past where their place appears, so its name and faces have room.
    const needed =
      position.kind === "at"
        ? Math.min((thresholds.get(placeId) ?? 0) * 1.8, 1.6)
        : 0;
    const spot = {
      left: point.x,
      top: point.y,
      right: point.x,
      bottom: point.y,
    };
    const seen = api.viewport.visible();
    const onScreen =
      point.x > seen.left &&
      point.x < seen.right &&
      point.y > seen.top &&
      point.y < seen.bottom;
    showingAll.current = false;
    if (onScreen && current >= needed) {
      api.reveal(spot, 96);
    } else {
      const zoom = Math.max(current, needed);
      api.flyTo(spot, { minZoom: zoom, maxZoom: zoom });
    }
  }, [
    ready,
    pickedCharacter,
    locations,
    now,
    planes,
    plane,
    setPlane,
    camera,
    geometry,
    thresholds,
  ]);

  // A closed area opens first, quietly; its details come with the click after.
  // One function for the life of the map, reading the newest state, so the
  // hundreds of memoized markers don't all re-render on every zoom step.
  const latestSelect = useRef<(id: string) => void>(() => {});
  latestSelect.current = (id: string) => {
    if (editing) {
      pickInEditor({ kind: "place", id });
      return;
    }
    const ref = { kind: "place", id } as const;
    if (isClosed(reveal, id, zoom)) {
      markQuietSelection(serializeEntityRef(ref));
      flyTo(id);
    }
    void select(ref);
  };
  const onSelect = useCallback((id: string) => latestSelect.current(id), []);
  const onSelectCharacter = useCallback(
    (id: string) => void select({ kind: "character", id }),
    [select],
  );

  /*
   * Editing. Dragging carries a place and everything inside it, and the map
   * shows what letting go would do; let go on another area (or right on a
   * place) and it goes inside that one. The handle beside a picked place draws
   * a road to wherever it's let go.
   */
  const latest = useRef({
    geometry,
    committed,
    world,
    places,
    served,
    roadIndex,
    editLabel,
    t,
  });
  // After commit, so a gesture starts from the markers on screen.
  useLayoutEffect(() => {
    latest.current = {
      geometry,
      committed,
      world,
      places,
      served,
      roadIndex,
      editLabel,
      t,
    };
  });
  // The gesture under way, so a second finger can't start another and Escape
  // or Cancel can end it.
  const gesture = useRef<{ readonly stop: (keep: boolean) => void } | null>(
    null,
  );
  const [dropHint, setDropHint] = useState<{
    left: number;
    top: number;
    text: string;
  } | null>(null);
  // What a drop would go into, or a drawn road would reach.
  const [target, setTarget] = useState<string | null>(null);
  const [roadEnd, setRoadEnd] = useState<Point | null>(null);

  const surfaceAt = useCallback(
    (clientX: number, clientY: number) => {
      const api = camera.current;
      const rect = api?.surface()?.getBoundingClientRect();
      if (!api || !rect) return undefined;
      const { x, y, zoom } = api.viewport.get();
      const left = clientX - rect.left;
      const top = clientY - rect.top;
      return { left, top, x: (left - x) / zoom, y: (top - y) / zoom };
    },
    [camera],
  );

  const onDragStart = useCallback(
    (id: string, event: React.PointerEvent<Element>) => {
      if (event.button !== 0 || gesture.current) return;
      event.stopPropagation();
      if (useMapEditStore.getState().saving) return;
      const { geometry: start, places: index } = latest.current;
      const pointer = { x: event.clientX, y: event.clientY };
      // Measured on the map, so a zoom or pan mid-drag keeps it under the pointer.
      const grabbed = surfaceAt(event.clientX, event.clientY);
      const inside = new Set([id, ...descendants(index, id)]);
      const parentNow = start.nodes.get(id)?.parent ?? null;
      // Its own area and those around it: dropping on them is moving within.
      const above = new Set<string>();
      for (
        let at: string | undefined = parentNow ?? undefined;
        at !== undefined;
        at = start.nodes.get(at)?.parent
      )
        above.add(at);
      let into = parentNow;
      let moved = false;
      let shift = { x: 0, y: 0 };
      gesture.current = {
        stop: trackPointer(event, {
          move: (event) => {
            const at = surfaceAt(event.clientX, event.clientY);
            if (!at || !grabbed) return;
            if (
              !moved &&
              Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <
                3
            )
              return;
            if (!moved) setDragging(id);
            moved = true;
            shift = { x: at.x - grabbed.x, y: at.y - grabbed.y };
            into = dropInto(
              event.clientX,
              event.clientY,
              inside,
              above,
              parentNow,
            );
            setLift({ id, inside, start, dx: shift.x, dy: shift.y, into });
            const changes = into !== parentNow;
            setTarget(changes ? into : null);
            setDropHint(
              changes && into
                ? {
                    left: at.left,
                    top: at.top,
                    text: latest.current.t("editor.dropInto", {
                      area: placeName(latest.current.world, into),
                    }),
                  }
                : null,
            );
          },
          stop: (keep) => {
            gesture.current = null;
            setDragging(null);
            setLift(null);
            setTarget(null);
            setDropHint(null);
            if (!keep || !moved) return;
            const {
              served: base,
              world: now,
              editLabel: labels,
            } = latest.current;
            const name = placeName(now, id);
            // Onto the draft as it is now, an undo made mid-drag included.
            const draft = useMapEditStore.getState().committed;
            // Where it was let go, as the preview showed.
            const positions = {
              ...draft.positions,
              ...shiftPlace(
                start,
                start.coordinates,
                id,
                shift.x / MAP_SCALE,
                shift.y / MAP_SCALE,
              ),
            };
            if (into === parentNow) {
              // Within its area, which grows to hold it; nothing else moves.
              commitEdit({ ...draft, positions }, labels.move(name), {
                pick: { kind: "place", id },
              });
              return;
            }
            commitEdit(
              moveInto(
                { ...draft, positions },
                buildPlaceIndex(
                  applyDraft(base.places, { ...draft, positions }),
                ),
                id,
                into,
                positions[id],
              ),
              labels.into(name, into ? placeName(now, into) : undefined),
              { pick: { kind: "place", id } },
            );
          },
        }),
      };
    },
    [surfaceAt],
  );
  const onNudge = useCallback((id: string, dx: number, dy: number) => {
    const {
      geometry: start,
      committed: from,
      world: now,
      editLabel: labels,
    } = latest.current;
    const shifted = shiftPlace(
      start,
      start.coordinates,
      id,
      dx / MAP_SCALE,
      dy / MAP_SCALE,
    );
    commitEdit(
      {
        ...from,
        positions: {
          ...from.positions,
          ...shifted,
        },
      },
      labels.move(placeName(now, id)),
      { run: `nudge:${id}` },
    );
  }, []);

  const onRoadHandleDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || gesture.current || saving) return;
    if (editPick?.kind !== "place") return;
    event.stopPropagation();
    const from = editPick.id;
    const pointer = { x: event.clientX, y: event.clientY };
    let moved = false;
    let over: string | undefined;
    gesture.current = {
      stop: trackPointer(event, {
        move: (event) => {
          if (
            !moved &&
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 4
          )
            return;
          moved = true;
          const at = surfaceAt(event.clientX, event.clientY);
          over = placeUnder(event.clientX, event.clientY, from);
          const node = over
            ? latest.current.geometry.nodes.get(over)
            : undefined;
          setTarget(over ?? null);
          setRoadEnd(
            node ? { x: node.x, y: node.y } : at ? { x: at.x, y: at.y } : null,
          );
          setDropHint(
            over && at
              ? {
                  left: at.left,
                  top: at.top,
                  text: latest.current.t("editor.roadTo", {
                    place: placeName(latest.current.world, over),
                  }),
                }
              : null,
          );
        },
        stop: (keep) => {
          gesture.current = null;
          setTarget(null);
          setRoadEnd(null);
          setDropHint(null);
          if (!keep) return;
          // A press, not a drag: pick the far end from a list instead.
          if (!moved) pickInEditor({ kind: "place", id: from, focus: "road" });
          else if (over) addRoad(from, over);
        },
      }),
    };
  };

  const pageLookup = usePageLookup();
  const taken = useCallback(
    (id: string) => pageLookup(id)?.id === id,
    [pageLookup],
  );
  // What Save would write, worked out once per edit rather than per frame.
  const pending = useMemo(() => {
    if (!editing) return undefined;
    const after = positionsAfter(served.places, committed, seed);
    return toEdit(
      served.places,
      committed,
      after.positions,
      taken,
      after.moved,
    );
  }, [editing, served, committed, seed, taken]);
  // Places with no position of their own are laid out around the rest, and
  // would shift as the map changes: each is held where it was first drawn.
  useEffect(() => {
    if (!editing) return;
    const onPlane = placesOnPlane(served, planesOf(served), plane);
    const unplaced = onPlane.places.filter(
      (place) => !place.map && !(place.id in seed),
    );
    if (unplaced.length === 0) return;
    const drawn = computeMapGeometry(
      onPlane,
      coordinatesOf(onPlane),
    ).coordinates;
    seedPositions(
      Object.fromEntries(unplaced.map(({ id }) => [id, drawn[id]])),
    );
  }, [editing, served, plane, seed]);
  const changes = pending?.changes ?? 0;
  const steps = useEditSteps();
  const pageTarget = usePageTarget();
  const [asking, setAsking] = useState<"save" | "discard" | null>(null);

  const nameIn = (id: string) => placeName(world, id);
  const servedById = served.byId;
  const pickPlace = (id: string, focus?: "name" | "road") =>
    pickInEditor({ kind: "place", id, ...(focus ? { focus } : {}) });
  // Reads the newest draft: a road drawn by dragging lands after any undo
  // made while drawing it.
  const addRoad = (from: string, to: string) => {
    const { roadIndex: roads, world: now } = latest.current;
    if (roads.has(pairKey(from, to))) {
      pickInEditor({ kind: "road", a: from, b: to });
      return;
    }
    commitEdit(
      setRoad(useMapEditStore.getState().committed, from, to, {
        ways: [{ by: "walk", minutes: 10 }],
      }),
      editLabel.road(placeName(now, from), placeName(now, to)),
      { pick: { kind: "road", a: from, b: to, focus: "minutes" } },
    );
  };
  const addPlaceAt = (near: Point, parent: string | undefined) => {
    const id = draftId((nextDraftPlace += 1));
    const name = freshName(world, t("editor.newPlaceName"));
    const at = freeSpot(geometry, parent, near);
    commitEdit(
      createPlace(committed, {
        id,
        name,
        parent,
        at: { x: at.x / MAP_SCALE, y: at.y / MAP_SCALE },
        plane,
      }),
      editLabel.add(name),
      { pick: { kind: "place", id, focus: "name" } },
    );
  };
  // In the middle of the screen, inside the deepest area open there.
  const addPlaceInView = () => {
    const seen = camera.current?.viewport.visible();
    if (!seen) return;
    const middle = {
      x: (seen.left + seen.right) / 2,
      y: (seen.top + seen.bottom) / 2,
    };
    let parent: string | undefined;
    let depth = -1;
    for (const node of geometry.nodes.values()) {
      if (
        !node.isArea ||
        node.depth <= depth ||
        isClosed(reveal, node.id, zoom)
      )
        continue;
      if (Math.hypot(node.x - middle.x, node.y - middle.y) > node.radius)
        continue;
      parent = node.id;
      depth = node.depth;
    }
    addPlaceAt(middle, parent);
  };
  const removePicked = () => {
    if (editPick?.kind === "place" && world.byId.has(editPick.id)) {
      commitEdit(
        removePlace(
          committed,
          world,
          editPick.id,
          (id) => geometry.coordinates[id],
        ),
        editLabel.remove(nameIn(editPick.id)),
        { pick: null },
      );
    } else if (
      editPick?.kind === "road" &&
      roadIndex.has(pairKey(editPick.a, editPick.b))
    ) {
      commitEdit(
        setRoad(committed, editPick.a, editPick.b, null),
        editLabel.noRoad(nameIn(editPick.a), nameIn(editPick.b)),
        { pick: null },
      );
    }
  };
  // Inside another area, next to its open space, everything in it along.
  const putInto = (id: string, parent: string | null) => {
    let next = committed;
    const node = parent ? geometry.nodes.get(parent) : undefined;
    const at = geometry.coordinates[id];
    const self = geometry.nodes.get(id);
    // A place on its own fits a free spot; an area, with all inside it, lands
    // on the new one's open space and pushes its way out.
    const spot =
      node && self && !self.isArea ? freeSpot(geometry, parent!, node) : node;
    if (spot && at) {
      const dx = spot.x / MAP_SCALE - at.x;
      const dy = spot.y / MAP_SCALE - at.y;
      next = {
        ...next,
        positions: {
          ...next.positions,
          ...shiftPlace(geometry, geometry.coordinates, id, dx, dy),
        },
      };
    }
    commitEdit(
      moveInto(next, world, id, parent, at),
      editLabel.into(nameIn(id), parent ? nameIn(parent) : undefined),
    );
  };
  const arrangeInside = (id: string) => {
    const inside = descendants(places, id);
    const kept = Object.fromEntries(
      Object.entries(geometry.coordinates).filter(([key]) => !inside.has(key)),
    );
    const solved = computeMapGeometry(places, kept).coordinates;
    commitEdit(
      {
        ...committed,
        positions: {
          ...committed.positions,
          ...Object.fromEntries([...inside].map((key) => [key, solved[key]])),
        },
      },
      editLabel.arrangeInside(nameIn(id)),
    );
  };
  const autoArrange = () => {
    // Solved as if no page had a position, then held as the draft until saved.
    commitEdit(
      {
        ...committed,
        positions: {
          ...committed.positions,
          ...computeMapGeometry(places, {}).coordinates,
        },
      },
      editLabel.arrangeMap,
    );
    refit.current = true;
  };
  const send = async () => {
    if (!pending || useMapEditStore.getState().saving) return;
    setAsking(null);
    setSaving(true);
    // Only this session's editor is this save's to close or unlock.
    const session = useMapEditStore.getState().session;
    const mine = () => useMapEditStore.getState().session === session;
    try {
      const result = await savePlaceEdit(pending.edit);
      await mutate([PLACES_KEY]);
      void mutate(isLocationsKey);
      if (mine()) stopEditing();
      const moved = result.relocated.length;
      const relocatedText = moved
        ? t("editor.saveRelocated", { count: moved })
        : "";
      const skippedText = result.skipped.length
        ? t("editor.saveSkipped", { places: fmt.list(result.skipped) })
        : "";
      toast.success(t("editor.saveSuccess"), {
        description:
          relocatedText && skippedText
            ? t("editor.saveDescriptionBoth", {
                relocated: relocatedText,
                skipped: skippedText,
              })
            : relocatedText || skippedText || undefined,
      });
    } catch (error) {
      if (mine()) setSaving(false);
      toast.error(t("editor.saveError"), {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };
  const save = async () => {
    if (!pending || pending.writes === 0 || saving || gesture.current) return;
    if (pending.edit.remove.length > 0) {
      setAsking("save");
      return;
    }
    await send();
  };
  const cancel = () => {
    if (saving) return;
    gesture.current?.stop(false);
    if (pending?.writes) setAsking("discard");
    else stopEditing();
  };

  const keys = useRef({
    save,
    removePicked,
    addPlaceInView,
    pick: editPick,
    asking,
  });
  useLayoutEffect(() => {
    keys.current = {
      save,
      removePicked,
      addPlaceInView,
      pick: editPick,
      asking,
    };
  });
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      const { save, removePicked, addPlaceInView, pick, asking } = keys.current;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      // A save under way holds the draft still: nothing here would land.
      if (useMapEditStore.getState().saving) return;
      if (mod && key === "s") {
        event.preventDefault();
        if (!asking) void save();
        return;
      }
      if (event.key === "Escape" && gesture.current) {
        event.preventDefault();
        gesture.current.stop(false);
        return;
      }
      const at = event.target as Element | null;
      if (
        at?.closest?.(
          "input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]",
        )
      )
        return;
      // Mid-drag, the drag's own Escape is the way back.
      if (gesture.current) return;
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoEdit();
        else undoEdit();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        redoEdit();
        return;
      }
      if (mod || event.altKey) return;
      if ((event.key === "Delete" || event.key === "Backspace") && pick) {
        event.preventDefault();
        removePicked();
      } else if (key === "n") {
        event.preventDefault();
        addPlaceInView();
      } else if (event.key === "Escape" && pick) {
        pickInEditor(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);
  // A place picked elsewhere while editing (search, the list beside the map)
  // is the one to edit: shown, and open in the editor's card rather than the
  // details panel, which would leave the map no room.
  const pickedOutside = selection?.kind === "place" ? selection.id : null;
  const outside = useRef({ flyTo, select });
  useLayoutEffect(() => {
    outside.current = { flyTo, select };
  });
  // Picked from afar, it's flown to once the card is up, not glided to.
  const flyNext = useRef<string | null>(null);
  useEffect(() => {
    if (!editing || !pickedOutside) return;
    flyNext.current = pickedOutside;
    pickInEditor({ kind: "place", id: pickedOutside });
    void outside.current.select(null);
  }, [editing, pickedOutside]);

  // The editor's card covers the map's right side: flights to a place and
  // picks keep it out from under the card.
  const cardRef = useRef<HTMLDivElement | null>(null);
  // A pick whose place or road an undo took away is dropped, card and all.
  const pickAlive =
    editPick?.kind === "place"
      ? world.byId.has(editPick.id)
      : editPick?.kind === "road"
        ? roadIndex.has(pairKey(editPick.a, editPick.b))
        : false;
  useEffect(() => {
    if (editing && editPick && !pickAlive) pickInEditor(null);
  }, [editing, editPick, pickAlive]);
  const hasCard = editing && pickAlive;
  useEffect(() => {
    const api = camera.current;
    const card = cardRef.current;
    const surface = api?.surface();
    if (!api || !hasCard || !card || !surface) {
      api?.cover(0);
      return;
    }
    const measure = () =>
      api.cover(
        surface.getBoundingClientRect().right -
          card.getBoundingClientRect().left +
          8,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    observer.observe(surface);
    return () => {
      observer.disconnect();
      api.cover(0);
    };
  }, [camera, hasCard]);
  // A pick the card would hide moves into view beside it.
  const pickedId = editing && editPick?.kind === "place" ? editPick.id : null;
  // Where it is, so a drop or a new area that moves it brings it back in view.
  const pickedNode = pickedId ? geometry.nodes.get(pickedId) : undefined;
  const pickedAt =
    pickedNode && !dragging
      ? `${Math.round(pickedNode.x)},${Math.round(pickedNode.y)}`
      : "";
  useEffect(() => {
    if (!pickedId || !pickedAt) return;
    const frame = requestAnimationFrame(() => {
      if (flyNext.current === pickedId) {
        // To it, standing back far enough that what's around it shows.
        flyNext.current = null;
        const node = latest.current.geometry.nodes.get(pickedId);
        const room = Math.max((node?.radius ?? 0) * 2, 600);
        if (node)
          camera.current?.flyTo(
            {
              left: node.x - room,
              top: node.y - room,
              right: node.x + room,
              bottom: node.y + room,
            },
            { maxZoom: 1.6 },
          );
        return;
      }
      const node = latest.current.geometry.nodes.get(pickedId);
      if (node)
        camera.current?.reveal({
          left: node.x,
          top: node.y,
          right: node.x,
          bottom: node.y,
        });
    });
    return () => cancelAnimationFrame(frame);
  }, [camera, pickedId, pickedAt]);

  // Closing the tab or reloading with edits unsaved asks first.
  useEffect(() => {
    if (changes === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes]);

  // A press on an area's island, not a drag across it, picks the area.
  const press = useRef<{ x: number; y: number } | null>(null);
  const pressed = (event: React.MouseEvent) => {
    const down = press.current;
    return (
      !down || Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 4
    );
  };
  const regionUnder = (event: React.MouseEvent) => {
    for (const el of document.elementsFromPoint(event.clientX, event.clientY)) {
      const id = el.getAttribute("data-region");
      if (id) return id;
    }
    return undefined;
  };
  const regionAt = (event: React.MouseEvent) => {
    if ((event.target as Element).closest("button")) return undefined;
    return pressed(event) ? regionUnder(event) : undefined;
  };
  // Over something of the map's own: a control, a marker, a road.
  const onControl = (event: React.MouseEvent) => {
    const el = event.target as Element;
    return (
      !!el.closest("button, [data-canvas-overlay]") ||
      (!!el.closest("[data-canvas-hold]") && !el.hasAttribute("data-region"))
    );
  };

  const roadsFrom = useCallback(
    (id: string | null): Highlight[] => {
      if (!id) return [];
      return edges.flatMap((edge) => {
        if (edge.from !== id && edge.to !== id) return [];
        const a = geometry.nodes.get(edge.from);
        const b = geometry.nodes.get(edge.to);
        if (!a || !b) return [];
        // Drawn outward from the place, whichever end it is.
        const [start, end] = edge.from === id ? [a, b] : [b, a];
        return [
          {
            key: `${id}:${edge.key}`,
            path: roadPath(start, end),
            ride: edge.by !== "walk",
          },
        ];
      });
    },
    [edges, geometry],
  );
  const picked = useMemo(() => {
    const roads = roadsFrom(selectedPlace);
    if (editPick?.kind === "road") {
      const a = geometry.nodes.get(editPick.a);
      const b = geometry.nodes.get(editPick.b);
      if (a && b)
        roads.push({
          key: `edit:${editPick.a}:${editPick.b}`,
          path: roadPath(a, b),
          ride: false,
        });
    }
    if (pickedRecord?.trip && now < pickedRecord.trip.arriveAt) {
      const stops = routeStops(pickedRecord);
      for (let i = 1; i < stops.length; i += 1) {
        const a = geometry.nodes.get(stops[i - 1]);
        const b = geometry.nodes.get(stops[i]);
        if (!a || !b) continue;
        const road = edges.find(
          (edge) =>
            (edge.from === a.id && edge.to === b.id) ||
            (edge.from === b.id && edge.to === a.id),
        );
        roads.push({
          key: `route:${a.id}:${b.id}`,
          path: roadPath(a, b),
          ride: road ? road.by !== "walk" : true,
        });
      }
    }
    return roads;
  }, [roadsFrom, selectedPlace, pickedRecord, now, geometry, edges, editPick]);
  const hoverRoads = useMemo(
    () =>
      hovered && hovered !== selectedPlace && !editing
        ? roadsFrom(hovered)
        : [],
    [hovered, selectedPlace, editing, roadsFrom],
  );

  // Times on the roads of the picked place; the hovered one's are in its peek.
  const timeLabels = edges.flatMap((edge) => {
    if (!edge.exact) return [];
    const isCalled =
      selectedPlace !== null &&
      (edge.from === selectedPlace || edge.to === selectedPlace);
    if (!isCalled && !plan.times.has(edge.key)) return [];
    const point = edgeMiddle(edge, geometry);
    if (!point || !inView(point)) return [];
    return [
      {
        key: edge.key,
        point,
        called: isCalled,
        text: formatWay({ by: edge.by, minutes: edge.minutes }),
      },
    ];
  });

  const travelers = occupied.traveling
    .flatMap((id) => {
      const person = byId.get(id);
      const record = locations.get(id);
      if (!person || !record) return [];
      const point = travelerPoint(record, now, geometry);
      return point ? [{ person, point }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.person.id === pickedCharacter) -
          Number(a.person.id === pickedCharacter) ||
        rank(a.person) - rank(b.person),
    )
    .slice(0, MAX_TRAVELERS);

  // The area the camera's centre is inside, deepest open one first.
  const trail = useMemo(() => {
    if (!view) return [];
    let best: string | undefined;
    let depth = -1;
    for (const node of geometry.nodes.values()) {
      if (
        !node.isArea ||
        isClosed(reveal, node.id, view.zoom) ||
        node.depth <= depth
      )
        continue;
      if (Math.hypot(node.x - view.cx, node.y - view.cy) > node.radius)
        continue;
      best = node.id;
      depth = node.depth;
    }
    return best ? [...ancestors(places, best).reverse(), best].map(nameOf) : [];
  }, [view, geometry, reveal, places, nameOf]);

  const peek =
    hovered && !editing && !dragging ? geometry.nodes.get(hovered) : undefined;
  const peekPeople = peek ? (clusters.get(peek.id) ?? []) : [];
  const peekPicture = useBackdrop(peek?.id)?.url;
  const peekRoads = useMemo(() => {
    if (!peek) return [];
    return connectionsOf(world, peek.id)
      .flatMap(({ to, ways }) => {
        const way = ways[0];
        return way ? [{ to, way }] : [];
      })
      .sort((a, b) => a.way.minutes - b.way.minutes)
      .map(({ to, way }) => ({
        to,
        name: nameOf(to),
        text: formatWay(way),
      }));
  }, [peek, world, nameOf, formatWay]);

  const positionOf = useCallback(
    (id: string) => {
      const node = geometry.nodes.get(id);
      return node ? { x: node.x, y: node.y } : undefined;
    },
    [geometry],
  );

  // Steady callbacks, so the controls don't re-render on every zoom step.
  const zoomIn = useCallback(() => camera.current?.zoomBy(1.5), [camera]);
  const zoomOut = useCallback(() => camera.current?.zoomBy(1 / 1.5), [camera]);
  const fitAllAnimated = useCallback(() => fitAll(), [fitAll]);
  const playerSpot =
    player.placeId && geometry.nodes.has(player.placeId)
      ? player.placeId
      : undefined;
  const findMe = useMemo(
    () => (playerSpot ? () => flyTo(playerSpot) : undefined),
    [playerSpot, flyTo],
  );

  // The surface's handlers read the newest state through one ref, so the
  // canvas's options never change and ui-sdk never re-syncs its parts.
  const surface = useRef({
    editing,
    selection,
    regionAt,
    regionUnder,
    pressed,
    onControl,
    surfaceAt,
    addPlaceAt,
    flyTo,
    select,
  });
  useLayoutEffect(() => {
    surface.current = {
      editing,
      selection,
      regionAt,
      regionUnder,
      pressed,
      onControl,
      surfaceAt,
      addPlaceAt,
      flyTo,
      select,
    };
  });
  const onSurfacePointerDown = useCallback((event: React.PointerEvent) => {
    press.current = { x: event.clientX, y: event.clientY };
  }, []);
  const onSurfaceClick = useCallback(
    (event: React.MouseEvent) => {
      const map = surface.current;
      if (map.editing) {
        // A press on an island picks its area; on open ground, nothing.
        if (map.onControl(event) || !map.pressed(event)) return;
        const id = map.regionUnder(event);
        pickInEditor(id ? { kind: "place", id } : null);
        return;
      }
      const id = map.regionAt(event);
      if (id) onSelect(id);
    },
    [onSelect],
  );
  const onSurfaceDoubleClick = useCallback((event: React.MouseEvent) => {
    const map = surface.current;
    if (map.editing) {
      if (map.onControl(event)) return;
      const at = map.surfaceAt(event.clientX, event.clientY);
      if (at) map.addPlaceAt(at, map.regionUnder(event));
      return;
    }
    const id = map.regionAt(event);
    if (id) map.flyTo(id);
  }, []);
  const onSurfaceKeyDown = useCallback((event: React.KeyboardEvent) => {
    const { selection, editing, select } = surface.current;
    if (event.key === "Escape" && selection && !editing) {
      event.preventDefault();
      void select(null);
    }
  }, []);

  // What's drawn, plus what just left it, so leaving can animate.
  const regionsShown = useLingering(
    useMemo(
      () => regions.filter((region) => shown(region.id)),
      [regions, shown],
    ),
    (region) => region.id,
    350,
  );
  const markers = useLingering(
    useMemo(
      () =>
        geometry.order.filter(
          (id) => shown(id) && inView(geometry.nodes.get(id)!),
        ),
      [geometry, shown, inView],
    ),
    (id) => id,
    250,
  );
  const areaLabels = useLingering(
    regions.flatMap((region) => {
      const spot =
        plan.areaNames.get(region.id) ??
        (selectedPlace === region.id ? region.top : undefined);
      return spot && inView(spot) ? [{ region, spot }] : [];
    }),
    ({ region }) => region.id,
    300,
  );

  // Each seated person drawn on their own in the stack of the place they count
  // toward; the rest of a crowd is only its count.
  const [reaching, setReaching] = useState<string | null>(null);
  const reachTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const reach = useCallback((placeId: string, on: boolean) => {
    clearTimeout(reachTimer.current);
    if (on) setReaching(placeId);
    // A moment's grace, so moving from one face to the next doesn't fold the stack.
    else reachTimer.current = setTimeout(() => setReaching(null), 140);
  }, []);
  const stacks = useMemo(() => {
    const faces: {
      person: CharacterSummary;
      placeId: string;
      x: number;
      y: number;
      dx: number;
      dy: number;
      layer: number;
    }[] = [];
    const counts: {
      placeId: string;
      x: number;
      y: number;
      dx: number;
      dy: number;
      layer: number;
      count: number;
      plus: boolean;
    }[] = [];
    for (const [placeId, people] of clusters) {
      const node = geometry.nodes.get(placeId);
      if (!node || !shown(placeId) || !inView(node)) continue;
      // Someone picked always has a face here, room or not.
      const picked = people.some((person) => person.id === pickedCharacter);
      const fits = Math.max(plan.avatars.get(placeId) ?? 0, picked ? 1 : 0);
      // A count of one ("1", "+1") says less than the face it hides.
      const room = people.length === fits + 1 ? fits + 1 : fits;
      const seated = facesShown(people, room, pickedCharacter);
      const extra = people.length - seated.length;
      const slots = seated.length + (extra > 0 ? 1 : 0);
      const step = reaching === placeId ? 31 : 15;
      const seat = (i: number) => (i - (slots - 1) / 2) * step;
      const dy = plan.names.has(placeId) ? 30 : 14;
      seated.forEach((person, i) =>
        faces.push({
          person,
          placeId,
          x: node.x,
          y: node.y,
          dx: seat(i),
          dy,
          layer: i + 2,
        }),
      );
      if (extra > 0) {
        counts.push({
          placeId,
          x: node.x,
          y: node.y,
          dx: seat(slots - 1),
          dy,
          layer: slots + 2,
          count: extra,
          plus: seated.length > 0,
        });
      }
    }
    return { faces, counts };
  }, [clusters, geometry, shown, inView, plan, pickedCharacter, reaching]);

  // Whoever's face is under the pointer, wherever it's drawn.
  const personPeek = (() => {
    if (!hoveredPerson || editing || dragging) return undefined;
    const record = locations.get(hoveredPerson);
    const position = record ? positionAt(record, now) : undefined;
    const where =
      position?.kind === "traveling"
        ? t("personPeek.onTheWayTo", {
            place: nameOf(position.trip.to),
            duration: fmt.duration(position.trip.arriveAt - now),
          })
        : position
          ? t("personPeek.atPlace", { place: nameOf(position.placeId) })
          : "";
    const face = stacks.faces.find(({ person }) => person.id === hoveredPerson);
    if (face) {
      return {
        person: face.person,
        x: face.x,
        y: face.y,
        offset: { dx: face.dx, dy: face.dy + 14, gap: FACE_REACH },
        where:
          where || t("personPeek.atPlace", { place: nameOf(face.placeId) }),
      };
    }
    const traveler = travelers.find(
      ({ person }) => person.id === hoveredPerson,
    );
    if (!traveler) return undefined;
    return {
      person: traveler.person,
      x: traveler.point.x,
      y: traveler.point.y,
      offset: { gap: FACE_REACH },
      where,
    };
  })();

  const nameOfServed = (id: string) => placeName(served, id);
  // The map with every draft edit but the deletions: where each deleted
  // place's people go once the save has moved things.
  const kept = useMemo(
    () =>
      editing && committed.removed.length
        ? buildPlaceIndex(
            applyDraft(served.places, { ...committed, removed: [] }),
          )
        : undefined,
    [editing, served, committed],
  );
  // Who is in each place a save would delete, and where they'd go.
  const leaving = (pending?.edit.remove ?? []).flatMap((id) => {
    const people = occupied.at.get(id)?.length ?? 0;
    if (!people) return [];
    const up = ancestors(kept ?? served, id).find(
      (area) => !pending!.edit.remove.includes(area),
    );
    return [{ id, people, to: up ? nameOfServed(up) : null }];
  });
  const pickRoad = useCallback(
    (a: string, b: string) => pickInEditor({ kind: "road", a, b }),
    [],
  );
  const editActions: MapEditActions = {
    rename: (id, name) =>
      commitEdit(
        renamePlace(committed, servedById, id, name),
        editLabel.rename(servedById.get(id)?.name ?? name),
        { run: `name:${id}` },
      ),
    moveInto: putInto,
    setEntry: (id, minutes) =>
      commitEdit(setEntry(committed, id, minutes), editLabel.walk(nameIn(id)), {
        run: `entry:${id}`,
      }),
    addRoad,
    changeRoad: (a, b, road, label, run) =>
      commitEdit(setRoad(committed, a, b, road), label, {
        ...(run ? { run: `road:${pairKey(a, b)}:${run}` } : {}),
      }),
    arrangeInside,
    openPage: (id) => pageTarget({ id, kind: "concept" }).open(),
    remove: removePicked,
    pick: pickInEditor,
  };

  // Which map, and where on it the camera is: the same in both modes.
  const whereabouts = (
    <>
      {planeList.length > 1 ? (
        <PlanePicker
          planes={planeList}
          plane={plane}
          people={peoplePerPlane}
          onPlaneChange={(next) => void setPlane(next, { history: "replace" })}
        />
      ) : null}
      <LookingAt trail={trail} />
    </>
  );

  return (
    <Canvas
      label={t("canvasLabel")}
      zoomOnScroll
      aria-roledescription={t("roleDescription")}
      camera={camera}
      maxZoom={MAX_ZOOM}
      minZoom={MIN_ZOOM}
      positionOf={positionOf}
      zoomMessage={zoomMessage}
      onViewportChange={onViewportChange}
      onHoveredChange={setHovered}
      onHome={fitAllAnimated}
      onPointerDownCapture={onSurfacePointerDown}
      onClick={onSurfaceClick}
      onDoubleClick={onSurfaceDoubleClick}
      onKeyDown={onSurfaceKeyDown}
      className={cx(
        editing ? "cursor-default" : "cursor-grab active:cursor-grabbing",
      )}
      ground={
        <>
          <MapRegions
            regions={regionsShown}
            selectedId={selectedPlace}
            targetId={target}
            hoveredId={hovered}
            arranging={editing}
            carried={lift?.inside}
            onDragStart={onDragStart}
          />

          <MapRoads edges={edges} geometry={geometry} />
          {editing ? (
            <RoadHits edges={edges} geometry={geometry} onPick={pickRoad} />
          ) : null}

          <MapHighlight roads={hoverRoads} tone="hover" />
          <MapHighlight roads={picked} tone="pick" />
          {roadEnd &&
          editPick?.kind === "place" &&
          geometry.nodes.has(editPick.id) ? (
            <RoadDraft from={geometry.nodes.get(editPick.id)!} to={roadEnd} />
          ) : null}
        </>
      }
      overlay={
        <>
          {editing ? (
            <div className="pointer-events-none absolute inset-x-3 top-3 bottom-44 z-20 flex flex-col gap-2">
              <div data-canvas-overlay="" className="pointer-events-auto">
                <EditBar
                  summary={pending!.summary}
                  changes={changes}
                  writes={pending?.writes ?? 0}
                  undo={steps.undo}
                  redo={steps.redo}
                  onUndo={() => {
                    gesture.current?.stop(false);
                    undoEdit();
                  }}
                  onRedo={() => {
                    gesture.current?.stop(false);
                    redoEdit();
                  }}
                  onAddPlace={addPlaceInView}
                  onAutoArrange={autoArrange}
                  saving={saving}
                  onClose={cancel}
                  onSave={save}
                />
              </div>
              <div className="flex min-h-0 flex-1 items-start justify-between gap-2">
                <div
                  data-canvas-overlay=""
                  className="pointer-events-auto flex min-w-0 flex-col items-start gap-2"
                >
                  {whereabouts}
                </div>
                {hasCard && editPick ? (
                  <div
                    ref={cardRef}
                    inert={saving}
                    data-canvas-overlay=""
                    className="pointer-events-auto flex max-h-full min-h-0 min-w-0"
                  >
                    <MapEditCard
                      pick={editPick}
                      world={world}
                      plane={places}
                      roads={roadIndex}
                      actions={editActions}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start justify-between gap-2 *:pointer-events-auto">
              <div className="flex min-w-0 flex-col items-start gap-2">
                {whereabouts}
              </div>
              {canManage ? <EditButton onClick={startEditing} /> : null}
            </div>
          )}

          <DropHint hint={dropHint} />

          <MapControls
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onFit={fitAllAnimated}
            onFindMe={findMe}
          />

          <AlertDialog
            open={asking !== null}
            onOpenChange={(open) => {
              if (!open) setAsking(null);
            }}
          >
            {asking === "discard" ? (
              <AlertPanel
                danger
                title={t("editor.discardDialog.title")}
                description={null}
                onConfirm={() => {
                  setAsking(null);
                  stopEditing();
                }}
              />
            ) : asking === "save" && pending ? (
              <AlertPanel
                danger
                title={
                  pending.edit.remove.length === 1
                    ? t("editor.deleteDialog.titleOne", {
                        place: nameOfServed(pending.edit.remove[0]),
                      })
                    : t("editor.deleteDialog.titleMany", {
                        count: pending.edit.remove.length,
                      })
                }
                description={
                  leaving.length
                    ? leaving
                        .map(({ id, people, to }) =>
                          to
                            ? t("editor.deleteDialog.movingToPlace", {
                                count: people,
                                place: nameOfServed(id),
                                destination: to,
                              })
                            : t("editor.deleteDialog.movingToNearest", {
                                count: people,
                                place: nameOfServed(id),
                              }),
                        )
                        .join(" ")
                    : null
                }
                agentConfirm="Deletes place pages for good."
                onConfirm={() => {
                  setAsking(null);
                  void send();
                }}
              />
            ) : null}
          </AlertDialog>
        </>
      }
    >
      {areaLabels.map(({ item: { region, spot }, leaving }) => (
        <AreaLabel
          key={`label:${region.id}`}
          id={region.id}
          name={nameOf(region.id)}
          x={spot.x}
          y={spot.y}
          depth={region.depth}
          leaving={leaving}
          selected={selectedPlace === region.id}
          onSelect={onSelect}
        />
      ))}

      {timeLabels.map(({ key, point, called: isCalled, text }) => (
        <RoadTime
          key={`time:${key}`}
          x={point.x}
          y={point.y}
          text={text}
          called={isCalled}
        />
      ))}

      {markers.map(({ item: id, leaving }) => {
        const node = geometry.nodes.get(id);
        if (!node) return null;
        const people = clusters.get(id) ?? [];
        // An area's name is on its island, unless there was no room for it.
        const labeled =
          !leaving &&
          (plan.names.has(id) ||
            ((id === hovered || id === selectedPlace) &&
              !plan.areaNames.has(id)));
        const playerHere = people.some((person) => person.id === player.id);
        return (
          <PlaceMarker
            key={id}
            id={id}
            name={nameOf(id)}
            x={node.x}
            y={node.y}
            leaving={leaving}
            isArea={node.isArea}
            labeled={labeled}
            count={people.length}
            occupied={people.length > 0}
            playerHere={playerHere}
            talking={talking.has(id)}
            selected={selectedPlace === id}
            target={target === id}
            arranging={editing}
            dragging={dragging === id}
            onSelect={onSelect}
            onOpen={flyTo}
            onDragStart={onDragStart}
            onNudge={onNudge}
          />
        );
      })}

      {editing &&
      !dragging &&
      editPick?.kind === "place" &&
      geometry.nodes.has(editPick.id) &&
      shown(editPick.id) ? (
        <RoadHandle
          key={`road-from:${editPick.id}`}
          x={geometry.nodes.get(editPick.id)!.x}
          y={geometry.nodes.get(editPick.id)!.y}
          name={nameOf(editPick.id)}
          onPointerDown={onRoadHandleDown}
          onPress={() => pickPlace(editPick.id, "road")}
        />
      ) : null}

      {!editing
        ? stacks.faces.map(({ person, placeId, ...seat }) => (
            <PersonFace
              key={person.id}
              person={person}
              {...seat}
              isPlayer={person.id === player.id}
              selected={selectedCharacter === person.id}
              onSelect={onSelectCharacter}
              placeId={placeId}
              onReach={reach}
              onHover={hoverPerson}
            />
          ))
        : null}

      {!editing
        ? stacks.counts.map(({ placeId, ...count }) => (
            <CountBubble
              key={`more:${placeId}`}
              {...count}
              placeId={placeId}
              onPress={onSelect}
              onReach={reach}
            />
          ))
        : null}

      {!editing
        ? travelers.map(({ person, point }) => (
            <Traveler
              key={person.id}
              person={person}
              x={point.x}
              y={point.y}
              selected={selectedCharacter === person.id}
              onSelect={onSelectCharacter}
              onHover={hoverPerson}
            />
          ))
        : null}
      {peek && !personPeek ? (
        <PlacePeek
          key={`peek:${peek.id}`}
          x={peek.x}
          y={peek.y}
          anchor={peekAnchor(peek, view)}
          name={nameOf(peek.id)}
          path={areaPath(world, peek.id)}
          summary={places.byId.get(peek.id)?.summary ?? ""}
          picture={peekPicture}
          inside={peek.isArea ? (places.children.get(peek.id)?.length ?? 0) : 0}
          roads={peekRoads.slice(0, PEEK_ROADS)}
          moreRoads={Math.max(0, peekRoads.length - PEEK_ROADS)}
          people={peekPeople.slice(0, 5)}
          extra={Math.max(0, peekPeople.length - 5)}
          hint={
            peekPeople.some((person) => person.id === player.id)
              ? t("placePeek.youAreHere")
              : peek.isArea && isClosed(reveal, peek.id, zoom)
                ? t("placePeek.clickToLookInside")
                : undefined
          }
        />
      ) : null}
      {personPeek ? (
        <PersonPeek
          key={`peek:${personPeek.person.id}`}
          x={personPeek.x}
          y={personPeek.y}
          anchor={peekAnchor(personPeek, view, personPeek.offset)}
          person={personPeek.person}
          where={personPeek.where}
          isPlayer={personPeek.person.id === player.id}
          now={now}
        />
      ) : null}
    </Canvas>
  );
}

/** How far a peek sits from what it's about, and from the screen's edges. */
const PEEK_GAP = 18;
const PEEK_MARGIN = 12;
/** Half a face, plus the gap a peek keeps from it. */
const FACE_REACH = 14 + 8;

/**
 * Where a peek sits against a point (shifted by `dx`, `dy` screen pixels, as a
 * face is from its place's dot): `gap` to the right, or to the left when that
 * would run off the screen, or over the point when neither fits; level with it,
 * slid up or down to stay on screen.
 */
function peekAnchor(
  at: Point,
  view: View | null,
  { dx = 0, dy = 0, gap = PEEK_GAP } = {},
): string {
  if (!view) return `${dx + gap}px, calc(${dy}px - 50%)`;
  // The view runs half a screen past each edge.
  const width = ((view.maxX - view.minX) / 2) * view.zoom;
  const height = ((view.maxY - view.minY) / 2) * view.zoom;
  const left = (at.x - view.cx) * view.zoom + width / 2 + dx;
  const top = (at.y - view.cy) * view.zoom + height / 2;
  // Right if it fits, else left; on a map too narrow for either, as far over
  // as it fits.
  const x =
    left + gap + PEEK_WIDTH + PEEK_MARGIN <= width
      ? `${dx + gap}px`
      : left - gap - PEEK_WIDTH - PEEK_MARGIN >= 0
        ? `calc(${dx - gap}px - 100%)`
        : `${Math.max(PEEK_MARGIN, Math.min(left - PEEK_WIDTH / 2, width - PEEK_MARGIN - PEEK_WIDTH)) - (left - dx)}px`;
  const y = `clamp(${PEEK_MARGIN - top}px, calc(${dy}px - 50%), calc(${height - PEEK_MARGIN - top}px - 100%))`;
  return `${x}, ${y}`;
}

/**
 * The faces a stack has room for, in its usual order; someone picked but past
 * the room takes the last seat, so they're always on the map.
 */
function facesShown(
  people: readonly CharacterSummary[],
  room: number,
  picked: string | null,
): CharacterSummary[] {
  const shown = people.slice(0, room);
  const person = picked ? people.find((p) => p.id === picked) : undefined;
  if (room > 0 && person && !shown.includes(person)) shown[room - 1] = person;
  return shown;
}

/** New places' draft ids, never reused while the page is open. */
let nextDraftPlace = 0;

/** The place or area under the pointer, other than `skip`. */
function placeUnder(
  clientX: number,
  clientY: number,
  skip: string,
): string | undefined {
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    if (el.closest("[data-canvas-overlay]")) continue;
    const id =
      el.closest("[data-place]")?.getAttribute("data-place") ??
      el.getAttribute("data-region");
    if (id && id !== skip) return id;
  }
  return undefined;
}

/**
 * Where a dragged place would go. Let go on a place, into that place; on
 * another area's island, into that area. Anywhere else, its own area or the
 * open ground past its edge, it stays in its area, which grows to hold it.
 * What's dragged never counts.
 */
function dropInto(
  clientX: number,
  clientY: number,
  inside: ReadonlySet<string>,
  above: ReadonlySet<string>,
  parent: string | null,
): string | null {
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    if (el.closest("[data-canvas-overlay]")) continue;
    const place = el.closest("[data-place]")?.getAttribute("data-place");
    if (place && !inside.has(place)) return place;
    const island = el.getAttribute("data-region");
    if (island && !inside.has(island))
      return above.has(island) ? parent : island;
  }
  return parent;
}
