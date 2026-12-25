import { timingSafeEqual } from "node:crypto";
import {
  accessForRole,
  parseAuthMode,
  PROXY_SECRET_HEADER,
  RoleSchema,
  VIEWER_ROLE_HEADER,
  WORLD_ID_HEADER,
  type Access,
} from "@kazusa/client";
import { isSameOrigin } from "../same-origin";
import {
  checkGatewayToken,
  hasOwner,
  ownerSessionIssued,
} from "./owner-session";
import { memberOf, personOf, readWorldAccess } from "./world-access";

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/**
 * The world is its owner's and whoever they let in (`world-access`).
 * `resolveViewer` throws it, so whatever asks who is there refuses them without
 * a check of its own.
 */
export class PrivateWorldError extends AuthError {
  constructor() {
    super(401, "This world is private.");
    this.name = "PrivateWorldError";
  }
}

function getHeader(
  source: Request | Headers | undefined,
  name: string,
): string | null {
  if (!source) return null;
  if ("headers" in source && source.headers instanceof Headers) {
    return source.headers.get(name);
  }
  if (source instanceof Headers) {
    return source.get(name);
  }
  return null;
}

/**
 * Server-only deployment choice.
 *
 * - In local mode, zero-login owner with local: true.
 * - In public mode, a browser with a signed owner cookie is the owner
 *   (`owner-session`), one that entered someone's access code plays or views as
 *   they may (`world-access`), and any other is a visitor to a public world, or
 *   refused. A server with no owner sign-in is a read-only demo: all visitors.
 * - In trusted-proxy mode, requires private wrapper authentication with
 *   timing-safe secret check, rejecting forged or duplicate identity headers.
 */
export function resolveViewer(request?: Request | Headers): Access {
  const mode = parseAuthMode(process.env.KAZUSA_AUTH_MODE);
  if (mode === "local") {
    return accessForRole("owner", { local: true });
  }
  if (mode === "public") {
    if (!hasOwner()) return accessForRole("visitor", { local: false });
    if (ownerSessionIssued(getHeader(request, "cookie")) !== undefined)
      return { ...accessForRole("owner", { local: false }), signIn: true };
    const member = memberOf(getHeader(request, "cookie"));
    if (member)
      return {
        ...accessForRole(member.role === "play" ? "collaborator" : "visitor", {
          local: false,
        }),
        signIn: true,
        person: personOf(member),
      };
    if (!readWorldAccess().public && !vouched(request))
      throw new PrivateWorldError();
    return { ...accessForRole("visitor", { local: false }), signIn: true };
  }
  if (mode === "trusted-proxy") {
    const expectedSecret = process.env.KAZUSA_TRUSTED_PROXY_SECRET?.trim();
    if (!expectedSecret) {
      throw new AuthError(
        503,
        "Kazusa authentication is not configured correctly.",
      );
    }
    const proxyHeader = getHeader(request, PROXY_SECRET_HEADER);
    if (!proxyHeader) {
      throw new AuthError(
        401,
        "Unauthorized: Invalid or missing proxy credentials.",
      );
    }
    const providedSecret = proxyHeader.trim();
    const actualBuf = Buffer.from(providedSecret);
    const expectedBuf = Buffer.from(expectedSecret);
    if (
      actualBuf.length !== expectedBuf.length ||
      !timingSafeEqual(actualBuf, expectedBuf)
    ) {
      throw new AuthError(
        401,
        "Unauthorized: Invalid or missing proxy credentials.",
      );
    }

    const expectedWorldId = process.env.KAZUSA_WORLD_ID?.trim();
    if (expectedWorldId) {
      const providedWorldId = getHeader(request, WORLD_ID_HEADER)?.trim();
      if (!providedWorldId || providedWorldId !== expectedWorldId) {
        throw new AuthError(
          401,
          "Unauthorized: Request world does not match destination instance.",
        );
      }
    }

    const rawRole = getHeader(request, VIEWER_ROLE_HEADER);
    if (!rawRole) {
      throw new AuthError(401, "Missing viewer role header.");
    }
    if (rawRole.includes(",")) {
      throw new AuthError(401, "Invalid or unsupported viewer identity.");
    }
    const parsed = RoleSchema.safeParse(rawRole.trim());
    if (!parsed.success || parsed.data === "collaborator") {
      throw new AuthError(401, "Invalid or unsupported viewer identity.");
    }
    return accessForRole(parsed.data, { local: false });
  }
  throw new AuthError(
    503,
    "Kazusa authentication is not configured correctly.",
  );
}

/** Whoever hosts the world may look in with its token, as `/status` does. */
function vouched(request: Request | Headers | undefined): boolean {
  const bearer = /^Bearer\s+(.+)$/i.exec(
    getHeader(request, "authorization")?.trim() ?? "",
  )?.[1];
  return bearer !== undefined && checkGatewayToken(bearer);
}

/** Loopback names, as `scripts/dev.mjs` binds the desktop frontend. */
const LOOPBACK_HOST =
  /^(localhost|[a-z0-9-]+\.localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Local mode answers only to loopback names, so a page whose DNS name was
 * rebound to 127.0.0.1 can't use the owner's proxy. Ownership still comes from
 * the mode, never from the Host; public and proxy frontends serve any domain.
 */
export function isAllowedHost(host: string | null): boolean {
  if (parseAuthMode(process.env.KAZUSA_AUTH_MODE) !== "local") return true;
  return host !== null && LOOPBACK_HOST.test(host);
}

/** Next always sends `Host`; a bare `Request` (tests) only has its URL. */
export function hostOf(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

export function accessError(status: number, error: string): Response {
  return Response.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function hostError(): Response {
  return accessError(403, "Open Kazusa at localhost.");
}

/**
 * Setting up and updating the Kazusa on this machine: its local owner, or the
 * owner signed in to its public frontend (`npm run public`). Never a cloud or
 * read-only demo deployment.
 */
export function requireMaintainer(request: Request): Response | undefined {
  return requireOwner(request, true);
}

/** Showing a file in Finder or Explorer: only someone at this machine. */
export function requireLocalOwner(request: Request): Response | undefined {
  return requireOwner(request, false);
}

function requireOwner(
  request: Request,
  signedIn: boolean,
): Response | undefined {
  const denied = accessError(
    403,
    signedIn
      ? "This action is only available to the owner."
      : "This action is only available to the local owner.",
  );
  try {
    const mode = parseAuthMode(process.env.KAZUSA_AUTH_MODE);
    const viewer = resolveViewer(request);
    const allowed =
      mode === "local" ||
      (signedIn && mode === "public" && viewer.signIn === true);
    if (!allowed || viewer.role !== "owner") return denied;
    if (!isAllowedHost(hostOf(request))) return hostError();
  } catch (err) {
    if (err instanceof AuthError) {
      return accessError(err.status, err.message);
    }
    return accessError(
      503,
      "Kazusa authentication is not configured correctly.",
    );
  }
  if (!isSameOrigin(request))
    return accessError(403, "Use the same origin for this request.");
  return undefined;
}
