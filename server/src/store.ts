import { Injectable, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export interface User {
  uin: number;
  name: string;
}

@Injectable()
export class Store implements OnModuleDestroy {
  private readonly db: DatabaseSync;

  constructor() {
    const file =
      process.env.CHAT_DB || resolve(__dirname, '../data/chat.sqlite');
    if (file !== ':memory:')
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        uin INTEGER PRIMARY KEY CHECK(uin BETWEEN 100000000 AND 999999999),
        session TEXT UNIQUE NOT NULL, name TEXT NOT NULL, folded TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY, sender INTEGER NOT NULL REFERENCES users,
        recipient INTEGER NOT NULL REFERENCES users CHECK(sender != recipient),
        text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),
        created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sent ON messages(sender, recipient, id);
      CREATE INDEX IF NOT EXISTS received ON messages(recipient, sender, id);
      CREATE INDEX IF NOT EXISTS unread ON messages(recipient, sender) WHERE seen=0;
      CREATE TEMP TABLE online (uin INTEGER PRIMARY KEY, tabs INTEGER NOT NULL);
    `);
  }

  onModuleDestroy() {
    this.db.close();
  }

  session(token: string) {
    return this.db
      .prepare('SELECT uin, name FROM users WHERE session=?')
      .get(hash(token)) as User | undefined;
  }

  register(footprint: string) {
    const token = randomBytes(32).toString('hex');
    const insert = this.db.prepare(
      `INSERT INTO users VALUES (?, ?, ?, ?) ON CONFLICT(uin) DO NOTHING`,
    );
    let uin = 100000000 + (parseInt(footprint.slice(0, 12), 16) % 900000000);
    // Identical fingerprints never grant access to an existing inbox.
    for (;;) {
      const name = 'Guest ' + String(uin).slice(-4);
      if (insert.run(uin, hash(token), name, name.toLowerCase()).changes)
        return { token, user: { uin, name } };
      uin = randomInt(100000000, 1000000000);
    }
  }

  rename(uin: number, name: string) {
    this.db
      .prepare('UPDATE users SET name=?, folded=? WHERE uin=?')
      .run(name, name.toLowerCase(), uin);
  }

  presence(uin: number, joined: boolean) {
    if (joined) {
      this.db
        .prepare(
          'INSERT INTO online VALUES (?, 1) ON CONFLICT(uin) DO UPDATE SET tabs=tabs+1',
        )
        .run(uin);
    } else {
      this.db.prepare('UPDATE online SET tabs=tabs-1 WHERE uin=?').run(uin);
      this.db.prepare('DELETE FROM online WHERE uin=? AND tabs=0').run(uin);
    }
  }

  directory(me: number, query: string, onlyOnline: boolean) {
    const users = this.db
      .prepare(
        `
      WITH conversations AS (
        SELECT peer, max(id) AS latest, sum(pending) AS unread FROM (
          SELECT sender AS peer, id, 1-seen AS pending FROM messages WHERE recipient=?
          UNION ALL SELECT recipient, id, 0 FROM messages WHERE sender=?
        ) GROUP BY peer
      )
      SELECT u.uin, u.name, o.uin IS NOT NULL AS online, coalesce(c.unread, 0) AS unread
      FROM users u LEFT JOIN online o ON u.uin=o.uin LEFT JOIN conversations c ON u.uin=c.peer
      WHERE u.uin != ? AND (?=0 OR o.uin IS NOT NULL)
        AND (instr(u.folded, ?) OR instr(cast(u.uin AS TEXT), ?)=1)
      ORDER BY (u.uin=?) DESC, (coalesce(c.unread,0)>0) DESC, (c.latest IS NOT NULL) DESC, online DESC, c.latest DESC, u.uin
      LIMIT 50
    `,
      )
      .all(
        me,
        me,
        me,
        Number(onlyOnline),
        query.toLowerCase(),
        query,
        Number(query) || 0,
      );
    const counts = this.db
      .prepare(
        `SELECT
      (SELECT count(*) FROM online WHERE uin != ?) AS online,
      (SELECT count(*) FROM messages WHERE recipient=? AND seen=0) AS unread`,
      )
      .get(me, me);
    return { users, ...counts };
  }

  history(me: number, peer: number, before: number) {
    const user = this.db
      .prepare(
        'SELECT uin, name, EXISTS(SELECT 1 FROM online WHERE uin=?) AS online FROM users WHERE uin=?',
      )
      .get(peer, peer);
    if (!user) throw new NotFoundException();
    const messages = this.db
      .prepare(
        `
      SELECT id, sender, text, created FROM messages WHERE id < ?
        AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
      ORDER BY id DESC LIMIT 51
    `,
      )
      .all(before, me, peer, peer, me);
    return {
      user,
      more: messages.length > 50,
      messages: messages.slice(0, 50).reverse(),
    };
  }

  send(me: number, peer: number, text: string) {
    const result = this.db
      .prepare(
        `
      INSERT INTO messages(sender, recipient, text, created)
      SELECT ?, uin, ?, ? FROM users WHERE uin=?
      RETURNING id, sender, text, created
    `,
      )
      .get(me, text, Date.now(), peer);
    if (!result) throw new NotFoundException();
    return result;
  }

  read(me: number, peer: number, through: number) {
    return this.db
      .prepare(
        'UPDATE messages SET seen=1 WHERE recipient=? AND sender=? AND id<=? AND seen=0',
      )
      .run(me, peer, through).changes;
  }
}
