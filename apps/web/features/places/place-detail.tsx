"use client";

import {
  BookOpenIcon,
  EllipsisIcon,
  MapIcon,
  MapPinCheckIcon,
  MapPinIcon,
  SpeechIcon,
} from "lucide-react";
import type { CharacterSummary } from "@kazusa/client";
import { parseAsString, useQueryStates } from "nuqs";
import { useMemo } from "react";
import { useCharacters } from "@/hooks/use-characters";
import { useAccess } from "@/hooks/use-access";
import { useChatActions } from "@/hooks/use-chats";
import { useSimNow } from "@/hooks/use-clock";
import { useSelection } from "@/hooks/use-selection";
import { useOffstage } from "@/hooks/use-stage";
import { useLiveStore } from "@/lib/live/state";
import { formatSimDuration } from "@/lib/time/sim";
import { ListRow } from "@/ui/list";
import { useOccupancy, usePlaces, usePlayer } from "@/hooks/use-location";
import { useBackdrop } from "@/hooks/use-scene";
import {
  ancestors,
  connectionsOf,
  headingTo,
  peopleWithin,
  placeName,
} from "@/lib/location/places";
import { BACKDROP_POSITION } from "@/lib/scene/layout";
import { useSources } from "@/lib/source/provider";
import { entityRefParser } from "@/lib/state/entity-ref";
import { setDraftChat } from "@/lib/state/chat-draft";
import { Button, IconButton } from "@/ui/button";
import {
  Detail,
  DetailAbout,
  DetailActions,
  DetailActionsEnd,
  DetailHeader,
  DetailMark,
  DetailPicture,
  DetailSection,
} from "@/ui/detail";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Note } from "@/ui/note";
import { Tooltip } from "@/ui/tooltip";
import { toast } from "@/ui/toast";
import { VisuallyHidden } from "@/ui/visually-hidden";
import { PlaceWays } from "./place-ways";
import { PLACE_PREFIX, useWorldNow, worldParsers } from "../world/world-state";
import { RichText } from "../wiki/links";
import { wikiParsers } from "../wiki/search-params";
import { CharacterAvatar } from "../characters/character-avatar";
import { PlaceChip } from "../entities/chips";
import { PlacePeople } from "../world/place-people";
import { askToShowOnMap } from "../world/map/show-on-map";
import { useTalks } from "../world/talks";
import { rememberTalkOrigin } from "../world/talk-origin";
import { conversationParsers } from "../chats/open";
import { wikiPatch } from "../wiki/open";

/**
 * Laid out like a person: what it is and where it sits, what you can do (go,
 * see it on the map, its wiki page under More), who is there and how to get
 * around.
 */
export function PlaceDetail({
  id,
  onClose,
}: {
  id: string;
  onClose?: () => void;
}) {
  const places = usePlaces();
  const player = usePlayer();
  const { canPlay } = useAccess();
  const { createChat } = useChatActions();
  const { rooms } = useWorldNow();
  const talks = useTalks().get(id) ?? [];
  const [, setParams] = useQueryStates({
    view: parseAsString,
    "world.in": worldParsers["world.in"],
    "world.plane": worldParsers["world.plane"],
    sel: entityRefParser,
    "world.talk": conversationParsers["world.talk"],
    "world.as": conversationParsers["world.as"],
    "world.watch": conversationParsers["world.watch"],
    "world.with": conversationParsers["world.with"],
    ...wikiParsers,
  });
  const { resolved } = useSources();
  const place = places?.byId.get(id);
  const picture = useBackdrop(id)?.url;

  if (!places) return <Note inset="panel">正在加载地点…</Note>;
  if (!place) return <Note inset="panel">{`地图上找不到地点“${id}”。`}</Note>;

  const path = ancestors(places, place.id).reverse();
  const nameOf = (pid: string) => placeName(places, pid);
  const here = player.placeId === place.id;
  const openRoom = (from: Element) => {
    const own = talks.find((talk) => talk.mine);
    const live = own ?? talks.find((talk) => !talk.alone) ?? talks[0];
    const room = rooms.find((entry) => entry.placeId === place.id);
    const members = (room?.members ?? [])
      .filter((member) => member.id !== player.id && member.kind === "agent")
      .map((member) => member.id);
    let talkId = live?.chat.id ?? null;
    let watchId: string | null = null;
    if (here && canPlay && !own && members.length > 0) {
      const chat = createChat({
        type: "huddle",
        name: place.name,
        members: members.slice(0, 99),
        placeId: place.id,
      });
      setDraftChat(chat);
      talkId = chat.id;
    } else if (!talkId && members.length > 0 && !here) {
      watchId = members[0];
    }
    if (!talkId && !watchId) {
      toast.info("这里目前没有可以对话的角色。");
      return;
    }
    rememberTalkOrigin(from);
    void setParams({
      view: "world",
      "world.in": `${PLACE_PREFIX}${place.id}`,
      "world.talk": talkId,
      "world.as": "scene",
      "world.watch": watchId,
      "world.with": null,
    });
  };
  const ways =
    (place.parent ? 1 : 0) +
    (places.children.get(place.id)?.length ?? 0) +
    connectionsOf(places, place.id).length;
  const long = path.length > 2;
  const hiddenPath = path.slice(0, -1);

  return (
    <Detail label={place.name}>
      {picture ? (
        <DetailPicture src={picture} position={BACKDROP_POSITION} />
      ) : null}
      <DetailHeader
        media={
          <DetailMark>
            <MapPinIcon />
          </DetailMark>
        }
        eyebrow={
          path.length ? (
            <nav
              aria-label="内部"
              className="flex min-w-0 items-center gap-1 overflow-hidden text-xs whitespace-nowrap text-ui-soft"
            >
              {long ? (
                <span className="inline-flex min-w-0 items-center gap-1 last:shrink last:overflow-hidden">
                  <Tooltip label={hiddenPath.map(nameOf).join(" › ")}>
                    <span
                      tabIndex={0}
                      className="cursor-help rounded-md px-1 outline-none hover:bg-ui-tint hover:text-ui-ink focus-visible:outline-2 focus-visible:outline-ui-primary"
                    >
                      <span aria-hidden="true">…</span>
                      <VisuallyHidden>
                        {hiddenPath.map(nameOf).join(", ")}
                      </VisuallyHidden>
                    </span>
                  </Tooltip>
                </span>
              ) : null}
              {(long ? path.slice(-1) : path).map((pid, index) => (
                <span
                  key={pid}
                  className="inline-flex min-w-0 items-center gap-1 last:shrink last:overflow-hidden"
                >
                  {index > 0 || long ? <span aria-hidden="true">›</span> : null}
                  <PlaceChip
                    id={pid}
                    bare
                    className="min-w-0 truncate text-xs font-medium text-ui-soft"
                  />
                </span>
              ))}
            </nav>
          ) : null
        }
        title={
          <button
            type="button"
            title="双击进入场景"
            className="text-start select-none hover:text-ui-primary focus-visible:outline-2 focus-visible:outline-ui-primary"
            onDoubleClick={(event) => openRoom(event.currentTarget)}
            onClick={(event) => {
              if (event.detail === 0) openRoom(event.currentTarget);
            }}
          >
            {place.name}
          </button>
        }
        onClose={onClose}
      />

      <DetailActions label={`${place.name}的操作`}>
        <Button
          icon={<SpeechIcon aria-hidden />}
          onClick={(event) => openRoom(event.currentTarget)}
        >
          进入场景
        </Button>
        {here ? (
          <span className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold text-ui-primary inset-ring-[1.5px] inset-ring-ui-primary [&_svg]:size-4">
            <MapPinCheckIcon aria-hidden />
            {"你在这里"}
          </span>
        ) : player.live ? (
          <Button
            tone="primary"
            icon={<MapPinIcon aria-hidden />}
            disabled={!player.moveTo}
            onClick={() => player.moveTo?.(place.id)}
          >
            前往这里
          </Button>
        ) : null}
        <Button
          icon={<MapIcon aria-hidden />}
          onClick={() => {
            // Out of any talk, back to the map, and there even if it was
            // already the place in the link.
            void setParams({
              view: "world",
              "world.in": `${PLACE_PREFIX}${place.id}`,
              "world.plane": null,
              "world.talk": null,
              "world.as": null,
              sel: { kind: "place", id: place.id },
            });
            askToShowOnMap();
          }}
        >
          在地图上查看
        </Button>
        {resolved.wiki === "live" ? (
          <DetailActionsEnd>
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    label={`More for ${place.name}`}
                    title="更多"
                    tone="soft"
                    size="md"
                  />
                }
              >
                <EllipsisIcon aria-hidden />
              </MenuTrigger>
              <MenuContent>
                <MenuItem
                  icon={<BookOpenIcon aria-hidden />}
                  onSelect={() => void setParams(wikiPatch(place.id))}
                >
                  百科页面
                </MenuItem>
              </MenuContent>
            </Menu>
          </DetailActionsEnd>
        ) : null}
      </DetailActions>

      {place.summary ? (
        <DetailAbout>
          <RichText text={place.summary} />
        </DetailAbout>
      ) : null}

      <PlacePeopleSections placeId={place.id} />

      <DetailSection title="通往" meta={ways || undefined}>
        <PlaceWays id={place.id} />
      </DetailSection>
    </Detail>
  );
}

/**
 * Who is here, laid out as the sidebar lays out a place (its talks as groups of
 * the people in them, then everyone else), what's inside it with people in it,
 * and who is on the way here.
 */
function PlacePeopleSections({ placeId }: { placeId: string }) {
  const places = usePlaces();
  const { characters, byId } = useCharacters();
  const [selection, select] = useSelection();
  const ids = useMemo(() => characters.map((c) => c.id), [characters]);
  const occupied = useOccupancy(ids);
  const locations = useLiveStore((state) => state.locations);
  const offstage = useOffstage();
  const now = useSimNow();
  const talks = useTalks().get(placeId) ?? [];
  const arriving = useMemo(
    () =>
      headingTo(
        ids.filter((id) => !offstage.has(id)),
        (id) => locations.get(id),
        placeId,
        now,
      ),
    [ids, offstage, placeId, now, locations],
  );
  if (!places) return null;

  const people = (occupied.at.get(placeId) ?? [])
    .map((id) => byId.get(id))
    .filter((c): c is CharacterSummary => Boolean(c))
    .sort((a, b) => a.name.localeCompare(b.name));
  const inside = (places.children.get(placeId) ?? [])
    .map((id) => ({ id, count: peopleWithin(places, occupied, id).length }))
    .filter(({ count }) => count > 0);
  const pick = (c: CharacterSummary) =>
    void select({ kind: "character", id: c.id });
  const selectedId = selection?.kind === "character" ? selection.id : null;

  return (
    <>
      <DetailSection title="当前在场" meta={people.length || undefined}>
        {people.length ? (
          <div className="-mx-1">
            <PlacePeople
              people={people}
              talks={talks}
              selectedId={selectedId}
              onPick={pick}
            />
          </div>
        ) : (
          <p className="text-[0.8125rem] text-ui-soft">这里没有人在场。</p>
        )}
      </DetailSection>
      {inside.length ? (
        <DetailSection title="内部">
          <ul className="-mx-1 flex flex-col">
            {inside.map(({ id, count }) => (
              <li key={id}>
                <ListRow
                  onClick={() => void select({ kind: "place", id })}
                  title={placeName(places, id)}
                  trailing={
                    <span className="text-xs font-bold text-ui-soft tabular-nums">
                      {count}
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}
      {arriving.length ? (
        <DetailSection title="正往这里赶" meta={arriving.length}>
          <ul className="-mx-1 flex flex-col">
            {arriving.map(({ id, arriveAt }) => {
              const c = byId.get(id);
              return c ? (
                <li key={id}>
                  <ListRow
                    current={selectedId === id}
                    onClick={() => pick(c)}
                    leading={
                      <CharacterAvatar
                        id={c.id}
                        name={c.name}
                        avatarUrl={c.avatarUrl}
                        kind={c.kind}
                      />
                    }
                    title={c.name}
                    trailing={
                      <span className="text-xs font-semibold text-ui-soft tabular-nums">
                        {`${formatSimDuration(Math.max(0, arriveAt - now))}后到达`}
                      </span>
                    }
                  />
                </li>
              ) : null;
            })}
          </ul>
        </DetailSection>
      ) : null}
    </>
  );
}
