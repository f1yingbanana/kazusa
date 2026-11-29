#!/usr/bin/env node
/**
 * Preliminary lexical, behavioral-drift, and AI-slop analysis over the
 * exported Kazusa chat corpus (`exports/chats/messages.jsonl`).
 *
 * Usage:
 *   node scripts/analyze-chats.mjs [--in exports/chats] [--world apps/kazusa/world]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  let inDir = "exports/chats";
  let worldDir = "apps/kazusa/world";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--in" && argv[i + 1]) inDir = argv[++i];
    else if (arg === "--world" && argv[i + 1]) worldDir = argv[++i];
  }
  return {
    inDir: path.resolve(inDir),
    worldDir: path.resolve(worldDir),
  };
}

const WORD_RE = /[a-z]+(?:'[a-z]+)?/g;
const STOP_WORDS = new Set([
  "the", "and", "to", "a", "of", "in", "it", "is", "you", "that", "for", "on",
  "with", "i", "not", "at", "be", "this", "from", "but", "was", "have", "as",
  "are", "or", "if", "my", "we", "me", "so", "she", "he", "her", "his", "they",
  "them", "your", "out", "up", "all", "no", "just", "one", "what", "do", "can",
  "will", "an", "by", "there", "now", "when", "then", "into", "up", "get", "go",
  "has", "had", "got", "its", "it's", "i'm", "don't", "that's", "you're", "we're",
]);

function tokenize(text) {
  return (text.toLowerCase().match(WORD_RE) || []);
}

function cosineSimilarity(mapA, mapB) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const v of mapA.values()) normA += v * v;
  for (const v of mapB.values()) normB += v * v;
  if (!normA || !normB) return 0;
  for (const [k, v] of mapA) {
    const bv = mapB.get(k);
    if (bv) dot += v * bv;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function main() {
  const { inDir, worldDir } = parseArgs(process.argv.slice(2));
  const jsonlPath = path.join(inDir, "messages.jsonl");
  if (!existsSync(jsonlPath)) {
    console.error(`Exported messages not found at ${jsonlPath}. Run export-chats.mjs first.`);
    process.exit(1);
  }

  const allMsgs = readFileSync(jsonlPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  // Focus on full simulation days (and exclude guests, player-typed, and system agent ARONA for AI drift)
  const dayCounts = new Map();
  for (const m of allMsgs) {
    dayCounts.set(m.simDay, (dayCounts.get(m.simDay) || 0) + 1);
  }
  const fullDays = [...dayCounts.entries()]
    .filter(([, count]) => count >= 500)
    .map(([day]) => day)
    .sort();

  const aiMsgs = allMsgs.filter(
    (m) =>
      fullDays.includes(m.simDay) &&
      !m.isGuest &&
      !m.byPlayer &&
      m.sender !== "arona",
  );

  // 1. Daily structural & formatting stats
  const dailyStats = {};
  for (const day of fullDays) {
    const dm = aiMsgs.filter((m) => m.simDay === day);
    const n = dm.length;
    const types = { speech: 0, action: 0, sticker: 0 };
    let faces = 0;
    let totalChars = 0;
    let totalWords = 0;
    let emDashes = 0;
    let msgsWithEmDash = 0;
    let msgsWithEllipsis = 0;
    let negParallelism = 0;
    let notFragment = 0;
    let mixedAsterisk = 0;
    let flatPlacement = 0;
    let sysLeave = 0;

    const negRx = /\b(?:not|isn't|wasn't|aren't|weren't|no)\b[^.!?\n]{1,40}[,;—–-]\s*(?:just|only|it's|it is|it was|that's|because|but)\b/i;
    const notFragRx = /(?:^|[.!?]\s+)Not\s+(?:a|an|one|yet|here|mine|yours|the|because)\b/;
    const flatRx = /\b(?:sets?|lays?|puts?|presses?|flattens?|spreads?)\b[^*\n]{0,40}\bflat\b/i;

    const toks = [];
    const perCharTokens = new Map();
    const perCharCounts = new Map();

    for (const m of dm) {
      types[m.type] = (types[m.type] || 0) + 1;
      if (m.face) faces++;
      totalChars += m.text.length;
      const ws = tokenize(m.text);
      totalWords += ws.length;
      toks.push(...ws);

      const emCount = (m.text.match(/—/g) || []).length;
      emDashes += emCount;
      if (emCount > 0) msgsWithEmDash++;
      if (m.text.includes("...") || m.text.includes("…")) msgsWithEllipsis++;
      if (negRx.test(m.text)) negParallelism++;
      if (notFragRx.test(m.text)) notFragment++;
      if (m.type === "speech" && m.text.includes("*")) mixedAsterisk++;
      if (flatRx.test(m.text)) flatPlacement++;
      if (m.type === "action" && m.text.startsWith("leaves, heading toward")) sysLeave++;

      perCharCounts.set(m.sender, (perCharCounts.get(m.sender) || 0) + 1);
      if (!perCharTokens.has(m.sender)) perCharTokens.set(m.sender, new Map());
      const cm = perCharTokens.get(m.sender);
      for (const w of ws) cm.set(w, (cm.get(w) || 0) + 1);
    }

    // Cross-character cosine similarity (eligible >= 30 messages)
    const eligible = [...perCharCounts.entries()]
      .filter(([, c]) => c >= 30)
      .map(([id]) => id)
      .sort();
    let simSum = 0;
    let simPairs = 0;
    for (let i = 0; i < eligible.length; i++) {
      for (let j = i + 1; j < eligible.length; j++) {
        simSum += cosineSimilarity(
          perCharTokens.get(eligible[i]),
          perCharTokens.get(eligible[j]),
        );
        simPairs++;
      }
    }

    const ttr50k =
      toks.length >= 50000
        ? new Set(toks.slice(0, 50000)).size / 50000
        : new Set(toks).size / Math.max(1, toks.length);

    dailyStats[day] = {
      messages: n,
      uniqueSenders: perCharCounts.size,
      types,
      faceRate: +(faces / n).toFixed(4),
      avgChars: +(totalChars / n).toFixed(1),
      avgWords: +(totalWords / n).toFixed(1),
      emDashPerMsg: +(emDashes / n).toFixed(3),
      pctWithEmDash: +((msgsWithEmDash / n) * 100).toFixed(2),
      pctWithEllipsis: +((msgsWithEllipsis / n) * 100).toFixed(2),
      pctNegParallelism: +((negParallelism / n) * 100).toFixed(2),
      pctNotFragment: +((notFragment / n) * 100).toFixed(2),
      mixedAsteriskInSpeech: mixedAsterisk,
      pctFlatPlacement: +((flatPlacement / n) * 100).toFixed(2),
      sysLeaveCount: sysLeave,
      ttr50k: +ttr50k.toFixed(4),
      eligibleCharsForHomogeneity: eligible.length,
      avgPairwiseCharCosine: +(simPairs ? simSum / simPairs : 0).toFixed(4),
    };
  }

  // 2. Rising & Falling Words and Bigrams (first full day vs last full day)
  const dFirst = fullDays[0];
  const dLast = fullDays[fullDays.length - 1];
  const nFirst = dailyStats[dFirst].messages;
  const nLast = dailyStats[dLast].messages;

  const wordCountsByDay = Object.fromEntries(fullDays.map((d) => [d, new Map()]));
  const wordSendersByDay = Object.fromEntries(fullDays.map((d) => [d, new Map()]));
  const bigramCountsByDay = Object.fromEntries(fullDays.map((d) => [d, new Map()]));
  const bigramSendersByDay = Object.fromEntries(fullDays.map((d) => [d, new Map()]));

  for (const m of aiMsgs) {
    const d = m.simDay;
    const ws = tokenize(m.text);
    const seenW = new Set();
    for (const w of ws) {
      wordCountsByDay[d].set(w, (wordCountsByDay[d].get(w) || 0) + 1);
      if (!seenW.has(w)) {
        seenW.add(w);
        if (!wordSendersByDay[d].has(w)) wordSendersByDay[d].set(w, new Set());
        wordSendersByDay[d].get(w).add(m.sender);
      }
    }
    const seenB = new Set();
    for (let i = 0; i < ws.length - 1; i++) {
      const bg = `${ws[i]} ${ws[i + 1]}`;
      bigramCountsByDay[d].set(bg, (bigramCountsByDay[d].get(bg) || 0) + 1);
      if (!seenB.has(bg)) {
        seenB.add(bg);
        if (!bigramSendersByDay[d].has(bg)) bigramSendersByDay[d].set(bg, new Set());
        bigramSendersByDay[d].get(bg).add(m.sender);
      }
    }
  }

  const risingWords = [];
  for (const [w, cLast] of wordCountsByDay[dLast]) {
    if (w.length < 3 || STOP_WORDS.has(w) || cLast < 40) continue;
    const sLast = wordSendersByDay[dLast].get(w)?.size || 0;
    if (sLast < 10) continue;
    const cFirst = wordCountsByDay[dFirst].get(w) || 0;
    const sFirst = wordSendersByDay[dFirst].get(w)?.size || 0;
    const ratio = (cLast / nLast) / ((cFirst + 1) / nFirst);
    risingWords.push({
      word: w,
      ratio: +ratio.toFixed(1),
      counts: fullDays.map((d) => wordCountsByDay[d].get(w) || 0),
      sendersFirst: sFirst,
      sendersLast: sLast,
    });
  }
  risingWords.sort((a, b) => b.ratio - a.ratio);

  const fallingWords = [];
  for (const [w, cFirst] of wordCountsByDay[dFirst]) {
    if (w.length < 3 || STOP_WORDS.has(w) || cFirst < 40) continue;
    const cLast = wordCountsByDay[dLast].get(w) || 0;
    const ratio = (cFirst / nFirst) / ((cLast + 1) / nLast);
    fallingWords.push({
      word: w,
      dropRatio: +ratio.toFixed(1),
      counts: fullDays.map((d) => wordCountsByDay[d].get(w) || 0),
      sendersFirst: wordSendersByDay[dFirst].get(w)?.size || 0,
      sendersLast: wordSendersByDay[dLast].get(w)?.size || 0,
    });
  }
  fallingWords.sort((a, b) => b.dropRatio - a.dropRatio);

  const risingBigrams = [];
  for (const [bg, cLast] of bigramCountsByDay[dLast]) {
    if (cLast < 25) continue;
    const sLast = bigramSendersByDay[dLast].get(bg)?.size || 0;
    if (sLast < 10) continue;
    const cFirst = bigramCountsByDay[dFirst].get(bg) || 0;
    const ratio = (cLast / nLast) / ((cFirst + 1) / nFirst);
    risingBigrams.push({
      bigram: bg,
      ratio: +ratio.toFixed(1),
      counts: fullDays.map((d) => bigramCountsByDay[d].get(bg) || 0),
      sendersLast: sLast,
    });
  }
  risingBigrams.sort((a, b) => b.ratio - a.ratio);

  // 3. Longest huddles (runaway conversation loops)
  const byChat = new Map();
  for (const m of allMsgs) {
    if (!byChat.has(m.chatId)) byChat.set(m.chatId, []);
    byChat.get(m.chatId).push(m);
  }
  const longestHuddles = [...byChat.entries()]
    .filter(([cid]) => cid.startsWith("huddle:"))
    .map(([cid, arr]) => ({
      chatId: cid,
      placeId: arr[0].placeId,
      count: arr.length,
      start: arr[0].simIso,
      end: arr[arr.length - 1].simIso,
      senders: new Set(arr.map((m) => m.sender)).size,
      pageMentions: arr.filter((m) => /\bpage\b/i.test(m.text)).length,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);

  // 4. Memory file bleed check
  const memoryBleed = {};
  const wsDir = path.join(worldDir, "workspaces");
  if (existsSync(wsDir)) {
    const terms = ["page", "lamp", "ledger", "hook", "west run", "column"];
    for (const term of terms) memoryBleed[term] = 0;
    for (const charId of readdirSync(wsDir)) {
      const memPath = path.join(wsDir, charId, "MEMORY.md");
      if (!existsSync(memPath)) continue;
      const txt = readFileSync(memPath, "utf8").toLowerCase();
      for (const term of terms) {
        if (new RegExp(`\\b${term}\\b`).test(txt)) {
          memoryBleed[term]++;
        }
      }
    }
  }

  // Write outputs
  const analysisDir = path.join(inDir, "analysis");
  mkdirSync(analysisDir, { recursive: true });

  const metrics = {
    fullDays,
    dailyStats,
    topRisingWords: risingWords.slice(0, 40),
    topFallingWords: fallingWords.slice(0, 30),
    topRisingBigrams: risingBigrams.slice(0, 30),
    longestHuddles,
    memoryBleedFiles: memoryBleed,
  };
  writeFileSync(
    path.join(analysisDir, "metrics.json"),
    JSON.stringify(metrics, null, 2) + "\n",
  );

  // Markdown summary report
  const md = [
    "# Kazusa 3-Day Simulation Lexical & Drift Report",
    "",
    `Analyzed **${aiMsgs.length}** AI character messages across full simulation days (${fullDays.join(", ")}).`,
    "",
    "## 1. Daily Structural & Slop Metrics",
    "",
    "| Metric | " + fullDays.join(" | ") + " |",
    "| --- | " + fullDays.map(() => "---:").join(" | ") + " |",
  ];
  const metricRows = [
    ["Messages", (d) => dailyStats[d].messages],
    ["Unique senders", (d) => dailyStats[d].uniqueSenders],
    ["Speech / Action / Sticker", (d) => `${dailyStats[d].types.speech} / ${dailyStats[d].types.action} / ${dailyStats[d].types.sticker}`],
    ["Avg chars / words", (d) => `${dailyStats[d].avgChars} / ${dailyStats[d].avgWords}`],
    ["Messages with em-dash (`—`)", (d) => `${dailyStats[d].pctWithEmDash}% (${dailyStats[d].emDashPerMsg}/msg)`],
    ["Messages with ellipsis (`...`/`…`)", (d) => `${dailyStats[d].pctWithEllipsis}%`],
    ["Negative parallelism (`not X, it's/but Y`)", (d) => `${dailyStats[d].pctNegParallelism}%`],
    ["`Not a ...` fragment", (d) => `${dailyStats[d].pctNotFragment}%`],
    ["`*sets/lays/puts ... flat*`", (d) => `${dailyStats[d].pctFlatPlacement}%`],
    ["Mixed `*action*` in speech", (d) => dailyStats[d].mixedAsteriskInSpeech],
    ["Type-Token Ratio (first 50k tokens)", (d) => dailyStats[d].ttr50k],
    ["Cross-character cosine similarity", (d) => `${dailyStats[d].avgPairwiseCharCosine} (${dailyStats[d].eligibleCharsForHomogeneity} chars)`],
  ];
  for (const [label, fn] of metricRows) {
    md.push(`| ${label} | ${fullDays.map((d) => fn(d)).join(" | ")} |`);
  }

  md.push(
    "",
    "## 2. Top Rising Words (Day 1 -> Day 3)",
    "",
    "| Word | Ratio | Counts (" + fullDays.join(" / ") + ") | Senders (D1 -> D3) |",
    "| --- | ---: | --- | ---: |",
    ...risingWords.slice(0, 25).map(
      (r) => `| \`${r.word}\` | ${r.ratio}x | ${r.counts.join(" -> ")} | ${r.sendersFirst} -> ${r.sendersLast} |`,
    ),
    "",
    "## 3. Top Falling Words (Day 1 -> Day 3)",
    "",
    "| Word | Drop | Counts (" + fullDays.join(" / ") + ") | Senders (D1 -> D3) |",
    "| --- | ---: | --- | ---: |",
    ...fallingWords.slice(0, 20).map(
      (r) => `| \`${r.word}\` | ${r.dropRatio}x | ${r.counts.join(" -> ")} | ${r.sendersFirst} -> ${r.sendersLast} |`,
    ),
    "",
    "## 4. Top Rising Bigrams (Day 1 -> Day 3)",
    "",
    "| Bigram | Ratio | Counts (" + fullDays.join(" / ") + ") | Senders D3 |",
    "| --- | ---: | --- | ---: |",
    ...risingBigrams.slice(0, 20).map(
      (r) => `| \`${r.bigram}\` | ${r.ratio}x | ${r.counts.join(" -> ")} | ${r.sendersLast} |`,
    ),
    "",
    "## 5. Longest Huddles (Potential Loop / Stalemate Hotspots)",
    "",
    "| Chat | Place | Messages | Senders | `page` mentions | Span |",
    "| --- | --- | ---: | ---: | ---: | --- |",
    ...longestHuddles.map(
      (h) => `| \`${h.chatId}\` | \`${h.placeId}\` | ${h.count} | ${h.senders} | ${h.pageMentions} | ${h.start.slice(5, 16)} -> ${h.end.slice(5, 16)} |`,
    ),
    "",
    "## 6. `MEMORY.md` Keyword Bleed",
    "",
    ...Object.entries(memoryBleed).map(([k, v]) => `- \`${k}\`: ${v} character MEMORY.md files`),
    "",
  );

  writeFileSync(path.join(analysisDir, "report.md"), md.join("\n"));
  console.log(`Analysis written to ${analysisDir}/report.md and metrics.json`);
}

main();
