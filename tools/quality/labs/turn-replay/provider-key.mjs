// Prints one provider's API key from a Kazusa world's auth profiles, for the
// replay probe to read from a pipe. Never logs it.
// Run with cwd = the world, OPENCLAW_STATE_DIR=./.state, from the Kazusa repo's
// node_modules: node provider-key.mjs <provider>
import { createRequire } from "node:module";
import path from "node:path";

const provider = process.argv[2];
if (!provider) throw new Error("usage: provider-key.mjs <provider>");
const kazusa = process.env.KAZUSA_REPO;
if (!kazusa) throw new Error("set KAZUSA_REPO");
const require = createRequire(path.join(kazusa, "package.json"));
const sdk = require.resolve("openclaw/plugin-sdk/agent-runtime");
const { resolveApiKeyForProvider } = await import(sdk);
const key = (await resolveApiKeyForProvider({ provider }))?.apiKey;
if (!key) throw new Error(`No ${provider} key in the world's auth profiles.`);
process.stdout.write(key);
