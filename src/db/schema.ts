import { db } from './client.js';

/**
 * Migrations run in order, once each, and are remembered by name. Names (not
 * numbers) let features built on separate branches add their own without
 * colliding. Never edit one that has shipped; add a new one instead.
 */
const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: 'accounts-and-newsroom',
    sql: `
  CREATE TABLE users (
    id              TEXT PRIMARY KEY,
    email           TEXT,
    name            TEXT NOT NULL DEFAULT '',
    avatar_url      TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    last_sign_in_at TEXT
  );
  CREATE UNIQUE INDEX users_email ON users (email) WHERE email IS NOT NULL;

  CREATE TABLE user_identities (
    provider    TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'dev')),
    subject     TEXT NOT NULL,
    user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    email       TEXT,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (provider, subject)
  );

  CREATE TABLE admins (
    id              TEXT PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL DEFAULT '',
    role            TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
    created_at      TEXT NOT NULL,
    last_sign_in_at TEXT
  );

  CREATE TABLE admin_identities (
    provider    TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'dev')),
    subject     TEXT NOT NULL,
    admin_id    TEXT NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (provider, subject)
  );

  CREATE TABLE sessions (
    token_hash    TEXT PRIMARY KEY,
    audience      TEXT NOT NULL CHECK (audience IN ('user', 'admin')),
    principal_id  TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    user_agent    TEXT
  );
  CREATE INDEX sessions_principal ON sessions (audience, principal_id);

  CREATE TABLE articles (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    slug          TEXT    NOT NULL UNIQUE,
    slug_custom   INTEGER NOT NULL DEFAULT 0,
    title         TEXT    NOT NULL DEFAULT '',
    summary       TEXT    NOT NULL DEFAULT '',
    category      TEXT    NOT NULL DEFAULT 'update'
                  CHECK (category IN ('press-release', 'update', 'feature')),
    body          TEXT    NOT NULL DEFAULT '',
    hero_image    TEXT,
    hero_alt      TEXT    NOT NULL DEFAULT '',
    hero_width    INTEGER,
    hero_height   INTEGER,
    featured      INTEGER NOT NULL DEFAULT 0,
    status        TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    published_at  TEXT,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL,
    updated_by    TEXT
  );
  CREATE INDEX articles_published ON articles (status, published_at DESC, id DESC);

  -- Uploaded images live here until a story using them is published to the site.
  CREATE TABLE media (
    name        TEXT PRIMARY KEY,
    mime        TEXT NOT NULL,
    width       INTEGER NOT NULL,
    height      INTEGER NOT NULL,
    bytes       BLOB NOT NULL,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE publish_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    reason      TEXT NOT NULL,
    target      TEXT NOT NULL,
    reference   TEXT,
    stories     INTEGER NOT NULL,
    created_at  TEXT NOT NULL
  );
  `,
  },
  {
    name: 'community-templates',
    sql: `
  -- Templates people share with the Manuscript community. Squircle's own
  -- templates live in the website's catalogue, not here.
  CREATE TABLE templates (
    id             TEXT PRIMARY KEY,
    owner_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title          TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    category       TEXT NOT NULL DEFAULT 'Work' CHECK (category IN ('Work', 'School', 'Writing', 'Personal')),
    tags           TEXT NOT NULL DEFAULT '[]',
    format         TEXT NOT NULL CHECK (format IN ('docx', 'xlsx', 'pptx')),
    -- Pages, sheets or slides, when the file says. (Not "length": libSQL rows already have one.)
    item_count     INTEGER,
    use_placeholder INTEGER NOT NULL DEFAULT 0,
    status         TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'in_review', 'published', 'declined')),
    review_note    TEXT NOT NULL DEFAULT '',
    reviewed_by    TEXT,
    reviewed_at    TEXT,
    submitted_at   TEXT,
    published_at   TEXT,
    downloads      INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );
  CREATE INDEX templates_owner ON templates (owner_id, updated_at DESC);
  CREATE INDEX templates_status ON templates (status, published_at DESC);

  -- original: as uploaded, only ever seen by its creator.
  -- placeholder: the original with its words replaced by Lorem Ipsum.
  -- published: what reviewers check and everyone downloads, personal details removed.
  CREATE TABLE template_files (
    template_id  TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('original', 'placeholder', 'published')),
    name         TEXT NOT NULL,
    size         INTEGER NOT NULL,
    sha256       TEXT NOT NULL,
    bytes        BLOB NOT NULL,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (template_id, kind)
  );

  -- Images the creator adds; the first is the cover. The bytes live in media.
  CREATE TABLE template_previews (
    template_id  TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    media        TEXT NOT NULL,
    width        INTEGER NOT NULL,
    height       INTEGER NOT NULL,
    PRIMARY KEY (template_id, position)
  );
  `,
  },
  {
    name: 'friends-and-sharing',
    sql: `
  -- Who can see a template outside the public gallery. Whether it is public is
  -- the review status: in review, published, or declined. Asking for Public
  -- keeps this audience until the template is approved, and after a decline.
  ALTER TABLE templates ADD COLUMN audience TEXT NOT NULL DEFAULT 'personal'
    CHECK (audience IN ('personal', 'friends'));
  CREATE INDEX templates_audience ON templates (owner_id, audience);

  -- A friendship is mutual, stored once with the smaller id first, so the same
  -- two people can never be friends twice.
  CREATE TABLE friendships (
    user_low    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    user_high   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (user_low, user_high),
    CHECK (user_low < user_high)
  );
  CREATE INDEX friendships_high ON friendships (user_high);

  -- Invitation links. Only a hash of the token is kept; each link works once.
  CREATE TABLE friend_invites (
    id           TEXT PRIMARY KEY,
    inviter_id   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    accepted_at  TEXT,
    accepted_by  TEXT,
    revoked_at   TEXT
  );
  CREATE INDEX friend_invites_inviter ON friend_invites (inviter_id, created_at DESC);
  `,
  },
  {
    name: 'newsroom-seo',
    sql: `
  -- How a story appears in search results and link previews. Empty values fall
  -- back to the headline, the summary and the lead image.
  ALTER TABLE articles ADD COLUMN seo_title TEXT NOT NULL DEFAULT '';
  ALTER TABLE articles ADD COLUMN seo_description TEXT NOT NULL DEFAULT '';
  ALTER TABLE articles ADD COLUMN social_image TEXT;
  ALTER TABLE articles ADD COLUMN social_width INTEGER;
  ALTER TABLE articles ADD COLUMN social_height INTEGER;
  ALTER TABLE articles ADD COLUMN noindex INTEGER NOT NULL DEFAULT 0;
  `,
  },
  {
    name: 'newsroom-open-categories',
    sql: `
  -- The first table only allowed three categories. SQLite can't change a CHECK,
  -- so the column is copied, dropped and renamed; no story is rewritten by hand.
  -- newsroom/validate.ts decides what's allowed now, so the next category needs
  -- no migration.
  ALTER TABLE articles ADD COLUMN category_open TEXT NOT NULL DEFAULT 'update';
  UPDATE articles SET category_open = category;
  ALTER TABLE articles DROP COLUMN category;
  ALTER TABLE articles RENAME COLUMN category_open TO category;
  `,
  },
];

export const migrate = async () => {
  await db.execute('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');

  // Databases from before named migrations counted them instead. Version 1 was
  // the same everywhere, so carry it over; later numbers belong to other branches.
  const legacy = await db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'");
  if (legacy.rows.length) {
    const version = Number((await db.execute('SELECT MAX(version) AS v FROM schema_version')).rows[0]?.v ?? 0);
    if (version >= 1) {
      await db.execute({
        sql: 'INSERT OR IGNORE INTO migrations (name, applied_at) VALUES (?, ?)',
        args: [MIGRATIONS[0]!.name, new Date().toISOString()],
      });
    }
  }

  const applied = new Set((await db.execute('SELECT name FROM migrations')).rows.map((r) => String(r.name)));
  for (const { name, sql } of MIGRATIONS) {
    if (applied.has(name)) continue;
    await db.executeMultiple(
      `BEGIN; ${sql} INSERT INTO migrations (name, applied_at) VALUES ('${name}', '${new Date().toISOString()}'); COMMIT;`,
    );
  }
  await db.execute('PRAGMA foreign_keys = ON');
};
