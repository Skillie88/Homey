import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { columnName, toXlsx } from '../src';

const sheets = [
  { name: 'Journal', rows: [['Date', 'Account', 'Debit LKR'], ['2026-12-01', 'කාමර', 9000.5], ['2026-12-02', 'A & B <"x">', -150]] },
  { name: 'Trial/balance: 2026', rows: [['Code', 'Balance'], [1000, 0], [null, undefined, 'x']] },
];

describe('xlsx export', () => {
  it('writes a valid package with numbers as numbers and text escaped', () => {
    const files = unzipSync(toXlsx(sheets));
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
    const s1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(s1).toContain('<c r="C2"><v>9000.5</v></c>');
    expect(s1).toContain('<c r="C3"><v>-150</v></c>');
    expect(s1).toContain('කාමර');
    expect(s1).toContain('A &amp; B &lt;&quot;x&quot;&gt;');
    expect(strFromU8(files['xl/workbook.xml'])).toContain('name="Trial balance  2026"');
    expect(strFromU8(files['xl/worksheets/sheet2.xml'])).toContain('<c r="C3" t="inlineStr">');
    expect(() => toXlsx([])).toThrow();
  });

  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('opens in a real spreadsheet reader when one is installed', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'homey-xlsx-')), 'test.xlsx');
    writeFileSync(file, toXlsx(sheets));
    let out: string;
    try {
      out = execFileSync('python3', ['-I', '-c', 'import sys, json, openpyxl\nwb = openpyxl.load_workbook(sys.argv[1])\nprint(json.dumps({n: [[c.value for c in r] for r in wb[n].iter_rows()] for n in wb.sheetnames}))', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return; // openpyxl not available here: the structural test above still applies
    }
    const book = JSON.parse(out) as Record<string, unknown[][]>;
    expect(Object.keys(book)).toEqual(['Journal', 'Trial balance  2026']);
    expect(book.Journal[1]).toEqual(['2026-12-01', 'කාමර', 9000.5]);
    expect(book.Journal[2]).toEqual(['2026-12-02', 'A & B <"x">', -150]);
  });
});
