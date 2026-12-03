import { isGuest } from "../identity.ts";
import { personLabel } from "../person-label.ts";

/** Someone a character talked with, and how. */
export interface Company {
  readonly id: string;
  readonly name?: string;
  readonly inPerson: boolean;
  readonly byText: boolean;
}

/** A line as `companyIn` needs it. */
export interface CompanyLine {
  readonly sender: string;
  readonly senderName?: string;
  readonly chatId: string;
  readonly timestamp: number;
}

/** A chat as `companyIn` needs it. */
export interface CompanyChat {
  readonly kind: string;
  readonly members: readonly string[];
}

/**
 * Who `agentId` talked with in these lines: in every chat where they said
 * something, the others who spoke there, and in a two-person chat the other one
 * even unanswered. A conversation they only listened to is left out. In the
 * order they first talked.
 */
export function companyIn(
  agentId: string,
  lines: readonly CompanyLine[],
  chatOf: (chatId: string) => CompanyChat | undefined,
): Company[] {
  const ordered = [...lines].sort((a, b) => a.timestamp - b.timestamp);
  const spoke = new Set(
    ordered.filter((line) => line.sender === agentId).map((l) => l.chatId),
  );
  const people = new Map<string, Company>();
  const meet = (id: string, name: string | undefined, kind: string): void => {
    if (id === agentId) return;
    const known = people.get(id);
    const inPerson = kind === "huddle";
    people.set(id, {
      id,
      ...((name ?? known?.name) ? { name: name ?? known?.name } : {}),
      inPerson: (known?.inPerson ?? false) || inPerson,
      byText: (known?.byText ?? false) || !inPerson,
    });
  };
  for (const line of ordered) {
    if (!spoke.has(line.chatId)) continue;
    const chat = chatOf(line.chatId);
    if (!chat) continue;
    if (line.sender !== agentId) meet(line.sender, line.senderName, chat.kind);
    else if (chat.kind === "direct")
      for (const member of chat.members) meet(member, undefined, chat.kind);
  }
  return [...people.values()];
}

/**
 * `haruka-igusa (in person), mutsuki-asagi (by text)`: ids, as the activity log
 * names people, a guest with their name since nobody can look them up.
 */
export function formatCompany(company: readonly Company[]): string {
  return company
    .map((person) => {
      const who = isGuest(person.id)
        ? personLabel(person.name, person.id)
        : person.id;
      const how =
        person.inPerson && person.byText
          ? "in person and by text"
          : person.inPerson
            ? "in person"
            : "by text";
      return `${who} (${how})`;
    })
    .join(", ");
}
