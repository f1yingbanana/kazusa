import { BlockList, isIP } from "node:net";

/** Addresses that aren't the internet's: this machine's, its network's. */
const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(net, prefix, "ipv4");
// What carries an IPv4 one inside, by the old ways through (Teredo, 6to4).
PRIVATE.addSubnet("2001::", 32, "ipv6");
PRIVATE.addSubnet("2002::", 16, "ipv6");

/** The internet's own part of IPv6. */
const PUBLIC_IPV6 = new BlockList();
PUBLIC_IPV6.addSubnet("2000::", 3, "ipv6");

/**
 * Whether `url` names this machine or somewhere only its own network reaches.
 * By the name alone: a public name that leads to such an address isn't found
 * out here.
 */
export function isPrivate(url: string): boolean {
  const host = URL.parse(url)
    ?.hostname.replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host) return true;
  const kind = isIP(host);
  if (kind === 4) return PRIVATE.check(host, "ipv4");
  if (kind === 6)
    return PRIVATE.check(host, "ipv6") || !PUBLIC_IPV6.check(host, "ipv6");
  return (
    !host.includes(".") ||
    /\.(?:localhost|localdomain|local|lan|internal|home\.arpa)$/.test(host)
  );
}
