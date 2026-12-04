// Every command, in process, against the fake Priority over real HTTP.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { main } from '../../src/cli/run.ts';
import { defaultDeps, type HttpDeps } from '../../src/http.ts';
import { OUTPUT_LIMIT } from '../../src/output/toon.ts';
import { type FakeOptions, startFake } from '../fake/priority-fake.ts';
import { tempDir } from '../helpers.ts';

type Fake = Awaited<ReturnType<typeof startFake>>;
const NOW = new Date('2026-11-05T12:00:00.000Z');

function runner(fake: Fake, cache = tempDir(), http: Partial<HttpDeps> = {}) {
  return async (args: string[], env: Record<string, string> = {}) => {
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
        ...env,
      },
      now: () => NOW,
      http: { fetch: defaultDeps.fetch, sleep: async () => {}, ...http },
    });
    return { code, out: out.join('') };
  };
}

async function withFake(
  options: FakeOptions,
  fn: (fake: Fake) => Promise<void>,
) {
  const fake = await startFake(options);
  try {
    await fn(fake);
  } finally {
    await fake.close();
  }
}

let fake: Fake;
let run: ReturnType<typeof runner>;
before(async () => {
  fake = await startFake();
  run = runner(fake);
});
after(() => fake.close());

describe('screens', () => {
  it('finds screens by name, sub-screen title and field description', async () => {
    const r = await run(['screens', 'order']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^summary: 4 screens match order\n/m);
    assert.match(
      r.out,
      /screens\[4\]\{name,key,api,match\}:\n {2}ORDERS,ORDNAME,unknown,name\n/,
    );
    const hebrew = await run(['screens', 'מס. לקוח']);
    assert.match(hebrew.out, /field CUSTNAME \(מס\. לקוח\)/);
  });

  it('caps the list and names the full read', async () => {
    const r = await run(['screens', '--limit', '2']);
    assert.match(r.out, /^summary: 8 screens \(2 shown\)\n/);
    assert.match(r.out, /Run `priority-axi screens --full` to list all 8/);
  });

  it('states an empty result', async () => {
    const r = await run(['screens', 'zzzz']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^summary: 0 screens match zzzz\n/);
    assert.match(r.out, /Run `priority-axi screens` to list every screen/);
  });
});

describe('fields', () => {
  it('describes a screen within the output bound', async () => {
    const r = await run(['fields', 'ORDERS']);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^screen: ORDERS\nkey: ORDNAME\nsummary: 111 fields \(1 internal ID hidden; --all shows them\)\n/,
    );
    assert.match(r.out, /\n {2}ORDNAME,text\(16\),key,מס חוזה\n/);
    assert.match(r.out, /\n {2}POSITIONDES,text\(32\),read-only,/);
    assert.match(r.out, /subforms\[30\]: ORDERITEMS,/);
    assert.ok(r.out.length <= OUTPUT_LIMIT);
    assert.doesNotMatch(r.out, /\n {2}ORD,int/);
  });

  it('shows internal IDs with --all and every field with --full', async () => {
    const r = await run(['fields', 'ORDERS', '--all', '--full']);
    assert.match(r.out, /\n {2}ORD,int,read-only id,/);
    assert.doesNotMatch(r.out, /omitted:/);
  });

  it('describes sub-screens, including one that holds a single record', async () => {
    const lines = await run(['fields', 'ORDERS', '--sub', 'orderitems']);
    assert.match(
      lines.out,
      /^screen: ORDERS > ORDERITEMS\ntitle: פירוטי חוזה\nholds: lines\nkey: KLINE\n/,
    );
    const one = await run(['fields', 'ORDERS', '--sub', 'SHIPTO2']);
    assert.match(one.out, /holds: one record\nkey: null\n/);
  });

  it('suggests a near name for a typo, exit 2', async () => {
    const r = await run(['fields', 'ORDER']);
    assert.equal(r.code, 2);
    assert.match(r.out, /No screen named ORDER\. Did you mean ORDERS/);
  });
});

describe('get', () => {
  it('reads with default columns, more exist and a next-page hint', async () => {
    const r = await run(['get', 'ORDERS', '--limit', '3']);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^summary: "3 records from ORDERS, more exist"\nrecords\[3\]\{ORDNAME,CUSTNAME,CDES,CURDATE\}:\n {2}SO26000101,C1001,/,
    );
    assert.match(
      r.out,
      /Run `priority-axi get ORDERS --limit 3 --page 2` for the next 3/,
    );
    const page2 = await run(['get', 'ORDERS', '--limit', '3', '--page', '2']);
    assert.match(
      page2.out,
      /^summary: "3 records from ORDERS \(page 2\), more exist"\n/,
    );
    assert.match(page2.out, /\n {2}SO26000104,/);
    const last = await run(['get', 'ORDERS', '--limit', '3', '--page', '3']);
    assert.match(last.out, /^summary: 2 records from ORDERS \(page 3\)\n/);
    assert.doesNotMatch(last.out, /--page 4/);
  });

  it('filters with typed --where terms and sorts', async () => {
    const r = await run([
      'get',
      'ORDERS',
      '--where',
      'custname=C1002',
      '--where',
      'CURDATE>=2026-10-05',
      '--sort',
      'CURDATE:desc',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^summary: 2 records from ORDERS\n/);
    assert.match(
      r.out,
      /records\[2\]\{[^}]*\}:\n {2}SO26000108,C1002,[^\n]*\n {2}SO26000105,C1002,/,
    );
    assert.match(
      fake.state.lastQuery ?? '',
      /\$filter=CUSTNAME%20eq%20%27C1002%27%20and%20CURDATE%20ge%202026-10-05T00%3A00%3A00Z/,
    );
  });

  it('sends --where times as the wall-clock digits given, never shifted to UTC', async () => {
    // Priority compares the digits and ignores the offset (live, 23.1); so does the fake.
    const r = await run([
      'get',
      'ORDERS',
      '--where',
      'CURDATE=2026-10-03T00:00:00+02:00',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^summary: 1 record from ORDERS\n/);
    assert.match(r.out, /\n {2}SO26000101,/);
    assert.match(
      fake.state.lastQuery ?? '',
      /\$filter=CURDATE%20eq%202026-10-03T00%3A00%3A00Z&/,
    );
    const range = await run([
      'get',
      'ORDERS',
      '--where',
      'CURDATE>=2026-10-03',
      '--where',
      'CURDATE<2026-10-05',
    ]);
    assert.match(range.out, /^summary: 2 records from ORDERS\n/);
    assert.match(range.out, /\n {2}SO26000101,[^\n]*\n {2}SO26000102,/);
    // CURDATE is a date field, which Priority compares by day alone (live, 23.1).
    const late = await run([
      'get',
      'ORDERS',
      '--where',
      'CURDATE>=2026-10-03T23:00:00+02:00',
      '--where',
      'CURDATE<2026-10-04',
    ]);
    assert.match(late.out, /^summary: 1 record from ORDERS\n/);
    assert.match(late.out, /\n {2}SO26000101,/);
  });

  it('states an empty result with exit 0', async () => {
    const r = await run(['get', 'ORDERS', '--where', 'CUSTNAME=NOPE']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^summary: 0 records from ORDERS\n/);
  });

  it('chooses columns with --fields and includes sub-screen lines with --with', async () => {
    const r = await run([
      'get',
      'ORDERS',
      '--fields',
      'CURDATE',
      '--with',
      'ORDERITEMS',
      '--limit',
      '1',
    ]);
    assert.match(
      r.out,
      /ORDNAME: SO26000101\n {4}CURDATE: 2026-10-03\n {4}ORDERITEMS\[1\]\{KLINE,PARTNAME,PDES,TQUANT\}:\n {6}1,P-100,Part 100,1\n/,
    );
    // Lines are narrowed and capped on the server: 5 shown, one more to see whether more exist.
    assert.match(
      decodeURIComponent(fake.state.lastQuery ?? ''),
      /\$expand=ORDERITEMS_SUBFORM\(\$select=KLINE,[A-Z0-9_,]+;\$orderby=KLINE;\$top=6\)(&|$)/,
    );
  });

  it('always selects the whole key, which QA needs to finish an $expand answer', async () => {
    // The fake cuts the answer off as QA does when the key is missing...
    const auth = `Basic ${Buffer.from('API:secret-pass').toString('base64')}`;
    const cut = await fetch(
      `${fake.root}/ORDERS?$select=CURDATE&$top=1&$expand=ORDERITEMS_SUBFORM`,
      { headers: { authorization: auth } },
    );
    assert.equal(cut.status, 200);
    const body = await cut.text();
    assert.match(body, /^\{"@odata\.context":[^\n]*"value":\[\{"CURDATE":/);
    assert.throws(() => JSON.parse(body));
    // ...and --fields without the key still reads, because the key is added.
    const r = await run([
      'get',
      'ORDERS',
      '--fields',
      'CURDATE',
      '--with',
      'ORDERITEMS',
      '--limit',
      '2',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      decodeURIComponent(fake.state.lastQuery ?? ''),
      /\$select=ORDNAME,CURDATE&/,
    );
  });

  it('asks for every line of a sub-screen with --full', async () => {
    const r = await run([
      'get',
      'ORDERS',
      '--with',
      'ORDERITEMS',
      '--limit',
      '1',
      '--full',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      decodeURIComponent(fake.state.lastQuery ?? ''),
      /\$expand=ORDERITEMS_SUBFORM\(\$orderby=KLINE\)(&|$)/,
    );
    // Every non-empty field of each line, not the four default columns.
    assert.match(
      r.out,
      /ORDERITEMS\[1\]\{KLINE,PARTNAME,PDES,TQUANT,PRICE,DUEDATE\}:\n {6}1,P-100,Part 100,1,12\.5,2026-10-20\n/,
    );
  });

  it('keeps the default columns of sub-screen lines without --full', async () => {
    const r = await run([
      'get',
      'ORDERS',
      '--with',
      'ORDERITEMS',
      '--limit',
      '1',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /ORDERITEMS\[1\]\{KLINE,PARTNAME,PDES,TQUANT\}:\n/);
  });

  it('refuses contains (~) before sending, and maps a raw contains to unsupported_query', async () => {
    const before = fake.state.gets;
    const r = await run(['get', 'ORDERS', '--where', 'CDES~Ltd']);
    assert.equal(r.code, 2);
    assert.match(r.out, /code: usage/);
    assert.equal(fake.state.gets, before);
    const raw = await run([
      'get',
      'ORDERS',
      '--filter',
      "contains(CDES,'Ltd')",
    ]);
    assert.equal(raw.code, 1);
    assert.match(raw.out, /code: unsupported_query/);
  });

  it('records a refused screen and shows it on the home view', async () => {
    const cache = tempDir();
    const local = runner(fake, cache);
    const r = await local(['get', 'LOGPART']);
    assert.equal(r.code, 1);
    assert.match(r.out, /code: screen_not_enabled\n/);
    assert.match(r.out, /add LOGPART to Limited Access\/API Forms/);
    await local(['get', 'CURRENCIES']);
    const home = await local([]);
    assert.match(
      home.out,
      /screens_read\[1\]: CURRENCIES\nnot_enabled\[1\]: LOGPART\n/,
    );
  });

  it('shows hostile text as visible data', async () => {
    const r = await run(['get', 'CUSTOMERS', '--where', 'CUSTNAME=C1002']);
    assert.match(r.out, /Hostile\\\\u202etxt\.exe Ltd/);
    assert.doesNotMatch(r.out, /\u202e/);
  });

  it('refuses bad flag values before calling Priority', async () => {
    const before = fake.state.gets;
    for (const args of [
      ['get', 'ORDERS', '--limit', '0'],
      ['get', 'ORDERS', '--limit', '501'],
      ['get', 'ORDERS', '--where', 'NOPE=1'],
      ['get', 'ORDERS', '--sort', 'CURDATE:up'],
      ['get', 'ORDERS', '--with', 'NOPE'],
    ]) {
      const r = await run(args);
      assert.equal(r.code, 2, args.join(' '));
    }
    assert.equal(fake.state.gets, before);
  });

  it('continues after the last record shown when the output bound drops records', async () => {
    await withFake(
      { enabled: ['CUSTOMERS', 'ORDERS', 'LOGPART'], parts: 600 },
      async (f) => {
        const local = runner(f);
        const r = await local(['get', 'LOGPART', '--limit', '200']);
        assert.equal(r.code, 0, r.out);
        const shown = Number(/; (\d+) of 200 shown"/.exec(r.out)?.[1]);
        assert.ok(shown > 0 && shown < 200, r.out);
        assert.match(
          r.out,
          /^summary: "200 records from LOGPART, more exist; \d+ of 200 shown"\n/,
        );
        assert.ok(r.out.length <= OUTPUT_LIMIT);
        const hint = new RegExp(
          `Run \`priority-axi get LOGPART --limit 200 --offset ${shown}\` for the records after the ${shown} shown`,
        );
        assert.match(r.out, hint);
        assert.doesNotMatch(r.out, /--page 2/);
        // The hint's read starts at the first record not shown: none is skipped.
        const keys = (f.state.rows.LOGPART ?? [])
          .map((p) => String(p.PARTNAME))
          .sort((a, b) => a.localeCompare(b));
        const last = /\n {2}(\S+?),[^\n]*\nomitted:/.exec(r.out)?.[1];
        assert.equal(last, keys[shown - 1]);
        const next = await local([
          'get',
          'LOGPART',
          '--limit',
          '200',
          '--offset',
          String(shown),
        ]);
        assert.equal(next.code, 0, next.out);
        assert.match(next.out, new RegExp(`from record ${shown + 1}\\)`));
        assert.match(
          next.out,
          new RegExp(`\\]\\{[^}]*\\}:\\n {2}${keys[shown]},`),
        );
        // From page 2, the hint continues at the absolute record, without --page.
        const page2 = await local([
          'get',
          'LOGPART',
          '--limit',
          '200',
          '--page',
          '2',
        ]);
        const shown2 = Number(/; (\d+) of 200 shown"/.exec(page2.out)?.[1]);
        assert.match(
          page2.out,
          new RegExp(`--limit 200 --offset ${200 + shown2}\``),
        );
        const both = await local([
          'get',
          'LOGPART',
          '--page',
          '2',
          '--offset',
          '5',
        ]);
        assert.equal(both.code, 2);
        assert.match(both.out, /Use --page or --offset, not both/);
      },
    );
  });

  it('pages by --offset when it is given', async () => {
    const r = await run(['get', 'ORDERS', '--limit', '3', '--offset', '2']);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^summary: "3 records from ORDERS \(from record 3\), more exist"\n/,
    );
    assert.match(r.out, /\n {2}SO26000103,/);
    assert.match(
      r.out,
      /Run `priority-axi get ORDERS --limit 3 --offset 5` for the next 3/,
    );
  });

  it('shows sub-screen lines in key order, whatever order Priority sends', async () => {
    const order = fake.state.rows.ORDERS?.find(
      (o) => o.ORDNAME === 'SO26000103',
    );
    assert.ok(order);
    const lines = order.ORDERITEMS_SUBFORM as Record<string, unknown>[];
    order.ORDERITEMS_SUBFORM = [...lines].reverse();
    try {
      const r = await run([
        'show',
        'ORDERS',
        'SO26000103',
        '--with',
        'ORDERITEMS',
      ]);
      assert.equal(r.code, 0, r.out);
      assert.match(
        r.out,
        /ORDERITEMS\[3\]\{KLINE,[^}]*\}:\n {2}1,[^\n]*\n {2}2,[^\n]*\n {2}3,/,
      );
      assert.match(
        decodeURIComponent(fake.state.lastQuery ?? ''),
        /\$orderby=KLINE;\$top=6\)/,
      );
    } finally {
      order.ORDERITEMS_SUBFORM = lines;
    }
  });

  it('retries a read once after a short 429', async () => {
    await withFake({ throttleOnce: true }, async (f) => {
      const r = await runner(f)(['get', 'CURRENCIES']);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /^summary: 5 records from CURRENCIES\n/);
    });
  });
});

describe('show', () => {
  it('reads one record with key fields first, no help once it has the lines', async () => {
    const r = await run([
      'show',
      'ORDERS',
      'SO26000102',
      '--with',
      'ORDERITEMS',
      '--with',
      'SHIPTO2',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^screen: ORDERS\nrecord:\n {2}ORDNAME: SO26000102\n {2}CUSTNAME: C1002\n/,
    );
    assert.match(r.out, /\nORDERITEMS\[2\]\{KLINE,PARTNAME,PDES,TQUANT\}:\n/);
    assert.match(r.out, /\nSHIPTO2:\n {2}CUSTDES: Warehouse 7\n/);
    assert.doesNotMatch(r.out, /help\[/);
  });

  it('shows every non-empty field of each line with --full', async () => {
    const r = await run([
      'show',
      'ORDERS',
      'SO26000102',
      '--with',
      'ORDERITEMS',
      '--full',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /\nORDERITEMS\[2\]\{KLINE,PARTNAME,PDES,TQUANT,PRICE,DUEDATE\}:\n {2}1,P-100,Part 100,1,12\.5,2026-10-20\n {2}2,P-101,Part 101,2,25,2026-10-21\n/,
    );
  });

  it('shows a remarks sub-screen as plain text, not Priority HTML', async () => {
    const r = await run([
      'show',
      'ORDERS',
      'SO26000102',
      '--with',
      'ORDERSTEXT',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /\nORDERSTEXT:\n {2}TEXT: "תזמין צינור 110 כתום & ברך\\n\| הבהרה: אתר אונו"\n/,
    );
    assert.doesNotMatch(r.out, /<style|<p|&amp;/);
    const list = await run([
      'get',
      'ORDERS',
      '--where',
      'ORDNAME=SO26000102',
      '--with',
      'ORDERSTEXT',
      '--full',
    ]);
    assert.equal(list.code, 0, list.out);
    assert.match(
      list.out,
      /,ORDERSTEXT\{TEXT\}\}:\n.*,"תזמין צינור 110 כתום & ברך\\n\| הבהרה: אתר אונו"\n/,
    );
    assert.doesNotMatch(list.out, /<style|<p/);
  });

  it('cuts long text with its size and the --full read', async () => {
    const r = await run(['show', 'CUSTOMERS', 'C1002']);
    assert.match(
      r.out,
      /… \(truncated, 653 code points total; use --full to see all\)/,
    );
    const full = await run(['show', 'CUSTOMERS', 'C1002', '--full']);
    assert.doesNotMatch(full.out, /truncated/);
  });

  it('answers not_found for a missing key', async () => {
    const r = await run(['show', 'ORDERS', 'SO-NONE']);
    assert.equal(r.code, 1);
    assert.match(r.out, /^message: No ORDERS record has ORDNAME SO-NONE\./);
    assert.match(r.out, /code: not_found/);
  });

  it('asks for --key on a compound key', async () => {
    const r = await run(['show', 'DOCUMENTS_e', 'X']);
    assert.equal(r.code, 2);
    assert.match(
      r.out,
      /compound key \(DOCNO, TYPE\)\. Use --key DOCNO=<value> --key TYPE=<value>/,
    );
  });
});

describe('changes', () => {
  it('reads records changed since a date or a relative time', async () => {
    const r = await run(['changes', 'ORDERS', '--since', '2026-10-08']);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^summary: "3 records from ORDERS changed since 2026-10-08T00:00:00Z"\n/,
    );
    const rel = await run(['changes', 'ORDERS', '--since', '7d']);
    assert.match(rel.out, /changed since 2026-10-29T12:00:00Z/);
    assert.match(
      fake.state.lastQuery ?? '',
      /\$since=2026-10-29T12%3A00%3A00Z/,
    );
  });

  it('explains that a screen without a BPM status workflow has no change tracking', async () => {
    const r = await run(['changes', 'CURRENCIES', '--since', '7d']);
    assert.equal(r.code, 1);
    assert.match(r.out, /\ncode: unsupported_query\n/);
    assert.match(r.out, /CURRENCIES has no status workflow \(BPM\)/);
    assert.match(r.out, /priority-axi get CURRENCIES/);
  });

  it('needs --since', async () => {
    const r = await run(['changes', 'ORDERS']);
    assert.equal(r.code, 2);
    assert.match(r.out, /changes needs --since/);
  });
});

describe('create', () => {
  it('shows a dry run without sending anything', async () => {
    const posts = fake.state.posts;
    const r = await run([
      'create',
      'ORDERS',
      '--set',
      'CUSTNAME=C1001',
      '--line',
      'ORDERITEMS',
      'PARTNAME=P-100',
      'TQUANT=5',
      '--dry-run',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /^dry_run: true\nrequest: POST \/odata\/Priority\/tabula\.ini\/a150125\/ORDERS\nbody:\n {2}CUSTNAME: C1001\n {2}ORDERITEMS_SUBFORM\[1\]\{PARTNAME,TQUANT\}:\n {4}P-100,5\ntransactions: 2\n/,
    );
    assert.match(
      r.out,
      /Run `priority-axi create ORDERS --set CUSTNAME=C1001 --line ORDERITEMS PARTNAME=P-100 TQUANT=5` to send it/,
    );
    assert.equal(fake.state.posts, posts);
  });

  it('creates once with lines and names the read command', async () => {
    const posts = fake.state.posts;
    const r = await run([
      'create',
      'ORDERS',
      '--set',
      'CUSTNAME=C1003',
      '--line',
      'ORDERITEMS',
      'PARTNAME=P-9',
      'TQUANT=2',
      'PRICE=10.5',
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^created: ORDERS\nkey: SO26000\d+\ntransactions: 2\n/);
    assert.match(r.out, /Run `priority-axi show ORDERS SO26000\d+` to read it/);
    assert.equal(fake.state.posts, posts + 1);
    const created = fake.state.rows.ORDERS?.at(-1);
    assert.deepEqual(created?.ORDERITEMS_SUBFORM, [
      { PARTNAME: 'P-9', TQUANT: 2, PRICE: 10.5 },
    ]);
  });

  it('writes a +02:00 time as its wall-clock digits, not shifted a day back', async () => {
    const args = [
      'create',
      'ORDERS',
      '--set',
      'CUSTNAME=C1002',
      '--set',
      'DUEDATE=2026-11-20T01:00:00+02:00',
    ];
    const dry = await run([...args, '--dry-run']);
    assert.match(dry.out, /\n {2}DUEDATE: "2026-11-20T01:00:00Z"\n/);
    const r = await run(args);
    assert.equal(r.code, 0, r.out);
    assert.equal(
      fake.state.rows.ORDERS?.at(-1)?.DUEDATE,
      '2026-11-20T01:00:00Z',
    );
    assert.match(r.out, /\n {2}DUEDATE: 2026-11-20\n/);
  });

  it('sends a duplicate once and reports already_exists', async () => {
    const posts = fake.state.posts;
    const r = await run([
      'create',
      'ORDERS',
      '--set',
      'ORDNAME=SO26000101',
      '--set',
      'CUSTNAME=C1001',
    ]);
    assert.equal(r.code, 1);
    assert.match(r.out, /code: already_exists/);
    assert.equal(fake.state.posts, posts + 1);
  });

  it('passes Priority required-field messages through', async () => {
    const r = await run(['create', 'ORDERS', '--set', 'CDES=x']);
    assert.equal(r.code, 1);
    assert.match(
      r.out,
      /^message: יש למלא ערך בשדה מס\. לקוח\ncode: priority_rejected\n/,
    );
  });

  it('refuses bad bodies before sending', async () => {
    const posts = fake.state.posts;
    for (const [args, pattern] of [
      [['create', 'ORDERS', '--set', 'POSITIONDES=x'], /read-only/],
      [['create', 'ORDERS', '--set', 'ORD=5'], /internal ID|read-only/],
      [
        ['create', 'ORDERS', '--set', 'CUSTNAME=12345678901234567'],
        /at most 16 characters/,
      ],
      [
        ['create', 'ORDERS', '--line', 'ORDERITEMS', 'TQUANT=1,5'],
        /with a point/,
      ],
      [
        ['create', 'ORDERS', '--set', 'CUSTNAME=C1', 'PARTNAME=P'],
        /belongs to a --line/,
      ],
      [
        ['create', 'ORDERS', '--set', 'CUSTNAME=C1', '--set', 'custname=C2'],
        /more than once/,
      ],
      [
        [
          'create',
          'ORDERS',
          '--line',
          'SHIPTO2',
          'ADDRESS=a',
          '--line',
          'SHIPTO2',
          'ADDRESS=b',
        ],
        /holds one record/,
      ],
      [['create', 'ORDERS'], /Nothing to create/],
    ] as const) {
      const r = await run([...args]);
      assert.equal(r.code, 2, `${args.join(' ')}\n${r.out}`);
      assert.match(r.out, pattern);
    }
    assert.equal(fake.state.posts, posts);
  });

  it('reports a create whose line Priority refused as partly_saved, names the saved record, and sends nothing more', async () => {
    const posts = fake.state.posts;
    const count = fake.state.rows.ORDERS?.length ?? 0;
    const r = await run([
      'create',
      'ORDERS',
      '--set',
      'CUSTNAME=C1003',
      '--set',
      'DETAILS=[test] bad part',
      '--line',
      'ORDERITEMS',
      'PARTNAME=NOSUCHPART-XYZ',
      'TQUANT=1',
    ]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\ncode: partly_saved\n/);
    assert.match(
      r.out,
      /^message: "?Priority saved the ORDERS record, and any lines before line 2, but refused line 2 \(line 1 is the record itself\)\. Do not create it again\./,
    );
    // The fake saved the order without its line, as QA does; one read found it.
    assert.equal(fake.state.posts, posts + 1);
    assert.equal(fake.state.rows.ORDERS?.length, count + 1);
    const saved = String(fake.state.rows.ORDERS?.at(-1)?.ORDNAME);
    assert.deepEqual(fake.state.rows.ORDERS?.at(-1)?.ORDERITEMS_SUBFORM, []);
    assert.match(r.out, new RegExp(`\\nsaved: ${saved}\\n`));
    assert.match(r.out, /\nline: 2\n/);
    assert.match(r.out, /\npriority: "?שורה 2- מק\\?"ט NOSUCHPART-XYZ/);
    assert.match(
      r.out,
      new RegExp(
        `priority-axi add-line ORDERS ${saved} ORDERITEMS F=V\\.\\.\\.`,
      ),
    );
    assert.match(
      decodeURIComponent(fake.state.lastQuery ?? ''),
      /\$filter=CUSTNAME eq 'C1003' and DETAILS eq '\[test\] bad part'&\$select=ORDNAME&\$orderby=ORDNAME desc&\$top=3/,
    );
  });

  it('keeps a refusal of the record itself (line 1) as priority_rejected', async () => {
    const r = await run([
      'create',
      'CUSTOMERS',
      '--set',
      'CUSTDES=New Ltd',
      '--line',
      'CUSTPROJECTS',
      'PROJDES=x',
    ]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\ncode: priority_rejected\n/);
  });

  it('takes the same record from --json-file', async () => {
    const path = join(tempDir(), 'order.json');
    writeFileSync(
      path,
      JSON.stringify({
        CUSTNAME: 'C1002',
        ORDERITEMS: [{ PARTNAME: 'P-1', TQUANT: 3 }],
        SHIPTO2_SUBFORM: { ADDRESS: 'Dock 2' },
      }),
    );
    const r = await run(['create', 'ORDERS', '--json-file', path, '--dry-run']);
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      /ORDERITEMS_SUBFORM\[1\]\{PARTNAME,TQUANT\}:\n {4}P-1,3\n {2}SHIPTO2_SUBFORM:\n {4}ADDRESS: Dock 2\ntransactions: 3\n/,
    );
    const both = await run([
      'create',
      'ORDERS',
      '--json-file',
      path,
      '--set',
      'CDES=x',
    ]);
    assert.equal(both.code, 2);
  });

  it('reports a Gate hold with the action id and sends exactly once', async () => {
    await withFake({ gate: 'hold' }, async (f) => {
      const r = await runner(f)([
        'create',
        'CUSTOMERS',
        '--set',
        'CUSTDES=New Customer Ltd',
      ]);
      assert.equal(r.code, 1);
      assert.match(
        r.out,
        /^message: The owner has an approval card for this request\. Do not retry\. Run `comis action wait A-1`\.\ncode: held_for_approval\n/,
      );
      assert.match(r.out, /\naction: A-1\n/);
      assert.equal(f.state.posts, 1);
    });
  });

  it('reports the Gate reconnect refusal', async () => {
    await withFake({ gate: 'reconnect' }, async (f) => {
      const r = await runner(f)(['get', 'CUSTOMERS']);
      assert.equal(r.code, 1);
      assert.match(r.out, /code: reconnect_needed/);
    });
  });
});

describe('update, add-line and update-line', () => {
  const ROOT = '/odata/Priority/tabula.ini/a150125';
  async function newOrder(): Promise<string> {
    const r = await run(['create', 'ORDERS', '--set', 'CUSTNAME=C1001']);
    assert.equal(r.code, 0, r.out);
    const key = /key: (SO26000\d+)/.exec(r.out)?.[1];
    assert.ok(key, r.out);
    return key;
  }

  it('shows each change as a dry run without sending it', async () => {
    const key = await newOrder();
    const posts = fake.state.posts;
    for (const [args, request] of [
      [
        ['update', 'ORDERS', key, '--set', 'DETAILS=new', '--dry-run'],
        `PATCH ${ROOT}/ORDERS('${key}')`,
      ],
      [
        [
          'add-line',
          'ORDERS',
          key,
          'ORDERITEMS',
          'PARTNAME=P-9',
          'TQUANT=2',
          '--dry-run',
        ],
        `POST ${ROOT}/ORDERS('${key}')/ORDERITEMS_SUBFORM`,
      ],
      [
        [
          'update-line',
          'ORDERS',
          key,
          'ORDERITEMS',
          '1',
          '--set',
          'TQUANT=3',
          '--dry-run',
        ],
        `PATCH ${ROOT}/ORDERS('${key}')/ORDERITEMS_SUBFORM(KLINE=1)`,
      ],
    ] as const) {
      const r = await run([...args]);
      assert.equal(r.code, 0, r.out);
      assert.ok(
        r.out.startsWith(`dry_run: true\nrequest: ${request}\n`),
        r.out,
      );
      assert.match(r.out, /transactions: 1\n/);
    }
    assert.equal(fake.state.posts, posts);
  });

  it('updates a record, adds a line and changes it, each sent once', async () => {
    const key = await newOrder();
    const posts = fake.state.posts;
    const updated = await run([
      'update',
      'ORDERS',
      key,
      '--set',
      'DETAILS=site B',
    ]);
    assert.equal(updated.code, 0, updated.out);
    assert.match(updated.out, /^updated: ORDERS\n/);
    const added = await run([
      'add-line',
      'ORDERS',
      key,
      'ORDERITEMS',
      'PARTNAME=P-9',
      'TQUANT=2',
    ]);
    assert.equal(added.code, 0, added.out);
    assert.match(added.out, /^added: ORDERS\n/);
    const changed = await run([
      'update-line',
      'ORDERS',
      key,
      'ORDERITEMS',
      'KLINE=1',
      '--set',
      'TQUANT=6',
    ]);
    assert.equal(changed.code, 0, changed.out);
    assert.equal(fake.state.posts, posts + 3);
    const row = fake.state.rows.ORDERS?.find((r) => r.ORDNAME === key);
    assert.equal(row?.DETAILS, 'site B');
    assert.deepEqual(row?.ORDERITEMS_SUBFORM, [
      { PARTNAME: 'P-9', TQUANT: 6, KLINE: 1 },
    ]);
  });

  it('reports a change the Gate holds for the owner, sent once', async () =>
    withFake({ gate: 'hold' }, async (held) => {
      const r = await runner(held)([
        'update',
        'ORDERS',
        'SO26000101',
        '--set',
        'DETAILS=x',
      ]);
      assert.equal(r.code, 1);
      assert.match(r.out, /code: held_for_approval/);
      assert.equal(held.state.posts, 1);
    }));

  it("passes Priority's 400 for a missing record or line through", async () => {
    const missing = await run([
      'update',
      'ORDERS',
      'SO99999999',
      '--set',
      'DETAILS=x',
    ]);
    assert.equal(missing.code, 1);
    assert.match(missing.out, /\ncode: priority_rejected\n/);
    assert.match(missing.out, /SO99999999: לא קיימת רשומה כזו/);
    const key = await newOrder();
    const line = await run([
      'update-line',
      'ORDERS',
      key,
      'ORDERITEMS',
      'KLINE=99',
      '--set',
      'TQUANT=1',
    ]);
    assert.equal(line.code, 1);
    assert.match(line.out, /A record with the specified key was not found/);
  });

  it('quotes the key in the read-back hint', async () => {
    const created = await run([
      'create',
      'ORDERS',
      '--set',
      'ORDNAME=SO X1',
      '--set',
      'CUSTNAME=C1001',
    ]);
    assert.equal(created.code, 0, created.out);
    const r = await run(['update', 'ORDERS', 'SO X1', '--set', 'DETAILS=y']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Run `priority-axi show ORDERS 'SO X1' --with <SUB>`/);
  });

  it('refuses a key or a change the Gate would refuse, before sending', async () => {
    const posts = fake.state.posts;
    for (const [args, pattern] of [
      [
        ['update', 'ORDERS', 'SO1/..', '--set', 'DETAILS=x'],
        /cannot hold a slash/,
      ],
      [
        ['update', 'ORDERS', 'SO%2F1', '--set', 'DETAILS=x'],
        /cannot hold a slash, a percent sign/,
      ],
      [['update', 'ORDERS', 'a\\b', '--set', 'DETAILS=x'], /a backslash/],
      [['update', 'ORDERS', 'SO..1', '--set', 'DETAILS=x'], /two dots/],
      [['update', 'ORDERS', 'SO1', '--set', 'ORDNAME=SO2'], /names the record/],
      [['update', 'ORDERS', 'SO1', '--set', 'POSITIONDES=x'], /read-only/],
      [['update', 'ORDERS', 'SO1'], /Nothing to change/],
      [['add-line', 'ORDERS', 'SO1', 'NOSUCH', 'A=1'], /has no sub-screen/],
      [
        [
          'update-line',
          'ORDERS',
          'SO1',
          'ORDERITEMS',
          'x',
          '--set',
          'TQUANT=1',
        ],
        /whole number/,
      ],
      [
        ['update', 'ORDERS', 'x'.repeat(260), '--set', 'DETAILS=x'],
        /longer than|at most/,
      ],
    ] as const) {
      const r = await run([...args]);
      assert.equal(r.code, 2, `${args.join(' ')}\n${r.out}`);
      assert.match(r.out, pattern, args.join(' '));
    }
    assert.equal(fake.state.posts, posts);
  });
});

describe('a write whose answer is lost', () => {
  it('says a create or update may have been saved when the connection breaks after it was sent', async () =>
    withFake({ lose: 'drop' }, async (f) => {
      const local = runner(f);
      const count = f.state.rows.ORDERS?.length ?? 0;
      const r = await local(['create', 'ORDERS', '--set', 'CUSTNAME=C1001']);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /\ncode: unreachable\n/);
      assert.match(
        r.out,
        /The connection to Priority broke after the create was sent, so Priority may have saved the create\. Check with `priority-axi show` or `priority-axi get` before sending it again\. Do not retry\./,
      );
      assert.doesNotMatch(r.out, /could not be reached/);
      // It did land, once.
      assert.equal(f.state.posts, 1);
      assert.equal(f.state.rows.ORDERS?.length, count + 1);
      const u = await local([
        'update',
        'ORDERS',
        'SO26000101',
        '--set',
        'DETAILS=z',
      ]);
      assert.match(u.out, /may have saved the update\. .*Do not retry\./);
      assert.equal(f.state.rows.ORDERS?.[0]?.DETAILS, 'z');
      assert.equal(f.state.posts, 2);
    }));

  it('says the same when Priority does not answer a write in time', async () =>
    withFake({ lose: 'stall-writes' }, async (f) => {
      const r = await runner(f, tempDir(), { timeouts: { write: 300 } })([
        'add-line',
        'ORDERS',
        'SO26000101',
        'ORDERITEMS',
        'PARTNAME=P-100',
        'TQUANT=1',
      ]);
      assert.equal(r.code, 1, r.out);
      assert.match(
        r.out,
        /Priority did not answer within 1 s after the new line was sent, so Priority may have saved the new line\. .*Do not retry\./,
      );
      assert.equal(f.state.posts, 1);
    }));

  it('says nothing was sent when Priority refuses the connection', async () => {
    const cache = tempDir();
    const f = await startFake();
    const local = runner(f, cache);
    assert.equal((await local(['get', 'ORDERS', '--limit', '1'])).code, 0);
    await f.close();
    // Let the client see its kept-alive connection close; a reset on a reused
    // connection could come after sending, and is reported as such.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const r = await local(['create', 'ORDERS', '--set', 'CUSTNAME=C1001']);
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /^message: "?Priority could not be reached, so nothing was sent\. Check the address, or whether the Gate is running\./,
    );
  });
});

describe('COMIS_DEADLINE', () => {
  it('cuts a read short at the deadline and says to run it from a worker', async () =>
    withFake({ lose: 'stall-reads' }, async (f) => {
      const started = Date.now();
      const r = await runner(f)(['get', 'ORDERS'], {
        COMIS_DEADLINE: String(Date.now() + 2500),
      });
      assert.equal(r.code, 1, r.out);
      assert.ok(Date.now() - started < 2500);
      assert.match(
        r.out,
        /Priority did not answer within the \d s left before this command's deadline\. Run it from a worker/,
      );
    }));

  it('refuses a write without sending it when too little time is left for the approval hold', async () => {
    const cache = tempDir();
    const local = runner(fake, cache);
    await local(['get', 'ORDERS', '--limit', '1']);
    const posts = fake.state.posts;
    const r = await local(['create', 'ORDERS', '--set', 'CUSTNAME=C1001'], {
      COMIS_DEADLINE: String(Date.now() + 20_000),
    });
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /not enough time for the owner's approval hold, so nothing was sent\. Run it in a worker/,
    );
    assert.equal(fake.state.posts, posts);
    const late = await local(['get', 'ORDERS'], {
      COMIS_DEADLINE: String(Date.now() + 500),
    });
    assert.match(
      late.out,
      /ran out before Priority was asked\. Run it from a worker/,
    );
    const bad = await local(['get', 'ORDERS'], { COMIS_DEADLINE: 'soon' });
    assert.equal(bad.code, 2);
    assert.match(
      bad.out,
      /COMIS_DEADLINE must be a time in epoch milliseconds/,
    );
  });
});
