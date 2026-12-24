import { isOutsider } from "../identity.ts";
import { cachedStore, type StateStore } from "../state.ts";

/**
 * Two characters on each other's phones. A pair with no record is as the world
 * began: friends when each has always known the other (`knownFromStart`).
 */
export interface Friendship {
  readonly friends: boolean;
  /** Who asked, and when (sim time), until it is answered. */
  readonly asked?: {
    readonly by: string;
    readonly at: number;
    /** Turned down. The one who asked is never told. */
    readonly declined?: true;
  };
  /** Who ended it. The other finds out when a text doesn't go. */
  readonly endedBy?: string;
}

/** What adding or deleting someone came to. */
export type FriendChange =
  | "asked"
  | "accepted"
  | "already-friends"
  | "already-asked"
  | "deleted"
  | "declined"
  | "withdrawn"
  | "not-friends";

/** Someone's friends, and the requests between them and others. */
export interface FriendList {
  readonly friends: readonly string[];
  /** Asked them, and wait for an answer. */
  readonly incoming: readonly string[];
  /** They asked, and wait for one; a request turned down stays here. */
  readonly outgoing: readonly string[];
}

/** An unanswered request can be sent again after this long, in sim time. */
const ASK_AGAIN_MS = 24 * 3_600_000;

const pairKey = (a: string, b: string): string => [a, b].sort().join(":");

export class Friends {
  private readonly store: StateStore<Friendship>;

  constructor(
    store: StateStore<Friendship>,
    /** Whether `a` has always known `b`: a page on them from the start. */
    private readonly knownFromStart: (a: string, b: string) => boolean,
  ) {
    this.store = cachedStore("friends", store);
  }

  async between(a: string, b: string): Promise<Friendship> {
    return (
      (await this.store.lookup(pairKey(a, b))) ?? {
        friends: this.knownFromStart(a, b) && this.knownFromStart(b, a),
      }
    );
  }

  /** Whether they can text: people outside the world aren't asked. */
  async canText(a: string, b: string): Promise<boolean> {
    if (a === b || isOutsider(a) || isOutsider(b)) return true;
    return (await this.between(a, b)).friends;
  }

  /** Ask `other`, or say yes to their request. */
  async add(actor: string, other: string, now: number): Promise<FriendChange> {
    const { friends, asked } = await this.between(actor, other);
    if (friends) return "already-friends";
    if (asked?.by === other) {
      await this.save(actor, other, { friends: true });
      return "accepted";
    }
    if (asked && now - asked.at < ASK_AGAIN_MS) return "already-asked";
    await this.save(actor, other, {
      friends: false,
      asked: { by: actor, at: now },
    });
    return "asked";
  }

  /** End it, turn their request down, or take back your own. */
  async remove(actor: string, other: string): Promise<FriendChange> {
    const { friends, asked } = await this.between(actor, other);
    if (friends) {
      await this.save(actor, other, { friends: false, endedBy: actor });
      return "deleted";
    }
    if (!asked) return "not-friends";
    if (asked.by === other) {
      if (asked.declined) return "not-friends";
      await this.save(actor, other, {
        friends: false,
        asked: { ...asked, declined: true },
      });
      return "declined";
    }
    await this.save(actor, other, { friends: false });
    return "withdrawn";
  }

  async listOf(id: string, others: readonly string[]): Promise<FriendList> {
    const friends: string[] = [];
    const incoming: string[] = [];
    const outgoing: string[] = [];
    for (const other of others) {
      if (other === id) continue;
      const pair = await this.between(id, other);
      if (pair.friends) friends.push(other);
      else if (pair.asked?.by === id) outgoing.push(other);
      else if (pair.asked && !pair.asked.declined) incoming.push(other);
    }
    return { friends, incoming, outgoing };
  }

  private async save(a: string, b: string, pair: Friendship): Promise<void> {
    await this.store.register(pairKey(a, b), pair);
  }
}
