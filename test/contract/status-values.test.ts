// A status write takes its value from the company's data: update checks a
// *STATUSDES value against the values the screen already holds, and `values`
// lists them. Invented screens and values, in a Hebrew-description company
// and an English-description company.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { main } from '../../src/cli/run.ts';
import { defaultDeps } from '../../src/http.ts';
import { type InventedScreen, startFake } from '../fake/priority-fake.ts';
import { tempDir } from '../helpers.ts';

type Fake = Awaited<ReturnType<typeof startFake>>;

const statuses = (
  key: string,
  status: string,
  prefix: string,
  values: Array<string | null>,
): InventedScreen => ({
  fields: [key, status, 'REMARK'],
  rows: values.map((value, i) => ({
    [key]: `${prefix}${String(i + 1).padStart(4, '0')}`,
    [status]: value,
    REMARK: '',
  })),
});

// A company whose statuses are Hebrew descriptions.
const HEBREW = statuses('TOOLNUM', 'TOOLSTATUSDES', 'TL', [
  'טיוטא',
  'מאושרת',
  'מאושרת',
  'מבוטלת',
  'מאושרת',
  '',
  null,
]);
// A company whose statuses are English descriptions.
const ENGLISH = statuses('JOBNUM', 'JOBSTATUSDES', 'RJ', [
  'Draft',
  'Approved',
  'Cancelled',
  'Draft',
]);
// A screen whose status field no record has filled in.
const EMPTY = statuses('PARCELNUM', 'PARCELSTATUSDES', 'PC', ['', null, '']);
// A screen with more status values than a refusal names.
const MANY = statuses(
  'KITNUM',
  'KITSTATUSDES',
  'KT',
  Array.from(
    { length: 14 },
    (_, i) => `Stage ${String(i + 1).padStart(2, '0')}`,
  ),
);

const SCREENS = {
  TOOLORDERS: HEBREW,
  REPAIRJOBS: ENGLISH,
  PARCELS: EMPTY,
  KITS: MANY,
};

type Run = (args: string[]) => Promise<{ code: number; out: string }>;

function runner(fake: Fake): Run {
  const cache = tempDir();
  return async (args) => {
    const out: string[] = [];
    const code = await main(args, {
      stdout: (t) => {
        out.push(t);
      },
      env: {
        PRIORITY_URL: fake.root,
        PRIORITY_USER: 'API',
        PRIORITY_PASSWORD: 'secret-pass',
        XDG_CACHE_HOME: cache,
      },
      now: () => new Date('2026-11-05T12:00:00.000Z'),
      http: { fetch: defaultDeps.fetch, sleep: async () => {} },
    });
    return { code, out: out.join('') };
  };
}

// Each describe gets its own fake, so a write in one never changes the
// values another reads.
let fake: Fake;
let run: Run;
function freshFake(screens: Record<string, InventedScreen> = SCREENS) {
  before(async () => {
    fake = await startFake({ screens });
    run = runner(fake);
  });
  after(() => fake.close());
}

const status = (screen: string, key: string, field: string) =>
  fake.state.rows[screen]?.find((r) => Object.values(r)[0] === key)?.[field];

for (const company of [
  {
    name: 'a Hebrew-description company',
    screen: 'TOOLORDERS',
    field: 'TOOLSTATUSDES',
    key: 'TL0006',
    known: 'מבוטלת',
    foreign: 'Cancelled',
    listed: ['מאושרת', 'טיוטא', 'מבוטלת'],
  },
  {
    name: 'an English-description company',
    screen: 'REPAIRJOBS',
    field: 'JOBSTATUSDES',
    key: 'RJ0001',
    known: 'Cancelled',
    foreign: 'מבוטלת',
    listed: ['Draft', 'Approved', 'Cancelled'],
  },
]) {
  describe(`update a status in ${company.name}`, () => {
    freshFake();
    const { screen, field, key } = company;

    it('sends a value the screen already holds', async () => {
      const posts = fake.state.posts;
      const r = await run([
        'update',
        screen,
        key,
        '--set',
        `${field}=${company.known}`,
      ]);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, new RegExp(`^updated: ${screen}\\n`));
      assert.equal(fake.state.posts, posts + 1);
      assert.equal(status(screen, key, field), company.known);
    });

    it("refuses the other language's word, naming the known values and the command that lists them", async () => {
      const posts = fake.state.posts;
      for (const extra of [[], ['--dry-run']]) {
        const r = await run([
          'update',
          screen,
          key,
          '--set',
          `${field}=${company.foreign}`,
          ...extra,
        ]);
        assert.equal(r.code, 1, r.out);
        assert.match(r.out, /\ncode: unknown_value\n/);
        for (const value of company.listed)
          assert.ok(r.out.includes(value), r.out);
        assert.ok(
          r.out.includes(`priority-axi values ${screen} ${field}`),
          r.out,
        );
        assert.match(r.out, /--allow-new-value/);
      }
      assert.equal(fake.state.posts, posts, 'nothing is sent');
    });

    it('sends a new value with --allow-new-value', async () => {
      const posts = fake.state.posts;
      const r = await run([
        'update',
        screen,
        key,
        '--set',
        `${field}=${company.foreign}`,
        '--allow-new-value',
      ]);
      assert.equal(r.code, 0, r.out);
      assert.equal(fake.state.posts, posts + 1);
      assert.equal(status(screen, key, field), company.foreign);
    });
  });
}

describe('update a status the screen has no values for', () => {
  freshFake();
  it('refuses rather than guess, and asks for the exact text', async () => {
    const posts = fake.state.posts;
    const r = await run([
      'update',
      'PARCELS',
      'PC0001',
      '--set',
      'PARCELSTATUSDES=Cancelled',
    ]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\ncode: unknown_value\n/);
    assert.match(r.out, /no status values on PARCELS; ask for the exact text/i);
    assert.equal(fake.state.posts, posts);
  });

  it('sends the exact text with --allow-new-value', async () => {
    const r = await run([
      'update',
      'PARCELS',
      'PC0001',
      '--set',
      'PARCELSTATUSDES=Cancelled',
      '--allow-new-value',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(status('PARCELS', 'PC0001', 'PARCELSTATUSDES'), 'Cancelled');
  });
});

describe('update status checks', () => {
  freshFake();
  it('names at most 10 known values and counts the rest', async () => {
    const r = await run([
      'update',
      'KITS',
      'KT0001',
      '--set',
      'KITSTATUSDES=Stage 99',
    ]);
    assert.equal(r.code, 1, r.out);
    const named = r.out.match(/Stage \d\d/g) ?? [];
    assert.equal(named.length, 10, r.out);
    assert.match(r.out, /and 4 more/);
  });

  it('matches the stored text exactly, not by letter case', async () => {
    const r = await run([
      'update',
      'REPAIRJOBS',
      'RJ0002',
      '--set',
      'JOBSTATUSDES=draft',
    ]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\ncode: unknown_value\n/);
  });

  it('leaves fields that are not a status description alone', async () => {
    const gets = fake.state.gets;
    const r = await run([
      'update',
      'TOOLORDERS',
      'TL0002',
      '--set',
      'REMARK=anything at all',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(fake.state.gets, gets, 'no status read');
  });

  it('is only a flag of update', async () => {
    const r = await run([
      'update-line',
      'ORDERS',
      'SO26000101',
      'ORDERITEMS',
      '1',
      '--set',
      'TQUANT=2',
      '--allow-new-value',
    ]);
    assert.equal(r.code, 2, r.out);
  });
});

describe('values', () => {
  freshFake();
  it('lists the distinct non-empty values of a field with their counts, most used first', async () => {
    const r = await run(['values', 'TOOLORDERS', 'TOOLSTATUSDES']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /values\[3\]\{value,count\}:\n/);
    assert.ok(
      r.out.indexOf('מאושרת,') < r.out.indexOf('טיוטא,') &&
        r.out.indexOf('מאושרת,') < r.out.indexOf('מבוטלת,'),
      r.out,
    );
    assert.match(r.out, /records_read: 7\n/);
    assert.doesNotMatch(r.out, /partial/);
  });

  it('narrows with --where and caps the list with --limit', async () => {
    const narrowed = await run([
      'values',
      'REPAIRJOBS',
      'JOBSTATUSDES',
      '--where',
      'JOBNUM>=RJ0003',
    ]);
    assert.equal(narrowed.code, 0, narrowed.out);
    assert.match(narrowed.out, /values\[2\]/);
    assert.match(narrowed.out, /records_read: 2\n/);
    const capped = await run([
      'values',
      'KITS',
      'KITSTATUSDES',
      '--limit',
      '3',
    ]);
    assert.equal(capped.code, 0, capped.out);
    assert.match(capped.out, /values\[3\]/);
    assert.match(capped.out, /14 values/);
    assert.ok(
      capped.out.includes('priority-axi values KITS KITSTATUSDES --limit 14'),
      capped.out,
    );
  });

  it('says when a field has no values', async () => {
    const r = await run(['values', 'PARCELS', 'PARCELSTATUSDES']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /no values in 3 records read/);
  });

  it('refuses a field the screen does not have', async () => {
    const r = await run(['values', 'TOOLORDERS', 'NOSUCH']);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /TOOLORDERS has no field NOSUCH/);
  });
});

describe('values on a large screen', () => {
  freshFake({
    BINS: statuses(
      'BINNUM',
      'BINSTATUSDES',
      'BN',
      // The oldest record holds a value the latest SCAN records do not.
      Array.from({ length: 5001 }, (_, i) => (i === 0 ? 'Shut' : 'Open')),
    ),
  });

  it('reads the latest records only and says the list is partial', async () => {
    const r = await run(['values', 'BINS', 'BINSTATUSDES']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /partial: true\n/);
    assert.match(r.out, /records_read: 5000\n/);
    assert.doesNotMatch(r.out, /Shut/);
  });

  it('still accepts a status found only in older records', async () => {
    const r = await run([
      'update',
      'BINS',
      'BN0002',
      '--set',
      'BINSTATUSDES=Shut',
      '--dry-run',
    ]);
    assert.equal(r.code, 0, r.out);
  });
});
