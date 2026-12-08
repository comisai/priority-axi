// values: the distinct values one field of a screen holds, with their counts,
// and the check that a status write uses one of them. A status description
// is the company's own text, in its own language: a value is taken from the
// records, never typed from the request's words.

import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { rowsOf } from '../http.ts';
import {
  type Field,
  type Resolved,
  resolveField,
  resolveScreen,
} from '../index/build.ts';
import { literal, queryString, whereToFilter } from '../odata.ts';
import { bounded, cut, render } from '../output/toon.ts';
import {
  commandLine,
  connectionFlags,
  intFlag,
  open,
  readScreen,
  type Session,
  screenIndex,
  shellWord,
  strings,
} from './common.ts';

/** Records read at most for one list; a bigger screen gives a partial list. */
export const SCAN = 5000;
/** Known values a refused status write names. */
const NAMED = 10;
/** A field whose values are a status description, such as ORDSTATUSDES. */
const STATUS = /STATUSDES$/;

export interface Known {
  /** Most used first. */
  values: Array<{ value: string; count: number }>;
  /** Records read. */
  read: number;
  /** More records exist than were read. */
  partial: boolean;
}

/**
 * The distinct non-empty values of a field, counted over the latest SCAN
 * records (the key in reverse order), so a large screen shows the values in
 * use now.
 */
export async function knownValues(
  s: Session,
  screen: Resolved,
  field: Field,
  filter?: string,
): Promise<Known> {
  const keys = screen.type.key.filter((k) =>
    screen.type.fields.some((f) => f.name === k),
  );
  const rows = rowsOf(
    await readScreen(
      s,
      screen.name,
      queryString({
        $filter: filter,
        $select: field.name,
        $orderby: keys.length
          ? keys.map((k) => `${k} desc`).join(',')
          : undefined,
        $top: SCAN + 1,
      }),
    ),
  );
  const read = rows.slice(0, SCAN);
  const counts = new Map<string, number>();
  for (const row of read) {
    const v = row[field.name];
    if (v === null || v === undefined || v === '') continue;
    const text = String(v);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const values = [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { values, read: read.length, partial: rows.length > SCAN };
}

/**
 * Refuse a status description that no record of the screen holds, unless
 * --allow-new-value. Checked before anything is sent, dry run included.
 */
export async function checkStatuses(
  s: Session,
  screen: Resolved,
  body: Record<string, unknown>,
): Promise<void> {
  if (s.input.values['allow-new-value'] === true) return;
  for (const [name, value] of Object.entries(body)) {
    if (!STATUS.test(name) || typeof value !== 'string' || value === '')
      continue;
    const field = screen.type.fields.find((f) => f.name === name);
    if (field?.type !== 'String') continue;
    // One record that holds this exact text is enough.
    const hit = rowsOf(
      await readScreen(
        s,
        screen.name,
        queryString({
          $filter: `${name} eq ${literal(field, value)}`,
          $select: name,
          $top: 1,
        }),
      ),
    );
    if (hit.some((r) => r[name] === value)) continue;
    const known = await knownValues(s, screen, field);
    if (known.values.some((v) => v.value === value)) continue;
    throw unknownValue(s, screen, field, known);
  }
}

function unknownValue(
  s: Session,
  screen: Resolved,
  field: Field,
  known: Known,
): AxiError {
  const where = { screen: screen.name, field: field.name };
  const read = `${known.read} ${screen.name} records read${known.partial ? ', the latest only' : ''}`;
  if (!known.values.length) {
    return new AxiError(
      'unknown_value',
      `No status values on ${screen.name}; ask for the exact text. No record has ${field.name} filled in (${read}), so there is no value to take it from. Send the exact text the owner gives with --allow-new-value.`,
      where,
    );
  }
  const named = known.values.slice(0, NAMED).map((v) => cut(v.value, 60));
  const rest = known.values.length - named.length;
  return new AxiError(
    'unknown_value',
    `No ${screen.name} record has that ${field.name}. Use a value the company already uses, as written; never your own words or a translation. Pass --allow-new-value only with exact text the owner gave.`,
    {
      ...where,
      known_values: `${named.join(', ')}${rest ? `, and ${rest} more` : ''} (${read})`,
      list: `Run \`priority-axi values ${screen.name} ${field.name}${connectionFlags(s.input.values)}\` to list them with their counts`,
    },
  );
}

/** values <SCREEN> <FIELD>: distinct non-empty values with their counts. */
export async function values(input: CommandInput): Promise<string> {
  const s = open(input);
  const { index } = await screenIndex(s);
  const screen = resolveScreen(index, input.positionals[0] ?? '');
  const raw = input.positionals[1] ?? '';
  if (!raw) throw usage(`Give a field of ${screen.name} after the screen.`);
  const field = resolveField(screen.type, screen.name, raw);
  const v = input.values;
  const limit = intFlag(v.limit, 'limit', 50, 1, 500);
  const filter = whereToFilter(strings(v.where), screen.type, screen.name);
  const known = await knownValues(s, screen, field, filter);
  const total = known.values.length;
  const listed = known.values.slice(0, limit);
  const head = `${field.name} on ${screen.name}:`;
  const records = `${known.read} records read`;
  const positionals = [screen.name, field.name];
  const partial = known.partial
    ? {
        partial: true,
        note: `Only the latest ${SCAN} records were read; values used only in older records are missing`,
      }
    : {};
  if (!total) {
    return render({
      summary: `${head} no values in ${records}`,
      records_read: known.read,
      ...partial,
    });
  }
  return bounded(
    {
      total: listed.length,
      narrower: commandLine('values', positionals, v, { limit: '10' }),
      build: (shown, fieldLimit) => {
        const help: string[] = [];
        if (listed.length < total) {
          const all = Math.min(total, 500);
          help.push(
            `Run \`${commandLine('values', positionals, v, { limit: String(all) })}\` for ${all === total ? 'all of them' : `the first ${all}`}`,
          );
        }
        if (known.partial)
          help.push(
            `Run \`${commandLine('values', positionals, v)} --where <F=V>\` to read older records`,
          );
        help.push(
          `Run \`priority-axi get ${screen.name} --where ${shellWord(`${field.name}=<value>`)}\` for the records with one value`,
        );
        const cutShown = shown < listed.length;
        return render(
          {
            summary: `${head} ${total} values in ${records}${listed.length < total ? `; ${listed.length} shown` : ''}${cutShown ? `, ${shown} fit` : ''}`,
            records_read: known.read,
            ...partial,
            values: listed.slice(0, shown).map((x) => ({
              value: cut(x.value, fieldLimit),
              count: x.count,
            })),
          },
          help,
        );
      },
    },
    false,
  );
}
