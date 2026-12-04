// get and show name the sub-screen that holds a screen's lines.
// The metadata and records here are invented.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decode } from '@toon-format/toon';
import { main } from '../../src/cli/run.ts';
import { json, makeIo, type Route, standardRoutes } from '../helpers.ts';

const text = { $Type: 'Edm.String' };
const nav = (name: string, many = true) => ({
  $Kind: 'NavigationProperty',
  $Type: `Priority.OData.${name}`,
  ...(many ? { $Collection: true } : {}),
});
const type = (key: string[], props: Record<string, unknown> = {}) => ({
  $Kind: 'EntityType',
  $Key: key,
  ...Object.fromEntries(key.map((k) => [k, text])),
  ...props,
});
const set = (name: string) => ({
  $Collection: true,
  $Type: `Priority.OData.${name}`,
});

/** A purchase order screen, an invoice screen with a compound key, and one without lines. */
const CSDL = {
  $EntityContainer: 'Priority.OData.DefaultContainer',
  'Priority.OData': {
    DefaultContainer: {
      $Kind: 'EntityContainer',
      PORDERS: set('PORDERS'),
      CINVOICES: set('CINVOICES'),
      SUPPLIERS: set('SUPPLIERS'),
    },
    PORDERS: type(['ORDNAME'], {
      SUPNAME: text,
      ORDCOMITEMS_SUBFORM: nav('ORDCOMITEMS'),
      PORDERITEMS_SUBFORM: nav('PORDERITEMS'),
      PORDERSTEXT_SUBFORM: nav('PORDERSTEXT', false),
    }),
    PORDERITEMS: type(['KLINE'], { PARTNAME: text }),
    ORDCOMITEMS: type(['KLINE']),
    PORDERSTEXT: type([], { TEXT: text }),
    CINVOICES: type(['IVNUM', 'IVTYPE'], {
      CINVOICEITEMS_SUBFORM: nav('CINVOICEITEMS'),
    }),
    CINVOICEITEMS: type(['KLINE'], { PARTNAME: text }),
    SUPPLIERS: type(['SUPNAME'], { SUPITEMS_SUBFORM: nav('SUPITEMS') }),
    SUPITEMS: type(['KLINE']),
  },
};

const rows =
  (...value: Array<Record<string, unknown>>): Route =>
  () =>
    json(200, { value });

const ORDER = { ORDNAME: 'PO26000001', SUPNAME: 'S1001' };

async function help(
  args: string[],
  routes: Record<string, Route> = {},
): Promise<string[]> {
  const t = makeIo(
    {
      ...standardRoutes(),
      $metadata: () => json(200, CSDL),
      PORDERS: rows(ORDER),
      CINVOICES: rows({ IVNUM: 'IN1', IVTYPE: 'C' }),
      SUPPLIERS: rows({ SUPNAME: 'S1001' }),
      ...routes,
    },
    { PRIORITY_COMPANY: 'demo' },
  );
  const code = await main(args, t.io);
  assert.equal(code, 0, t.output());
  const doc = decode(t.output()) as { help?: string[] };
  return doc.help ?? [];
}

describe('the hint for a screen lines sub-screen', () => {
  it('follows get with the show command that reads the lines', async () => {
    assert.deepEqual(await help(['get', 'PORDERS']), [
      'Run `priority-axi show PORDERS <ORDNAME>` for one record',
      'Run `priority-axi show PORDERS <ORDNAME> --with PORDERITEMS` for its lines',
    ]);
  });

  it('keeps the connection flags, so the command runs as printed', async () => {
    const flags = ['--user', 'user b', '--company', 'demo'];
    const get = await help(['get', 'PORDERS', '--limit', '5', ...flags]);
    assert.equal(
      get[1],
      "Run `priority-axi show PORDERS <ORDNAME> --user 'user b' --company demo --with PORDERITEMS` for its lines",
    );
    assert.deepEqual(await help(['show', 'PORDERS', 'PO26000001', ...flags]), [
      "Run `priority-axi show PORDERS PO26000001 --user 'user b' --company demo --with PORDERITEMS` for its lines",
    ]);
  });

  it('names every part of a compound key after get', async () => {
    assert.deepEqual(await help(['get', 'CINVOICES']), [
      "Run `priority-axi show CINVOICES --key 'IVNUM=<IVNUM>' --key 'IVTYPE=<IVTYPE>' --with CINVOICEITEMS` for its lines",
    ]);
  });

  it('follows show with the same record, keeping its flags', async () => {
    assert.deepEqual(await help(['show', 'porders', 'PO26000001']), [
      'Run `priority-axi show PORDERS PO26000001 --with PORDERITEMS` for its lines',
    ]);
    assert.deepEqual(
      await help(['show', 'PORDERS', 'PO26000001', '--with', 'PORDERSTEXT']),
      [
        'Run `priority-axi show PORDERS PO26000001 --with PORDERSTEXT --with PORDERITEMS` for its lines',
      ],
    );
    assert.deepEqual(
      await help([
        'show',
        'CINVOICES',
        '--key',
        'IVNUM=IN1',
        '--key',
        'IVTYPE=C',
      ]),
      [
        'Run `priority-axi show CINVOICES --key IVNUM=IN1 --key IVTYPE=C --with CINVOICEITEMS` for its lines',
      ],
    );
  });

  it('stays quiet when the lines were asked for', async () => {
    const get = await help(['get', 'PORDERS', '--with', 'porderitems']);
    assert.deepEqual(get, [
      'Run `priority-axi show PORDERS <ORDNAME>` for one record',
    ]);
    assert.deepEqual(
      await help([
        'show',
        'PORDERS',
        'PO26000001',
        '--with',
        'PORDERITEMS_SUBFORM',
      ]),
      [],
    );
  });

  it('stays quiet when no sub-screen is named for the screen lines', async () => {
    assert.deepEqual(await help(['show', 'SUPPLIERS', 'S1001']), []);
    assert.deepEqual(await help(['get', 'SUPPLIERS']), [
      'Run `priority-axi show SUPPLIERS <SUPNAME>` for one record',
    ]);
  });

  it('says nothing when get finds no record', async () => {
    assert.deepEqual(await help(['get', 'PORDERS'], { PORDERS: rows() }), []);
  });
});
