interface PluginEntry {
  readonly enabled?: boolean;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

interface PluginConfig {
  readonly allow?: readonly string[];
  readonly load?: {
    readonly paths?: readonly string[];
    readonly [key: string]: unknown;
  };
  readonly entries?: Readonly<Record<string, PluginEntry>>;
  readonly [key: string]: unknown;
}

/** Preserve host plugins and slots while adding a template's native entries. */
export function mergeWorldPlugins(
  base: PluginConfig,
  world: PluginConfig | undefined,
): PluginConfig {
  if (!world) return base;
  const entries = { ...base.entries };
  for (const [id, entry] of Object.entries(world.entries ?? {})) {
    const previous = entries[id];
    entries[id] = {
      ...previous,
      ...entry,
      ...(previous?.config || entry.config
        ? { config: { ...previous?.config, ...entry.config } }
        : {}),
    };
  }
  return {
    ...base,
    ...(base.allow || world.allow
      ? {
          allow: [
            ...new Set([
              ...(base.allow ?? Object.keys(base.entries ?? {})),
              ...(world.allow ?? []),
              ...Object.keys(world.entries ?? {}),
            ]),
          ],
        }
      : {}),
    load: {
      ...base.load,
      paths: [
        ...new Set([...(base.load?.paths ?? []), ...(world.load?.paths ?? [])]),
      ],
    },
    entries,
  };
}
