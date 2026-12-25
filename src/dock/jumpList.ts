// Recent files and app tasks in an app's right-click menu, read by jump_list.rs.

export interface JumpItem {
  title: string;
  icon: string | null;
  /** What the item opens; goes back to `open_jump_item` as it came. */
  target: { file: string; args: string; dir: string; app_id: string };
}

export interface JumpSection {
  kind: 'pinned' | 'category' | 'recent' | 'frequent' | 'tasks';
  title: string | null;
  items: JumpItem[];
}

const FIRST_SERVED: JumpSection['kind'][] = ['tasks', 'pinned', 'recent', 'frequent', 'category'];

/** Shares `rows` out one by one, so a long section doesn't push out the others. */
export function limitJumpRows(sections: JumpSection[], rows: number): JumpSection[] {
  const order = [...sections].sort((a, b) => FIRST_SERVED.indexOf(a.kind) - FIRST_SERVED.indexOf(b.kind));
  const counts = new Map<JumpSection, number>();
  let left = rows;
  for (let round = 1; left > 0; round++) {
    const open = order.filter((s) => s.items.length >= round).slice(0, left);
    if (open.length === 0) break;
    open.forEach((s) => counts.set(s, round));
    left -= open.length;
  }
  return sections.filter((s) => counts.has(s)).map((s) => ({ ...s, items: s.items.slice(0, counts.get(s)) }));
}

/** How long a menu waits for its list: long enough for nearly all of them, and shorter with an older list to show. */
const FIRST_WAIT_MS = 300;
const KNOWN_WAIT_MS = 100;
/** A preloaded list from an abandoned right-click press expires quickly so a later click reads fresh data. */
const PREPARED_TTL_MS = 3000;

/** Reads the lists and keeps the last one of each app, so a menu can open complete instead of growing afterwards. */
export function createJumpListLoader(
  firstWait = FIRST_WAIT_MS,
  knownWait = KNOWN_WAIT_MS,
  preparedTtl = PREPARED_TTL_MS,
  now: () => number = Date.now,
) {
  const known = new Map<string, JumpSection[]>();
  const prepared = new Map<string, { promise: Promise<JumpSection[]>; at: number }>();

  const load = (key: string, read: () => Promise<JumpSection[]>) =>
    read()
      .then((list) => {
        known.set(key, list);
        return list;
      })
      .catch(() => known.get(key) ?? []);

  return {
    prepare: (key: string, read: () => Promise<JumpSection[]>) =>
      void prepared.set(key, { promise: load(key, read), at: now() }),
    open: async (key: string, read: () => Promise<JumpSection[]>, onLate: (list: JumpSection[]) => void) => {
      const entry = prepared.get(key);
      prepared.delete(key);
      const fresh = entry && now() - entry.at <= preparedTtl ? entry.promise : load(key, read);
      const older = known.get(key);
      const inTime = await Promise.race([
        fresh,
        new Promise<null>((done) => setTimeout(() => done(null), older ? knownWait : firstWait)),
      ]);
      if (inTime) return inTime;
      void fresh.then(onLate);
      return older ?? [];
    },
  };
}
