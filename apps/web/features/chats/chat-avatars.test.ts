// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createAgent } from "@/ui/agent";
import { ListRow } from "@/ui/list";
import { ChatAvatars, chatFaces } from "./chat-avatars";

afterEach(cleanup);

const members = ["Ada", "Bea", "Cia", "Dee", "Eve"];
const byId = new Map(members.map((id) => [id, { id, name: id }]));

describe("chat avatars", () => {
  it.each(["direct", "group"] as const)(
    "keeps the %s pair's existing faces",
    (type) => {
      const pair = { type, members: members.slice(0, 2) };
      const mine = chatFaces(pair, "Ada", byId);
      expect(mine.grid).toBe(false);
      expect(mine.faces.map((face) => face.id)).toEqual(["Bea"]);
      expect(chatFaces(pair, "", byId).faces.map((face) => face.id)).toEqual(
        pair.members,
      );
    },
  );

  it.each([
    [3, 3, 0],
    [4, 4, 0],
    [5, 3, 2],
    [13, 3, 10],
  ])(
    "represents all %i members, including the viewer",
    (count, shown, more) => {
      const ids = Array.from(
        { length: count },
        (_, i) => members[i] ?? String(i),
      );
      const group = { type: "group" as const, members: ids };
      const icon = chatFaces(group, "Ada", byId);
      expect(icon).toEqual(chatFaces(group, "", byId));
      expect(icon.faces.map((face) => face.id)).toEqual(ids.slice(0, shown));
      expect(icon.grid).toBe(true);
      expect(icon.more).toBe(more);
    },
  );

  it("keeps a missing profile's place and announces the overflow once", () => {
    const group = { type: "group" as const, members: ["unknown", ...members] };
    const icon = chatFaces(group, "Ada", byId);
    expect(icon.faces[0]?.name).toBe("?");
    Element.prototype.checkVisibility = () => true;
    render(
      createElement(ListRow, {
        leading: createElement(ChatAvatars, icon),
        title: "Class",
        onClick: () => {},
      }),
    );
    const labels = createAgent()
      .snapshot()
      .filter((item) => !item.offPage)
      .map((item) => item.label?.replace(/\s/g, ""));
    expect(labels).toEqual(["?AdaBea+3Class"]);
  });
});
