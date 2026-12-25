import type { Sharing } from "@/lib/auth/sharing";
import { buildUrl, postJson, request } from "../http";

export type { Sharing };

/** This server's own routes: who may enter is decided here, not in the world. */
const url = () => buildUrl("/sharing");

export const fetchSharing = () => request<Sharing>(url());

export const setWatching = (watch: boolean) =>
  postJson<Sharing>(url(), { watch });

export const inviteFriend = (name: string) =>
  postJson<Sharing>(url(), { invite: name });

export const removeFriend = (id: string) =>
  postJson<Sharing>(url(), { uninvite: id });
