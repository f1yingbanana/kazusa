"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import {
  isShelfValue,
  shelfValue,
  SHELVES,
  shelvesOf,
  type IndexNode,
  type Shelf,
  type WikiIndex,
} from "./index-tree";
import { isPlainPress, type PageTarget } from "./links";
import type { PageItem } from "./page";
import { SHELF_ICON } from "./shelf-icon";
import { Tree, TreeRow } from "./tree";

/** The rows that hold a page's own row, outermost first. */
function pathTo(nodes: readonly IndexNode[], page: string | null): string[] {
  if (!page) return [];
  for (const node of nodes) {
    if (node.value === page) return [];
    if (node.children) {
      const below = pathTo(node.children, page);
      if (below.length || node.children.some((child) => child.value === page))
        return [node.value, ...below];
    }
  }
  return [];
}

/**
 * The shelves as a tree: one tab stop, arrows to move, typing to jump. A shelf
 * or an area opens on a press; a page opens. A page on two shelves (a place
 * that is a group) stands on both, with a mark for the other.
 */
export function PageTree<T extends PageItem>({
  index,
  pages,
  label,
  current,
  searching,
  unfolded = [],
  target,
  face,
  onOpen,
}: {
  index: WikiIndex;
  pages: readonly T[];
  label: string;
  current: string | null;
  searching: boolean;
  /** Shelves that start open. */
  unfolded?: readonly Shelf[];
  target: (page: T) => PageTarget;
  /** The picture before a person's name. */
  face: (page: T) => ReactNode;
  onOpen?: (() => void) | undefined;
}) {
  const t = useTranslations("pages");
  const format = useFormatter();
  const byPage = useMemo(
    () => new Map(pages.map((page) => [page.id, page])),
    [pages],
  );
  const [expanded, setExpanded] = useState<string[]>(() => [
    ...(searching || index.items.length === 1
      ? index.items.map((item) => item.value)
      : unfolded.map(shelfValue)),
    ...pathTo(index.items, current),
  ]);
  const shelfKey = index.items.map((item) => item.value).join("\0");
  const [searchKey, setSearchKey] = useState(searching ? shelfKey : "");
  if (searching) {
    if (shelfKey !== searchKey) {
      setSearchKey(shelfKey);
      const next = index.items.map((item) => item.value);
      if (next.some((value) => !expanded.includes(value)))
        setExpanded([...new Set([...expanded, ...next])]);
    }
  } else if (searchKey) {
    setSearchKey("");
  }
  // Opening a page from elsewhere (a link, the palette) unfolds the way to it.
  const [shownFor, setShownFor] = useState(current);
  if (shownFor !== current) {
    setShownFor(current);
    const path = pathTo(index.items, current);
    if (path.some((value) => !expanded.includes(value)))
      setExpanded([...new Set([...expanded, ...path])]);
  }

  const pageOf = (node: IndexNode) =>
    node.page ? byPage.get(node.page) : undefined;
  const values = new Map<string, IndexNode>();
  const walk = (nodes: readonly IndexNode[]) => {
    for (const node of nodes) {
      values.set(node.value, node);
      if (node.children) walk(node.children);
    }
  };
  walk(index.items);

  const rows = (nodes: readonly IndexNode[], shelf?: Shelf): ReactNode =>
    nodes.map((node) => {
      const own =
        isShelfValue(node.value) && !node.page
          ? (node.value.slice(1) as Shelf)
          : undefined;
      const on = own ?? shelf;
      const page = pageOf(node);
      const others = page
        ? shelvesOf(page).filter((other) => other !== on)
        : [];
      return (
        <TreeRow
          key={node.value}
          value={node.value}
          label={own ? t(`shelves.${own}`) : node.label}
          heading={Boolean(own)}
          marked={Boolean(
            page && page.id === current && node.value !== page.id,
          )}
          data={
            page
              ? { "data-page": page.id, "data-shelf": on ?? "" }
              : { "data-shelf": own ?? "" }
          }
          render={page ? <a href={target(page).href} /> : undefined}
          leading={
            own ? (
              <span aria-hidden className="text-ui-primary [&_svg]:size-4">
                {SHELF_ICON[own]}
              </span>
            ) : page?.kind === "person" ? (
              face(page)
            ) : null
          }
          trailing={
            own ? (
              <span className="text-xs font-bold text-ui-soft tabular-nums">
                {index.counts[own]}
              </span>
            ) : others.length ? (
              <span
                className="flex shrink-0 gap-1 text-ui-soft [&_svg]:size-3.5"
                title={t("alsoA", {
                  kinds: format.list(
                    others.map((other) => t(`alsoShelf.${other}`)),
                    { type: "conjunction" },
                  ),
                })}
              >
                {others.map((other) => (
                  <span key={other}>{SHELF_ICON[other]}</span>
                ))}
              </span>
            ) : null
          }
        >
          {node.children ? rows(node.children, on) : undefined}
        </TreeRow>
      );
    });

  return (
    <Tree
      items={index.items}
      aria-label={label}
      mode="none"
      current={current}
      expanded={expanded}
      onExpandedChange={setExpanded}
      expandOnPress
      onAction={(value, { event }) => {
        const node = values.get(value);
        const page = node ? pageOf(node) : undefined;
        if (!page) return;
        if (event instanceof MouseEvent && !isPlainPress(event)) return;
        const { open } = target(page);
        if (open) {
          event?.preventDefault();
          open();
        }
        onOpen?.();
      }}
    >
      {rows(index.items)}
    </Tree>
  );
}

/** How much each shelf holds, for a wiki with no page open. */
export function ShelfTiles({ counts }: { counts: WikiIndex["counts"] }) {
  const t = useTranslations("pages");
  return (
    <ul className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
      {SHELVES.filter((shelf) => counts[shelf]).map((shelf, at) => (
        <li
          key={shelf}
          style={{ animationDelay: `${at * 60}ms` }}
          className="motion-safe:animate-ui-rise"
        >
          <div className="flex h-full flex-col gap-3 rounded-[1.25rem] bg-ui-ground p-4">
            <span className="grid size-9 place-items-center rounded-[0.875rem] bg-ui-surface text-ui-primary shadow-ui [&_svg]:size-4.5">
              {SHELF_ICON[shelf]}
            </span>
            <span className="flex flex-col">
              <span className="text-[1.75rem] leading-none font-extrabold tabular-nums">
                {counts[shelf]}
              </span>
              <span className="text-[0.8125rem] font-bold text-ui-soft">
                {t(`shelves.${shelf}`)}
              </span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
