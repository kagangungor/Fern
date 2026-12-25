// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from 'bun:test';
import { createJumpListLoader, limitJumpRows, type JumpSection } from './jumpList';

const section = (kind: JumpSection['kind'], count: number): JumpSection => ({
  kind,
  title: null,
  items: Array.from({ length: count }, (_, i) => ({
    title: `${kind}${i}`,
    icon: null,
    target: { file: '', args: '', dir: '', app_id: '' },
  })),
});

const counts = (sections: JumpSection[], rows: number) =>
  limitJumpRows(sections, rows).map((s) => `${s.kind}:${s.items.length}`);

describe('limitJumpRows', () => {
  const list = [section('pinned', 1), section('category', 3), section('recent', 10), section('tasks', 2)];

  test('keeps the order and shares the rows out', () => {
    expect(counts(list, 100)).toEqual(['pinned:1', 'category:3', 'recent:10', 'tasks:2']);
    expect(counts(list, 7)).toEqual(['pinned:1', 'category:2', 'recent:2', 'tasks:2']);
  });

  test('tasks and pinned files are the last to go', () => {
    expect(counts(list, 2)).toEqual(['pinned:1', 'tasks:1']);
    expect(counts(list, 1)).toEqual(['tasks:1']);
    expect(counts(list, 0)).toEqual([]);
  });

  test('keeps the first items of a section', () => {
    expect(limitJumpRows([section('recent', 5)], 2)[0].items.map((i) => i.title)).toEqual(['recent0', 'recent1']);
  });
});

describe('createJumpListLoader', () => {
  const after = (ms: number, list: JumpSection[]) => () =>
    new Promise<JumpSection[]>((done) => setTimeout(() => done(list), ms));
  const old = [section('tasks', 1)];
  const fresh = [section('tasks', 2)];

  test('a menu opens with a list that comes in time, and one read serves the press and the release', async () => {
    const loader = createJumpListLoader(200, 50);
    let reads = 0;
    const read = () => {
      reads++;
      return after(20, fresh)();
    };
    loader.prepare('a', read);
    expect(await loader.open('a', read, () => {})).toBe(fresh);
    expect(reads).toBe(1);
  });

  test('a slow list comes late, after the last known one', async () => {
    const loader = createJumpListLoader(200, 20);
    await loader.open('a', after(0, old), () => {});
    let late: JumpSection[] | null = null;
    expect(await loader.open('a', after(80, fresh), (list) => (late = list))).toBe(old);
    expect(late).toBe(null);
    await new Promise((done) => setTimeout(done, 100));
    expect(late).toBe(fresh);
  });

  test('a failed read opens the menu without a list', async () => {
    const loader = createJumpListLoader(200, 20);
    expect(await loader.open('a', () => Promise.reject(new Error('x')), () => {})).toEqual([]);
  });

  test('an abandoned prepare expires so a later open reads fresh data', async () => {
    let clock = 1000;
    const loader = createJumpListLoader(200, 50, 3000, () => clock);
    let reads = 0;
    loader.prepare('a', () => {
      reads++;
      return Promise.resolve(old);
    });
    clock += 5000;
    const result = await loader.open('a', () => {
      reads++;
      return Promise.resolve(fresh);
    }, () => {});
    expect(result).toBe(fresh);
    expect(reads).toBe(2);
  });
});
