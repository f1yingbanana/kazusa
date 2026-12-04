import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DRAFT, type MapDraft } from "../location/map-edit";
import {
  commitEdit,
  redoEdit,
  setSaving,
  startEditing,
  stopEditing,
  undoEdit,
  useMapEditStore,
} from "./map-edit-store";

const named = (name: string): MapDraft => ({
  ...EMPTY_DRAFT,
  names: { square: name },
});
const state = () => useMapEditStore.getState();

describe("map edit history", () => {
  afterEach(() => {
    stopEditing();
    vi.useRealTimers();
  });

  it("ignores edits while closed", () => {
    commitEdit(named("Plaza"), "Rename");
    expect(state().committed).toBe(EMPTY_DRAFT);
  });

  it("undoes and redoes, naming each step", () => {
    startEditing();
    commitEdit(named("A"), "Rename to A");
    commitEdit(named("B"), "Rename to B");
    undoEdit();
    expect(state().committed).toEqual(named("A"));
    expect(state().future[0].label).toBe("Rename to B");
    undoEdit();
    expect(state().committed).toBe(EMPTY_DRAFT);
    undoEdit();
    expect(state().committed).toBe(EMPTY_DRAFT);
    redoEdit();
    redoEdit();
    expect(state().committed).toEqual(named("B"));
    expect(state().past.map(({ label }) => label)).toEqual([
      "Rename to A",
      "Rename to B",
    ]);
  });

  it("forgets what was undone once something else is done", () => {
    startEditing();
    commitEdit(named("A"), "A");
    undoEdit();
    commitEdit(named("C"), "C");
    expect(state().future).toEqual([]);
  });

  it("keeps a run of nudges as one step, until it pauses", () => {
    vi.useFakeTimers();
    startEditing();
    commitEdit(named("1"), "Move", { run: "nudge:square" });
    commitEdit(named("2"), "Move", { run: "nudge:square" });
    expect(state().past).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    commitEdit(named("3"), "Move", { run: "nudge:square" });
    expect(state().past).toHaveLength(2);
    undoEdit();
    expect(state().committed).toEqual(named("2"));
  });

  it("numbers each editing session, so a late save can tell it's not its own", () => {
    startEditing();
    const first = state().session;
    stopEditing();
    expect(state().session).toBe(first);
    startEditing();
    expect(state().session).toBe(first + 1);
  });

  it("holds the draft still while a save is under way", () => {
    startEditing();
    commitEdit(named("A"), "A");
    setSaving(true);
    commitEdit(named("B"), "B");
    undoEdit();
    expect(state().committed).toEqual(named("A"));
    expect(state().past).toHaveLength(1);
    setSaving(false);
    undoEdit();
    expect(state().committed).toBe(EMPTY_DRAFT);
  });
});
