#!/usr/bin/env node
/**
 * Export all canonical chat messages from Kazusa's `messages.sqlite` into
 * human- and analysis-ready text files and normalized JSONL.
 *
 * Usage: node tools/quality/capture/export-chats.mjs [--world
 * apps/kazusa/world] [--out exports/quality/chats]
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function parseArgs(argv) {
  let worldDir = "apps/kazusa/world";
  let outDir = "exports/quality/chats";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--world" && argv[i + 1]) {
      worldDir = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node tools/quality/capture/export-chats.mjs [--world <worldDir>] [--out <outDir>]",
      );
      process.exit(0);
    }
  }
  return {
    worldDir: path.resolve(worldDir),
    outDir: path.resolve(outDir),
  };
}

function formatUtcTimestamp(ms) {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return {
    day: `${yyyy}-${mm}-${dd}`,
    hour: `${yyyy}-${mm}-${dd}_${hh}`,
    time: `${hh}:${mi}:${ss}`,
    shortTime: `${hh}:${mi}`,
    stamp: `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`,
    iso: d.toISOString(),
  };
}

function sanitizeFilename(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function parseFrontmatter(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) return {};
  const result = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line.trim());
    if (!kv) continue;
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[kv[1]] = val;
  }
  return result;
}

function loadWikiMaps(worldDir) {
  const characters = new Map();
  const places = new Map();

  const charDir = path.join(worldDir, "shared/wiki/characters");
  if (existsSync(charDir)) {
    for (const file of readdirSync(charDir)) {
      if (!file.endsWith(".md")) continue;
      const id = file.slice(0, -3);
      const fm = parseFrontmatter(
        readFileSync(path.join(charDir, file), "utf8"),
      );
      characters.set(id, {
        id,
        name: fm.name || fm.title || id,
        groups: fm.groups || "",
      });
    }
  }

  const conceptDir = path.join(worldDir, "shared/wiki/concepts");
  if (existsSync(conceptDir)) {
    for (const file of readdirSync(conceptDir)) {
      if (!file.endsWith(".md")) continue;
      const raw = readFileSync(path.join(conceptDir, file), "utf8");
      const fm = parseFrontmatter(raw);
      if (fm.place_id) {
        const heading = /^#\s+(.+)$/m.exec(raw)?.[1]?.trim();
        places.set(fm.place_id, fm.name || fm.title || heading || fm.place_id);
      }
    }
  }

  return { characters, places };
}

function loadChatMetadata(openclawDbPath) {
  const chats = new Map();
  if (!existsSync(openclawDbPath)) return chats;
  const db = new DatabaseSync(openclawDbPath, { readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT entry_key, value_json FROM plugin_state_entries WHERE plugin_id = 'kazusa' AND namespace = '@retained.chats'",
      )
      .all();
    for (const row of rows) {
      try {
        chats.set(row.entry_key, JSON.parse(row.value_json));
      } catch {
        // Ignore malformed metadata
      }
    }
  } finally {
    db.close();
  }
  return chats;
}

function chatKindOf(chatId, meta) {
  if (meta?.kind) return meta.kind;
  if (chatId.startsWith("direct:")) return "direct";
  if (chatId.startsWith("group:")) return "group";
  if (chatId.startsWith("huddle:")) return "huddle";
  return "other";
}

function formatMessageText(params) {
  const type = params.type ?? "speech";
  const facePrefix = params.face?.name ? `[face=${params.face.name}] ` : "";
  if (type === "action") {
    return `${facePrefix}*${params.text}*`;
  }
  if (type === "sticker") {
    const name = params.sticker?.name ?? params.text;
    return `[sticker=${name}]`;
  }
  return `${facePrefix}${params.text}`;
}

function describeChat(chatId, meta, participantsSet, places, characters) {
  const kind = chatKindOf(chatId, meta);
  const placeId = meta?.placeId ?? null;
  const placeName = placeId ? places.get(placeId) || placeId : null;
  if (kind === "direct") {
    const members = meta?.members?.length ? meta.members : [...participantsSet];
    const names = members.map((id) => characters.get(id)?.name || id);
    return {
      kind,
      label: names.join(" <-> ") || chatId,
      shortTag: `DM(${members.join(",")})`,
      placeId: null,
      placeName: null,
      title: null,
      members,
    };
  }
  if (kind === "huddle") {
    const title =
      meta?.title || (placeName ? `Talking at ${placeName}` : chatId);
    return {
      kind,
      label: placeName ? `${title} [${placeId}]` : title,
      shortTag: `Huddle(${placeId || chatId.slice(7)})`,
      placeId,
      placeName,
      title: meta?.title || null,
      members: meta?.members || [],
    };
  }
  const title = meta?.title || chatId;
  return {
    kind,
    label: title,
    shortTag: `Group(${title})`,
    placeId,
    placeName,
    title: meta?.title || null,
    members: meta?.members || [],
  };
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function main() {
  const { worldDir, outDir } = parseArgs(process.argv.slice(2));
  const messagesDbPath = path.join(worldDir, ".state/kazusa/messages.sqlite");
  const openclawDbPath = path.join(worldDir, ".state/state/openclaw.sqlite");

  if (!existsSync(messagesDbPath)) {
    console.error(`Messages database not found: ${messagesDbPath}`);
    process.exit(1);
  }

  console.log(`Reading ${messagesDbPath}...`);
  const { characters, places } = loadWikiMaps(worldDir);
  const chatMetaMap = loadChatMetadata(openclawDbPath);

  const mdb = new DatabaseSync(messagesDbPath, { readOnly: true });
  let rows;
  try {
    rows = mdb
      .prepare(
        `SELECT m.n, m.id, m.sequence, c.chat_id, m.sender, m.sender_name,
                m.timestamp, m.created_at, m.settled, m.body
         FROM messages m
         JOIN chats c ON c.n = m.chat
         ORDER BY m.timestamp ASC, m.sequence ASC`,
      )
      .all();
  } finally {
    mdb.close();
  }

  console.log(`Loaded ${rows.length} messages.`);

  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
  ensureDir(outDir);
  ensureDir(path.join(outDir, "chats/direct"));
  ensureDir(path.join(outDir, "chats/group"));
  ensureDir(path.join(outDir, "chats/huddle"));
  ensureDir(path.join(outDir, "chats/other"));
  ensureDir(path.join(outDir, "characters"));
  ensureDir(path.join(outDir, "world/by-day"));
  ensureDir(path.join(outDir, "world/by-hour"));

  const records = [];
  const chatsMap = new Map();
  const senderStats = new Map();
  const charSent = new Map();
  const charStream = new Map();
  const worldByDay = new Map();
  const worldByHour = new Map();

  for (const row of rows) {
    const body = JSON.parse(row.body);
    const params = body.params || {};
    const type = params.type ?? "speech";
    const ts = formatUtcTimestamp(row.timestamp);
    const meta = chatMetaMap.get(row.chat_id);
    const kind = chatKindOf(row.chat_id, meta);
    const audience = Array.isArray(body.audience) ? body.audience : [];
    const rendered = formatMessageText(params);
    const isGuest = row.sender.startsWith("guest:");
    const byPlayer = Boolean(body.byPlayer);

    const record = {
      seq: row.sequence,
      id: row.id,
      simTime: row.timestamp,
      simIso: ts.iso,
      simDay: ts.day,
      simHour: ts.hour,
      simClock: ts.time,
      realCreatedAt: row.created_at,
      chatId: row.chat_id,
      chatKind: kind,
      chatTitle: meta?.title ?? null,
      placeId: meta?.placeId ?? null,
      sender: row.sender,
      senderName: row.sender_name,
      type,
      text: params.text ?? "",
      rendered,
      face: params.face?.name ?? null,
      sticker: params.sticker?.name ?? null,
      audience,
      byPlayer,
      isGuest,
    };
    records.push(record);

    if (!chatsMap.has(row.chat_id)) {
      chatsMap.set(row.chat_id, {
        chatId: row.chat_id,
        meta,
        participants: new Set(),
        messages: [],
      });
    }
    const chatEntry = chatsMap.get(row.chat_id);
    chatEntry.participants.add(row.sender);
    for (const a of audience) chatEntry.participants.add(a);
    chatEntry.messages.push(record);

    // Track per-sender sent messages
    if (!charSent.has(row.sender)) charSent.set(row.sender, []);
    charSent.get(row.sender).push(record);

    // Track per-character stream (sent or in audience)
    const streamParticipants = new Set([row.sender, ...audience]);
    for (const pid of streamParticipants) {
      if (!charStream.has(pid)) charStream.set(pid, []);
      charStream.get(pid).push(record);
    }

    // Sender summary stats
    if (!senderStats.has(row.sender)) {
      senderStats.set(row.sender, {
        id: row.sender,
        name: row.sender_name,
        totalSent: 0,
        byDay: {},
        byType: { speech: 0, action: 0, sticker: 0 },
        byChatKind: { direct: 0, group: 0, huddle: 0, other: 0 },
        totalChars: 0,
        partners: {},
        places: {},
      });
    }
    const st = senderStats.get(row.sender);
    st.totalSent++;
    st.byDay[ts.day] = (st.byDay[ts.day] || 0) + 1;
    st.byType[type] = (st.byType[type] || 0) + 1;
    st.byChatKind[kind] = (st.byChatKind[kind] || 0) + 1;
    st.totalChars += (params.text || "").length;
    for (const other of audience) {
      if (other !== row.sender) {
        st.partners[other] = (st.partners[other] || 0) + 1;
      }
    }
    if (meta?.placeId) {
      st.places[meta.placeId] = (st.places[meta.placeId] || 0) + 1;
    }

    if (!worldByDay.has(ts.day)) worldByDay.set(ts.day, []);
    worldByDay.get(ts.day).push(record);

    if (!worldByHour.has(ts.hour)) worldByHour.set(ts.hour, []);
    worldByHour.get(ts.hour).push(record);
  }

  // 1. Write normalized messages.jsonl
  writeFileSync(
    path.join(outDir, "messages.jsonl"),
    records.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );

  // 2. Write per-chat readable transcripts
  const chatDescMap = new Map();
  const chatIndex = [];
  for (const [chatId, entry] of chatsMap) {
    const desc = describeChat(
      chatId,
      entry.meta,
      entry.participants,
      places,
      characters,
    );
    chatDescMap.set(chatId, desc);

    const first = entry.messages[0];
    const last = entry.messages[entry.messages.length - 1];
    const firstStamp = formatUtcTimestamp(first.simTime);
    const shortId =
      chatId.split(":")[1]?.slice(0, 10) || sanitizeFilename(chatId);

    let fileBase;
    if (desc.kind === "direct") {
      fileBase = `${sanitizeFilename(desc.members.join("__") || "dm")}__${shortId}`;
    } else if (desc.kind === "huddle") {
      fileBase = `${firstStamp.day}_${firstStamp.shortTime.replace(":", "-")}__${sanitizeFilename(desc.placeId || "unknown")}__${shortId}`;
    } else {
      fileBase = `${sanitizeFilename(desc.title || "group")}__${shortId}`;
    }

    const relPath = path.join("chats", desc.kind, `${fileBase}.txt`);
    const lines = [
      `CHAT: ${chatId}`,
      `KIND: ${desc.kind}`,
      `TITLE: ${desc.label}`,
      ...(desc.placeId ? [`PLACE: ${desc.placeName} (${desc.placeId})`] : []),
      `PARTICIPANTS: ${[...entry.participants].sort().join(", ")}`,
      `MESSAGES: ${entry.messages.length}`,
      `SPAN (UTC sim): ${first.simIso} -> ${last.simIso}`,
      "=".repeat(78),
      "",
    ];

    let curDay = "";
    for (const msg of entry.messages) {
      if (msg.simDay !== curDay) {
        curDay = msg.simDay;
        lines.push(`--- ${curDay} ---`);
      }
      const flags = [];
      if (msg.byPlayer) flags.push("byPlayer");
      if (msg.isGuest) flags.push("guest");
      const flagStr = flags.length ? ` [${flags.join(",")}]` : "";
      lines.push(
        `[${msg.simClock} | #${msg.seq}] ${msg.senderName} (${msg.sender})${flagStr}: ${msg.rendered}`,
      );
    }
    writeFileSync(path.join(outDir, relPath), lines.join("\n") + "\n");

    chatIndex.push({
      chatId,
      kind: desc.kind,
      label: desc.label,
      placeId: desc.placeId,
      messages: entry.messages.length,
      participants: [...entry.participants].sort(),
      start: first.simIso,
      end: last.simIso,
      file: relPath,
    });
  }

  // 3. Write per-character folders
  const allCharacters = [
    ...new Set([...charSent.keys(), ...charStream.keys()]),
  ].sort();
  for (const charId of allCharacters) {
    const safeId = sanitizeFilename(charId);
    const charDir = path.join(outDir, "characters", safeId);
    const byDayDir = path.join(charDir, "by-day");
    ensureDir(byDayDir);

    const sent = charSent.get(charId) || [];
    const stream = charStream.get(charId) || [];
    const info = characters.get(charId);
    const displayName =
      info?.name ||
      sent[0]?.senderName ||
      stream.find((m) => m.sender === charId)?.senderName ||
      charId;

    // 3a. sent.txt + by-day/<YYYY-MM-DD>.txt
    const sentHeader = [
      `CHARACTER: ${displayName} (${charId})`,
      ...(info?.groups ? [`GROUPS: ${info.groups}`] : []),
      `TOTAL SENT: ${sent.length}`,
      "=".repeat(78),
      "",
    ];
    const sentLines = [...sentHeader];
    const sentByDay = new Map();
    let curDay = "";
    for (const msg of sent) {
      const desc = chatDescMap.get(msg.chatId);
      const locTag = desc.shortTag;
      const line = `[${msg.simDay} ${msg.simClock} | #${msg.seq}] [${locTag}] ${msg.rendered}`;
      if (msg.simDay !== curDay) {
        curDay = msg.simDay;
        sentLines.push(`--- ${curDay} ---`);
      }
      sentLines.push(line);

      if (!sentByDay.has(msg.simDay)) sentByDay.set(msg.simDay, []);
      sentByDay.get(msg.simDay).push(line);
    }
    writeFileSync(path.join(charDir, "sent.txt"), sentLines.join("\n") + "\n");

    for (const [day, dayLines] of sentByDay) {
      const header = [
        `CHARACTER: ${displayName} (${charId}) — ${day}`,
        `SENT THIS DAY: ${dayLines.length}`,
        "=".repeat(78),
        "",
      ];
      writeFileSync(
        path.join(byDayDir, `${day}.txt`),
        [...header, ...dayLines].join("\n") + "\n",
      );
    }

    // 3b. stream.txt (chronological heard & said across all chats)
    const streamLines = [
      `CHARACTER STREAM (HEARD & SAID): ${displayName} (${charId})`,
      `TOTAL MESSAGES IN PARTICIPATED CHATS: ${stream.length} (sent: ${sent.length})`,
      `Legend: '>>' = sent by ${charId}, '  ' = heard from another participant`,
      "=".repeat(78),
      "",
    ];
    let lastChat = "";
    let lastStreamDay = "";
    for (const msg of stream) {
      if (msg.simDay !== lastStreamDay) {
        lastStreamDay = msg.simDay;
        streamLines.push(`\n=== DAY ${lastStreamDay} ===`);
        lastChat = "";
      }
      if (msg.chatId !== lastChat) {
        lastChat = msg.chatId;
        const desc = chatDescMap.get(msg.chatId);
        streamLines.push(
          `\n-- [${desc.shortTag}] ${desc.label} (${msg.chatId}) --`,
        );
      }
      const prefix = msg.sender === charId ? ">>" : "  ";
      streamLines.push(
        `${prefix} [${msg.simClock} | #${msg.seq}] ${msg.senderName} (${msg.sender}): ${msg.rendered}`,
      );
    }
    writeFileSync(
      path.join(charDir, "stream.txt"),
      streamLines.join("\n") + "\n",
    );

    // 3c. profile.json
    const st = senderStats.get(charId);
    if (st) {
      const topPartners = Object.entries(st.partners)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15);
      const topPlaces = Object.entries(st.places)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15);
      writeFileSync(
        path.join(charDir, "profile.json"),
        JSON.stringify(
          {
            id: charId,
            name: displayName,
            totalSent: st.totalSent,
            totalHeardAndSent: stream.length,
            avgChars: st.totalSent
              ? +(st.totalChars / st.totalSent).toFixed(1)
              : 0,
            byDay: st.byDay,
            byType: st.byType,
            byChatKind: st.byChatKind,
            topPartners,
            topPlaces,
          },
          null,
          2,
        ) + "\n",
      );
    }
  }

  // 4. Write world-wide chronological slices (by-day and by-hour)
  const formatWorldLine = (msg) => {
    const desc = chatDescMap.get(msg.chatId);
    return `[${msg.simDay} ${msg.simClock} | #${msg.seq}] [${desc.shortTag}] ${msg.senderName} (${msg.sender}): ${msg.rendered}`;
  };

  for (const [day, msgs] of worldByDay) {
    const header = [
      `WORLD CHAT LOG — ${day} (UTC sim time)`,
      `MESSAGES: ${msgs.length}`,
      "=".repeat(78),
      "",
    ];
    writeFileSync(
      path.join(outDir, "world/by-day", `${day}.txt`),
      [...header, ...msgs.map(formatWorldLine)].join("\n") + "\n",
    );
  }

  for (const [hour, msgs] of worldByHour) {
    const header = [
      `WORLD CHAT LOG — ${hour}:00 UTC (sim time)`,
      `MESSAGES: ${msgs.length}`,
      "=".repeat(78),
      "",
    ];
    writeFileSync(
      path.join(outDir, "world/by-hour", `${hour}.txt`),
      [...header, ...msgs.map(formatWorldLine)].join("\n") + "\n",
    );
  }

  writeFileSync(
    path.join(outDir, "world/all-messages.txt"),
    records.map(formatWorldLine).join("\n") + "\n",
  );

  // 5. Manifest
  const manifest = {
    exportedAt: new Date().toISOString(),
    sourceDb: messagesDbPath,
    totalMessages: records.length,
    totalChats: chatsMap.size,
    totalSenders: charSent.size,
    totalCharactersWithStreams: allCharacters.length,
    simSpan: {
      start: records[0]?.simIso ?? null,
      end: records[records.length - 1]?.simIso ?? null,
    },
    messagesByDay: Object.fromEntries(
      [...worldByDay.entries()].map(([d, m]) => [d, m.length]),
    ),
    chatsByKind: {
      direct: chatIndex.filter((c) => c.kind === "direct").length,
      group: chatIndex.filter((c) => c.kind === "group").length,
      huddle: chatIndex.filter((c) => c.kind === "huddle").length,
    },
  };
  writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  writeFileSync(
    path.join(outDir, "chats/index.json"),
    JSON.stringify(chatIndex, null, 2) + "\n",
  );

  console.log("Export complete:");
  console.log(JSON.stringify(manifest, null, 2));
}

main();
