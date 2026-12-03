/**
 * Stops a stale request from writing an old identity back over a session.
 *
 * The session middleware runs with resave: true, so every request saves the
 * copy of the session it loaded when it FINISHES. When "View as client"
 * changes who a session is, any request already in flight (the contacts
 * page's own queries, the client page's polling on the way out) finishes
 * afterwards and writes the previous identity straight back. Found live: it
 * silently undid the start, and the reverse — staff written back under a
 * page drawn as the client — would show staff data under the client banner.
 * A new session id doesn't help: rolling: true makes that late response
 * hand the browser the old cookie again.
 *
 * So every identity change stamps a new `identityEpoch` on the session, and
 * the store writes a save only when it carries the epoch already stored (or
 * it IS the switch's own save). A stale save carries the old epoch and is
 * dropped. One query, same as the stock upsert, and the check runs in
 * Postgres, so it holds across server instances.
 */
const pendingSwitches = new Set<string>();

export function newIdentityEpoch(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Let the next save of `sid` carrying `epoch` overwrite whatever is stored. */
export function allowIdentitySwitch(sid: string, epoch: string): void {
  pendingSwitches.add(`${sid}:${epoch}`);
}

export function identityGuardedSetSql(table: string): string {
  return (
    `INSERT INTO ${table} (sess, expire, sid) SELECT $1, to_timestamp($2), $3 ` +
    `ON CONFLICT (sid) DO UPDATE SET sess = $1, expire = to_timestamp($2) ` +
    `WHERE $4::boolean OR coalesce(${table}.sess::jsonb ->> 'identityEpoch', '') = $5::text`
  );
}

/** What a save of this session sends: the SQL parameters, and whether it's the switch itself. */
export function identityGuardedSetParams(sid: string, sess: any, now = Date.now()) {
  const epoch = typeof sess?.identityEpoch === "string" ? sess.identityEpoch : "";
  const isSwitch = pendingSwitches.delete(`${sid}:${epoch}`);
  const expires = sess?.cookie?.expires
    ? Math.ceil(new Date(sess.cookie.expires).valueOf() / 1000)
    : Math.ceil(now / 1000 + 24 * 60 * 60);
  return [sess, expires, sid, isSwitch, epoch] as const;
}

/** Replace a connect-pg-simple store's `set` with the guarded write. */
export function guardSessionIdentity(store: any): void {
  store.set = function guardedSet(sid: string, sess: any, fn?: (err?: unknown) => void) {
    this.query(identityGuardedSetSql(this.quotedTable()), [...identityGuardedSetParams(sid, sess)], (err: unknown) => {
      fn && fn(err);
    });
  };
}
