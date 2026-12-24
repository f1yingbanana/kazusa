/**
 * The message database's own tables (`message-database.ts`). Its search tables
 * aren't here: they are filled from these whenever they are missing. Apart, so
 * a script can make an empty one (`world/game-data.ts`).
 */

/**
 * The schema (version 2). Index rows name a message by its row number `n` and a
 * chat by its number in `chats`, not by their long ids: most of the file is
 * index rows, one per recipient.
 */
export const MESSAGES = `
CREATE TABLE IF NOT EXISTS chats (
  n INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE IF NOT EXISTS messages (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  sequence INTEGER NOT NULL,
  chat INTEGER NOT NULL,
  sender TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  settled INTEGER NOT NULL,
  body TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS messages_by_sequence ON messages (sequence);
CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat, sequence);
CREATE INDEX IF NOT EXISTS messages_by_time ON messages (timestamp);
CREATE INDEX IF NOT EXISTS messages_by_sender ON messages (sender, timestamp);
CREATE TABLE IF NOT EXISTS received (
  participant TEXT NOT NULL,
  chat INTEGER NOT NULL,
  sequence INTEGER NOT NULL,
  n INTEGER NOT NULL,
  own INTEGER NOT NULL,
  timestamp INTEGER NOT NULL,
  PRIMARY KEY (participant, chat, sequence, n)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS received_own
  ON received (participant, chat, sequence) WHERE own = 1;
CREATE INDEX IF NOT EXISTS received_by_chat ON received (chat, participant);
CREATE TABLE IF NOT EXISTS unread (
  agent_id TEXT NOT NULL,
  chat INTEGER NOT NULL,
  sequence INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (agent_id, chat, sequence, n)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS unread_by_message ON unread (n);
CREATE TABLE IF NOT EXISTS unsettled (
  n INTEGER PRIMARY KEY
) STRICT;
`;

/**
 * Saved episode chunks (version 4, messaging.md): each chat cut as it is said
 * into stretches of about `EPISODE_TOKENS`, at a silence or the size cap, with
 * the cap's chunks sharing `CHUNK_OVERLAP` lines with the next. A chunk is
 * final once closed: only then is its text indexed (`chunk_text`) and embedded
 * (`chunk_vectors`, by text hash and model, so a rebuild costs nothing to embed
 * again). `closed_seq` numbers closes in order, the embedder's checkpoint
 * (`chunk_progress`). `chunk_audience` lists who heard any of each chunk, for
 * an indexed read of a reader's own.
 */
export const CHUNKS = `
CREATE TABLE IF NOT EXISTS chunks (
  n INTEGER PRIMARY KEY,
  chat INTEGER NOT NULL,
  first_sequence INTEGER NOT NULL,
  last_sequence INTEGER NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  tokens INTEGER NOT NULL,
  medium TEXT NOT NULL,
  place TEXT,
  closed TEXT,
  closed_seq INTEGER,
  closed_at INTEGER,
  hash TEXT,
  ids TEXT NOT NULL,
  audience TEXT NOT NULL,
  words TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS chunks_by_chat ON chunks (chat, last_sequence)
  WHERE closed IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chunks_open ON chunks (chat)
  WHERE closed IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chunks_by_close ON chunks (closed_seq)
  WHERE closed_seq IS NOT NULL;
CREATE TABLE IF NOT EXISTS chunk_audience (
  participant TEXT NOT NULL,
  chunk INTEGER NOT NULL,
  PRIMARY KEY (participant, chunk)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chunk_vectors (
  hash TEXT NOT NULL,
  model TEXT NOT NULL,
  vector BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (hash, model)
) STRICT;
CREATE TABLE IF NOT EXISTS chunk_progress (
  model TEXT PRIMARY KEY,
  through INTEGER NOT NULL
) STRICT;
`;

export const MESSAGES_VERSION = 4;
