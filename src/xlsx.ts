/** Reads the cell values in columns A-D of an .xlsx file. Only what an import needs: no styles, no writing. */
import { strFromU8, unzipSync } from 'fflate';
import { toSerial } from './format';
import { AppError, Tab } from './book';

const MAX_PART = 100_000_000; // a small zip can unpack to something huge
const DAYS_1904 = 1462; // files from old Macs count dates from 1904

const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const decode = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : NAMED[name] ?? all);
const attr = (attrs: string, name: string) => {
  const v = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return v ? decode(v[1] ?? v[2]) : undefined;
};
/** Every <tag> as [attributes, content]. */
const each = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}((?:\\s[^>]*?)?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g'))].map((m) => [m[1], m[2] ?? ''] as const);
/** Rich text is split over several <t>; <rPh> holds a pronunciation, not the text. */
const textOf = (xml: string) => each(xml.replace(/<rPh[\s\S]*?<\/rPh>/g, ''), 't').map(([, s]) => decode(s)).join('');

const column = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function valueOf(attrs: string, xml: string, shared: string[]): unknown {
  const type = attr(attrs, 't');
  if (type === 'inlineStr') return textOf(xml);
  const v = each(xml, 'v')[0]?.[1];
  if (v === undefined || v === '') {
    // A formula saved without its result. Show it as text, so an amount is never dropped silently.
    const f = each(xml, 'f')[0];
    return f && type !== 'str' ? `=${decode(f[1]) || '?'}` : '';
  }
  if (type === 's') return shared[Number(v)] ?? '';
  if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
  if (type === 'd') {
    const d = v.match(/^(\d{4})-(\d\d)-(\d\d)/);
    return d ? toSerial(Number(d[1]), Number(d[2]), Number(d[3])) : decode(v);
  }
  if (type === 'str' || type === 'e') return decode(v);
  return Number.isFinite(Number(v)) ? Number(v) : decode(v);
}

function rowsOf(xml: string, shared: string[], dateShift: number): unknown[][] {
  const rows: unknown[][] = [];
  let r = -1;
  for (const [rowAttrs, cells] of each(xml, 'row')) {
    r = Number(attr(rowAttrs, 'r') ?? r + 2) - 1;
    let c = -1;
    for (const [attrs, content] of each(cells, 'c')) {
      const ref = attr(attrs, 'r');
      c = ref ? column(ref) : c + 1;
      if (c > 3) continue;
      const v = valueOf(attrs, content, shared);
      if (v === '') continue;
      while (rows.length <= r) rows.push([]);
      rows[r][c] = c === 2 && typeof v === 'number' ? v + dateShift : v;
    }
  }
  return rows;
}

export function readXlsx(bytes: Uint8Array): Tab[] {
  try {
    const files = unzipSync(bytes, {
      filter: (f) => {
        if (!/\.(xml|rels)$/i.test(f.name)) return false;
        if (f.originalSize > MAX_PART) throw new Error('too large');
        return true;
      },
    });
    // Some programs write <x:row> instead of <row>.
    const part = (name: string) => (files[name] ? strFromU8(files[name]).replace(/<(\/?)[\w.-]+:(?=[\w])/g, '<$1') : '');
    const workbook = part('xl/workbook.xml');
    if (!workbook) throw new Error('not a workbook');
    const targets = new Map(each(part('xl/_rels/workbook.xml.rels'), 'Relationship').map(([a]) => {
      const target = attr(a, 'Target') ?? '';
      return [attr(a, 'Id'), target.startsWith('/') ? target.slice(1) : `xl/${target}`] as const;
    }));
    const shared = each(part('xl/sharedStrings.xml'), 'si').map(([, s]) => textOf(s));
    const dateShift = each(workbook, 'workbookPr').some(([a]) => /^(1|true)$/.test(attr(a, 'date1904') ?? '')) ? DAYS_1904 : 0;
    return each(workbook, 'sheet').map(([a], i) => ({
      id: i + 1,
      name: attr(a, 'name') ?? `Sheet ${i + 1}`,
      hidden: /hidden/i.test(attr(a, 'state') ?? ''),
      rows: rowsOf(part(targets.get(attr(a, 'r:id')) ?? ''), shared, dateShift),
    }));
  } catch {
    throw new AppError('badfile'); // an old .xls, a password, or not a spreadsheet
  }
}
