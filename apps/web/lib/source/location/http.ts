import {
  LocationsResponseSchema,
  MoveResponseSchema,
  PlaceEditResponseSchema,
  PlacesResponseSchema,
  type LocationsResponse,
  type PlaceEdit,
  type PlaceEditResponse,
  type MoveResponse,
  type PlacesResponse,
} from "@kazusa/client";
import { buildUrl, postJson, request } from "../http";

export const PLACES_KEY = "kazusa/places";
export const LOCATIONS_KEY = "kazusa/locations";
export function isPlacesKey(key: unknown) {
  return Array.isArray(key) && key[0] === PLACES_KEY;
}

/** Matches the records snapshot's SWR key, so a reconnect can revalidate it. */
export function isLocationsKey(key: unknown) {
  return Array.isArray(key) && key[0] === LOCATIONS_KEY;
}

export async function fetchPlaces(): Promise<PlacesResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/places"));
  return PlacesResponseSchema.parse(data);
}

/** Saves the map editor's draft to the place pages, all at once. */
export async function savePlaceEdit(
  edit: PlaceEdit,
): Promise<PlaceEditResponse> {
  const data = await postJson<unknown>(buildUrl("/kazusa/places/edit"), edit);
  return PlaceEditResponseSchema.parse(data);
}

export async function fetchLocations(): Promise<LocationsResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/locations"));
  return LocationsResponseSchema.parse(data);
}

/** The player goes straight to a place; the backend knows who the player is. */
export async function movePlayer(placeId: string): Promise<MoveResponse> {
  const data = await postJson<unknown>(buildUrl("/kazusa/move"), { placeId });
  return MoveResponseSchema.parse(data);
}
