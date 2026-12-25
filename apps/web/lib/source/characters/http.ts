import {
  BrainAbortResponseSchema,
  type BrainAbortResponse,
  CharacterCreateResponseSchema,
  type CharacterCreatePayload,
  type CharacterCreateResponse,
  CharactersResponseSchema,
  type DeletedCharacter,
  DeletedCharactersResponseSchema,
  type CharacterSummary,
  type WikiEditResult,
  WikiEditResultSchema,
} from "@kazusa/client";
import { buildUrl, request, postJson } from "../http";

export async function fetchCharacters(): Promise<CharacterSummary[]> {
  const data = await request<unknown>(buildUrl("/kazusa/characters"));
  return CharactersResponseSchema.parse(data).characters;
}

/** Stop current generation; delivered messages and pending input are retained. */
export async function abortCharacterBrain(
  agentId: string,
): Promise<BrainAbortResponse> {
  return BrainAbortResponseSchema.parse(
    await postJson<unknown>(buildUrl("/kazusa/brain/abort"), { agentId }),
  );
}

/** A new character: their page, their workspace, offstage in the cast. */
export async function createCharacter(
  payload: CharacterCreatePayload,
): Promise<CharacterCreateResponse> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/character/create"),
    payload,
  );
  return CharacterCreateResponseSchema.parse(data);
}

/** Takes a character out of the world, kept to be restored. */
export async function deleteCharacter(id: string): Promise<WikiEditResult> {
  return WikiEditResultSchema.parse(
    await postJson<unknown>(buildUrl("/kazusa/character/delete"), { id }),
  );
}

export async function restoreCharacter(id: string): Promise<void> {
  await postJson<unknown>(buildUrl("/kazusa/character/restore"), { id });
}

/** Who can be restored, the latest deleted first. */
export async function fetchDeletedCharacters(): Promise<DeletedCharacter[]> {
  const data = await request<unknown>(buildUrl("/kazusa/characters/deleted"));
  return DeletedCharactersResponseSchema.parse(data).characters;
}
