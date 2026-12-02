/**
 * The type zoo (smaltdb's readers and types, smaltql, smaltdf, smaltbi's grid, smaltkit's formatters, smaltts): values
 * at the edges, one case a row, each in the column of its type with the rest empty, and what each tests. The same at
 * every tier, and small.
 *
 * - `zoo`: the cases. Integers up to ±(2⁵³ − 1) are numbers; beyond, text (smaltdb returns an integer beyond the safe
 *   range as a bigint, JSON and a JavaScript number lose it). Codes that look like numbers, text that breaks CSV,
 *   Unicode, dates and instants at the edges, local times skipped and repeated where clocks change (with the instant
 *   each reads as by the generator's rule), decimals, numbers-as-text, booleans and JSON.
 * - `zoo_values`: the same, long: every value with the exact text written in the CSV file, its declared type and what a
 *   reader should make of it.
 * - `zoo/zoo.json`: the cases as JSON, where an empty string and a NULL stay apart (in CSV both are an empty field).
 */
import { isoUtc, localToInstant, parseDay, ZONES } from '../calendar.ts';
import { csvCell, jsonValue, type Cell } from '../format.ts';
import type { ColumnType } from '../schema.ts';
import { col, viewTable, type ViewContext } from './common.ts';

type ZooColumn = 'i' | 'big' | 'code' | 'txt' | 'day' | 'at' | 'local' | 'dec' | 'num_text' | 'flag' | 'doc';

interface Case {
  kind: string;
  what: string;
  column: ZooColumn;
  value: Cell;
  /** For a local time: its zone. */
  zone?: string;
  /** What a reader should make of it. */
  expect: string;
}

const TYPES: Record<ZooColumn, ColumnType> = { i: 'int', big: 'text', code: 'text', txt: 'text', day: 'date', at: 'timestamp', local: 'local', dec: 'decimal(6)', num_text: 'text', flag: 'bool', doc: 'json' };

const nest = (n: number): string => `${'['.repeat(n)}${']'.repeat(n)}`;

/** The cases, in order: case_id is the place in this list, from 1. */
export const ZOO_CASES: Case[] = [
  // Integers a 64-bit float holds exactly.
  { kind: 'integer', column: 'i', value: 0, what: 'Zero.', expect: 'INTEGER 0 (falsy in JavaScript: a test that 0 is not read as missing).' },
  { kind: 'integer', column: 'i', value: -1, what: 'Negative one.', expect: 'INTEGER -1.' },
  { kind: 'integer', column: 'i', value: 2147483647, what: '2³¹ − 1, the largest 32-bit signed integer.', expect: 'INTEGER 2147483647.' },
  { kind: 'integer', column: 'i', value: -2147483648, what: '−2³¹, the smallest 32-bit signed integer.', expect: 'INTEGER -2147483648.' },
  { kind: 'integer', column: 'i', value: 2147483648, what: '2³¹, one past 32-bit signed.', expect: 'INTEGER 2147483648 (an Int32Array would wrap it to -2147483648).' },
  { kind: 'integer', column: 'i', value: 4294967296, what: '2³², one past 32-bit unsigned.', expect: 'INTEGER 4294967296 (a Uint32Array would wrap it to 0).' },
  { kind: 'integer', column: 'i', value: 16777217, what: '2²⁴ + 1, the first integer a 32-bit float can’t hold.', expect: 'INTEGER 16777217; in a Float32Array (a GPU column) it becomes 16777216.' },
  { kind: 'integer', column: 'i', value: 1000000000000000, what: '10¹⁵.', expect: 'INTEGER 1000000000000000 (printed without an exponent).' },
  { kind: 'integer', column: 'i', value: 9007199254740991, what: '2⁵³ − 1, the largest safe integer.', expect: 'INTEGER 9007199254740991, a number in JavaScript (Number.MAX_SAFE_INTEGER).' },
  { kind: 'integer', column: 'i', value: -9007199254740991, what: '−(2⁵³ − 1), the smallest safe integer.', expect: 'INTEGER -9007199254740991, a number in JavaScript.' },
  // Integers beyond: as text, since CSV readers, JSON and JavaScript numbers lose them.
  { kind: 'big', column: 'big', value: '9007199254740992', what: '2⁵³: a float holds it, but also stands for 2⁵³ + 1.', expect: 'Read as INTEGER, smaltdb returns the bigint 9007199254740992n (beyond the safe range); as a JavaScript number it is exact but no longer safe.' },
  { kind: 'big', column: 'big', value: '9007199254740993', what: '2⁵³ + 1, the first integer a float can’t hold.', expect: 'As INTEGER, smaltdb returns 9007199254740993n; as a JavaScript or JSON number it reads as 9007199254740992.' },
  { kind: 'big', column: 'big', value: '-9007199254740993', what: '−(2⁵³ + 1).', expect: 'As INTEGER, -9007199254740993n; as a number, -9007199254740992.' },
  { kind: 'big', column: 'big', value: '9223372036854775807', what: '2⁶³ − 1, the largest 64-bit signed integer (SQLite’s and smaltdb’s INTEGER).', expect: 'As INTEGER, 9223372036854775807n; as a JavaScript number, 2⁶³ (printed 9223372036854776000).' },
  { kind: 'big', column: 'big', value: '-9223372036854775808', what: '−2⁶³, the smallest 64-bit signed integer.', expect: 'As INTEGER, -9223372036854775808n.' },
  { kind: 'big', column: 'big', value: '9223372036854775808', what: '2⁶³, one past INTEGER.', expect: 'It doesn’t fit INTEGER: SQLite reads it as the REAL 9.223372036854776e18; keep it as TEXT.' },
  { kind: 'big', column: 'big', value: '18446744073709551615', what: '2⁶⁴ − 1, the largest 64-bit unsigned integer.', expect: 'Beyond INTEGER: TEXT, or a REAL that loses its last digits.' },
  // Codes that look like numbers.
  { kind: 'code', column: 'code', value: '007', what: 'A code with leading zeros.', expect: 'TEXT 007. smaltdb’s CSV reader reads 007 as the integer 7 unless the column is typed TEXT.' },
  { kind: 'code', column: 'code', value: '00000', what: 'All zeros (a postal code).', expect: 'TEXT 00000, not 0.' },
  { kind: 'code', column: 'code', value: '0', what: 'A lone zero, as a code.', expect: 'TEXT 0.' },
  { kind: 'code', column: 'code', value: '-0', what: 'Minus zero, as a code.', expect: 'TEXT -0 (a number reader gives 0, or −0 in JavaScript).' },
  { kind: 'code', column: 'code', value: '+44', what: 'A leading plus (a dialling code).', expect: 'TEXT +44, not 44.' },
  { kind: 'code', column: 'code', value: '1e3', what: 'A code with an e between digits.', expect: 'TEXT 1e3; a number reader makes it 1000.' },
  { kind: 'code', column: 'code', value: '0x1F', what: 'A code that looks hexadecimal.', expect: 'TEXT 0x1F; JavaScript’s Number() makes it 31.' },
  { kind: 'code', column: 'code', value: '12345678901234567890', what: 'A twenty-digit id.', expect: 'TEXT; beyond INTEGER, and a float keeps only its first 16 or 17 digits.' },
  { kind: 'code', column: 'code', value: '1,000', what: 'A thousands separator.', expect: 'TEXT 1,000, quoted in CSV.' },
  { kind: 'code', column: 'code', value: '1.10', what: 'A version with a trailing zero.', expect: 'TEXT 1.10; a number reader makes it 1.1.' },
  { kind: 'code', column: 'code', value: '2024-01', what: 'A code that looks like a month.', expect: 'TEXT 2024-01; a date reader may make it 2024-01-01.' },
  { kind: 'code', column: 'code', value: 'TRUE', what: 'A code that looks boolean.', expect: 'TEXT TRUE; a boolean reader makes it true.' },
  // Text that breaks CSV, and empty against NULL.
  { kind: 'text', column: 'txt', value: '', what: 'An empty string.', expect: 'TEXT of length 0, not NULL (zoo.json keeps them apart; in this CSV both are an empty field).' },
  { kind: 'text', column: 'txt', value: null, what: 'NULL.', expect: 'NULL: missing, unlike the empty string above.' },
  { kind: 'text', column: 'txt', value: ' ', what: 'One space.', expect: 'TEXT of one space, quoted in CSV so it isn’t trimmed.' },
  { kind: 'text', column: 'txt', value: '   ', what: 'Only spaces.', expect: 'TEXT of three spaces.' },
  { kind: 'text', column: 'txt', value: ' padded ', what: 'Spaces at both ends.', expect: 'TEXT with its spaces.' },
  { kind: 'text', column: 'txt', value: 'a,b', what: 'A comma.', expect: 'One field a,b, quoted in CSV.' },
  { kind: 'text', column: 'txt', value: 'say "hi"', what: 'Double quotes.', expect: 'TEXT say "hi"; in CSV the quotes are doubled inside quotes.' },
  { kind: 'text', column: 'txt', value: 'line one\nline two', what: 'A line feed inside a value.', expect: 'One field over two lines, quoted in CSV.' },
  { kind: 'text', column: 'txt', value: 'line one\r\nline two', what: 'A carriage return and line feed inside a value.', expect: 'One field, its CR LF kept.' },
  { kind: 'text', column: 'txt', value: 'tab\there', what: 'A tab (a TSV reader’s separator).', expect: 'TEXT with a tab in it.' },
  { kind: 'text', column: 'txt', value: '\uFEFFbom', what: 'A byte-order mark at the start of a value (not of the file).', expect: 'TEXT starting with U+FEFF; a reader that strips a BOM only at the file’s start keeps it.' },
  { kind: 'text', column: 'txt', value: 'NULL', what: 'The word NULL.', expect: 'TEXT NULL, not a missing value.' },
  { kind: 'text', column: 'txt', value: 'null', what: 'The word null.', expect: 'TEXT null.' },
  { kind: 'text', column: 'txt', value: 'N/A', what: 'A placeholder some exports write for missing.', expect: 'TEXT N/A, unless a reader is told it means NULL.' },
  { kind: 'text', column: 'txt', value: '-', what: 'A dash placeholder.', expect: 'TEXT -.' },
  { kind: 'text', column: 'txt', value: 'O\'Brien', what: 'A single quote (SQL string escaping).', expect: 'TEXT O\'Brien; in an SQL literal it is written \'O\'\'Brien\'.' },
  { kind: 'text', column: 'txt', value: 'C:\\temp\\new', what: 'Backslashes.', expect: 'TEXT with two backslashes; no escape processing (\\n here is a backslash and an n).' },
  { kind: 'text', column: 'txt', value: 'Robert\'); DROP TABLE customers;--', what: 'Text shaped like SQL injection.', expect: 'TEXT, bound as a parameter: nothing runs.' },
  { kind: 'text', column: 'txt', value: '<b>bold</b> & <script>alert(1)</script>', what: 'HTML in a value.', expect: 'TEXT, escaped wherever a page shows it.' },
  { kind: 'text', column: 'txt', value: 'coffee '.repeat(1430).trimEnd(), what: 'Long text: 10,009 characters.', expect: 'TEXT of 10,009 characters, kept whole.' },
  { kind: 'text', column: 'txt', value: '2016-12-31T23:59:60Z', what: 'A leap second, as text.', expect: 'TEXT; as a timestamp most readers refuse it, or read 2017-01-01T00:00:00Z.' },
  // Unicode.
  { kind: 'unicode', column: 'txt', value: '☕🫖', what: 'Two emoji: ☕ inside the Basic Multilingual Plane (one UTF-16 unit, three UTF-8 bytes), 🫖 outside it (a surrogate pair, four bytes).', expect: 'TEXT of 2 code points, 7 UTF-8 bytes; length 3 in JavaScript.' },
  { kind: 'unicode', column: 'txt', value: '👩\u200D🍳', what: 'A ZWJ sequence: one grapheme, three code points.', expect: 'TEXT that draws as one character.' },
  { kind: 'unicode', column: 'txt', value: 'cafe\u0301', what: 'é as e and a combining acute (NFD).', expect: 'TEXT that looks like café; equal to the next case only after normalising (NFC).' },
  { kind: 'unicode', column: 'txt', value: 'caf\u00E9', what: 'é as one code point (NFC).', expect: 'TEXT café; byte for byte unlike the case above.' },
  { kind: 'unicode', column: 'txt', value: 'مقهى', what: 'Arabic, right to left.', expect: 'TEXT drawn right to left.' },
  { kind: 'unicode', column: 'txt', value: 'קפה and coffee', what: 'Hebrew and English in one value (bidirectional).', expect: 'TEXT mixing directions.' },
  { kind: 'unicode', column: 'txt', value: '珈琲', what: 'CJK (Japanese for coffee).', expect: 'TEXT of 2 code points, 6 UTF-8 bytes.' },
  { kind: 'unicode', column: 'txt', value: 'Ｆｕｌｌｗｉｄｔｈ', what: 'Fullwidth Latin letters.', expect: 'TEXT; unlike Fullwidth in ASCII.' },
  { kind: 'unicode', column: 'txt', value: 'İstanbul', what: 'A Turkish dotted capital I.', expect: 'TEXT; JavaScript’s toLowerCase() gives i̇stanbul (an i and a combining dot); SQLite’s ASCII-only lower() leaves the İ as it is.' },
  { kind: 'unicode', column: 'txt', value: 'Straße', what: 'A German sharp s.', expect: 'TEXT; upper() gives STRASSE (one letter becomes two) in full Unicode case mapping, STRAßE in SQLite’s ASCII-only upper().' },
  { kind: 'unicode', column: 'txt', value: 'zero\u200Bwidth', what: 'A zero-width space inside a word.', expect: 'TEXT of 10 code points that looks like 9 letters.' },
  { kind: 'unicode', column: 'txt', value: '\u0007bell', what: 'A control character (BEL, not NUL).', expect: 'TEXT starting with U+0007.' },
  // Dates.
  { kind: 'date', column: 'day', value: '2024-02-29', what: 'A leap day.', expect: 'DATE 2024-02-29.' },
  { kind: 'date', column: 'day', value: '2000-02-29', what: 'A leap day in a year divisible by 400.', expect: 'DATE 2000-02-29.' },
  { kind: 'date', column: 'day', value: '2100-02-28', what: 'The end of February in 2100, which is no leap year.', expect: 'DATE 2100-02-28; the next day is 2100-03-01.' },
  { kind: 'date', column: 'day', value: '1970-01-01', what: 'The Unix epoch.', expect: 'DATE 1970-01-01 (day 0: falsy if read as a number).' },
  { kind: 'date', column: 'day', value: '1969-12-31', what: 'The day before the epoch.', expect: 'DATE 1969-12-31 (negative epoch seconds).' },
  { kind: 'date', column: 'day', value: '1900-01-01', what: 'A spreadsheet’s day 1.', expect: 'DATE 1900-01-01 (spreadsheets also count 1900-02-29, a day that never was).' },
  { kind: 'date', column: 'day', value: '0001-01-01', what: 'The first day of year 1.', expect: 'DATE 0001-01-01.' },
  { kind: 'date', column: 'day', value: '9999-12-31', what: 'The last four-digit day (a common “no end” stand-in).', expect: 'DATE 9999-12-31; this dataset writes an open end as NULL instead.' },
  { kind: 'date', column: 'day', value: '2038-01-19', what: 'The day 32-bit Unix seconds run out (at 03:14:08 UTC).', expect: 'DATE 2038-01-19.' },
  { kind: 'date', column: 'day', value: '2024-12-30', what: 'A Monday in ISO week 1 of 2025.', expect: 'DATE 2024-12-30; strftime(\'%G-W%V\') gives 2025-W01.' },
  { kind: 'date', column: 'day', value: '2021-01-03', what: 'A Sunday in ISO week 53 of 2020.', expect: 'DATE 2021-01-03; strftime(\'%G-W%V\') gives 2020-W53.' },
  // Instants, UTC.
  { kind: 'timestamp', column: 'at', value: '1970-01-01T00:00:00Z', what: 'Epoch zero.', expect: 'TIMESTAMP 0 seconds since the epoch.' },
  { kind: 'timestamp', column: 'at', value: '2024-03-10T07:00:00Z', what: 'The moment New York’s clocks went forward (02:00 became 03:00).', expect: 'TIMESTAMP; 03:00 EDT in New York.' },
  { kind: 'timestamp', column: 'at', value: '2024-11-03T06:00:00Z', what: 'The moment New York’s clocks went back (02:00 became 01:00).', expect: 'TIMESTAMP; 01:00 EST in New York, the second 01:00 that night.' },
  { kind: 'timestamp', column: 'at', value: '2038-01-19T03:14:08Z', what: 'One second past 32-bit Unix seconds.', expect: 'TIMESTAMP 2147483648 seconds since the epoch.' },
  // Local wall clocks where clocks change: what each reads as by the generator's rule.
  { kind: 'local', column: 'local', value: '2024-03-10 02:30:00', zone: 'America/New_York', what: 'A time that didn’t happen in New York (clocks jumped from 02:00 to 03:00).', expect: 'Skipped: read an hour later, as 03:30 EDT.' },
  { kind: 'local', column: 'local', value: '2024-11-03 01:30:00', zone: 'America/New_York', what: 'A time that happened twice in New York.', expect: 'Repeated: read as the first, 01:30 EDT.' },
  { kind: 'local', column: 'local', value: '2024-03-31 01:30:00', zone: 'Europe/London', what: 'A time that didn’t happen in London.', expect: 'Skipped: read as 02:30 BST.' },
  { kind: 'local', column: 'local', value: '2024-10-27 01:30:00', zone: 'Europe/London', what: 'A time that happened twice in London.', expect: 'Repeated: read as the first, 01:30 BST.' },
  { kind: 'local', column: 'local', value: '2024-10-06 02:30:00', zone: 'Australia/Sydney', what: 'A time that didn’t happen in Sydney (its spring is in October).', expect: 'Skipped: read as 03:30 AEDT.' },
  { kind: 'local', column: 'local', value: '2024-04-07 02:30:00', zone: 'Australia/Sydney', what: 'A time that happened twice in Sydney (clocks went back at 03:00).', expect: 'Repeated: read as the first, 02:30 AEDT.' },
  { kind: 'local', column: 'local', value: '2022-10-30 01:30:00', zone: 'America/Mexico_City', what: 'A time that happened twice in Mexico City, on the last night it changed its clocks.', expect: 'Repeated: read as the first, 01:30 CDT. Mexico City keeps standard time all year from then.' },
  { kind: 'local', column: 'local', value: '2024-06-01 12:00:00', zone: 'Asia/Tokyo', what: 'Noon in a zone with no daylight saving.', expect: 'Read as 03:00 UTC, whatever the season.' },
  // Decimals with six places, as fixed-point text.
  { kind: 'decimal', column: 'dec', value: '0.100000', what: 'One tenth: no binary float holds it exactly.', expect: 'DECIMAL 0.1; as a REAL, 0.1000000000000000055511151231257827.' },
  { kind: 'decimal', column: 'dec', value: '0.200000', what: 'Two tenths: added to the case above as REALs they give 0.30000000000000004.', expect: 'DECIMAL 0.2; as REAL, 0.1 + 0.2 = 0.30000000000000004, not 0.3.' },
  { kind: 'decimal', column: 'dec', value: '-0.000001', what: 'The smallest step, below zero.', expect: 'DECIMAL -0.000001.' },
  { kind: 'decimal', column: 'dec', value: '0.000000', what: 'Zero with its places.', expect: 'DECIMAL 0.' },
  { kind: 'decimal', column: 'dec', value: '999999999.999999', what: 'Fifteen significant digits: a float still holds them.', expect: 'DECIMAL 999999999.999999; as REAL it reads back the same.' },
  { kind: 'decimal', column: 'dec', value: '1234567890.123456', what: 'Sixteen significant digits: more than a float holds.', expect: 'DECIMAL 1234567890.123456; as REAL it prints back as 1234567890.1234560013 at 20 digits.' },
  // Numbers as text: what a type-guessing reader might do.
  { kind: 'number text', column: 'num_text', value: '0.30000000000000004', what: 'The sum of 0.1 and 0.2 as floats, written out.', expect: 'TEXT; as a number, the REAL 0.30000000000000004.' },
  { kind: 'number text', column: 'num_text', value: '3.14159265358979323846', what: 'More digits than a float holds.', expect: 'TEXT; as a number, 3.141592653589793.' },
  { kind: 'number text', column: 'num_text', value: '1e-7', what: 'Scientific notation.', expect: 'TEXT; as a number, 1e-7 (JavaScript prints it 1e-7).' },
  { kind: 'number text', column: 'num_text', value: '6.02E23', what: 'Scientific notation, capital E.', expect: 'TEXT; as a number, 6.02 × 10²³ (JavaScript prints 6.02e+23).' },
  { kind: 'number text', column: 'num_text', value: 'NaN', what: 'Not a number, as text.', expect: 'TEXT NaN: SQL has no NaN value (SQLite stores NULL for a NaN REAL).' },
  { kind: 'number text', column: 'num_text', value: 'Infinity', what: 'Infinity, as text.', expect: 'TEXT; as a number, Infinity (SQLite’s REAL can hold it; JSON can’t).' },
  { kind: 'number text', column: 'num_text', value: '-Infinity', what: 'Minus infinity, as text.', expect: 'TEXT; as a number, -Infinity.' },
  { kind: 'number text', column: 'num_text', value: ' 42', what: 'A number with a leading space.', expect: 'TEXT; JavaScript’s Number() gives 42, a strict reader refuses it.' },
  { kind: 'number text', column: 'num_text', value: '42abc', what: 'A number followed by letters.', expect: 'TEXT; parseInt gives 42, Number() gives NaN, SQLite’s CAST gives 42.' },
  { kind: 'number text', column: 'num_text', value: '.5', what: 'A decimal with no leading zero.', expect: 'TEXT; as a number, 0.5.' },
  { kind: 'number text', column: 'num_text', value: '5.', what: 'A decimal with nothing after the point.', expect: 'TEXT; as a number, 5.' },
  { kind: 'number text', column: 'num_text', value: '1_000', what: 'An underscore separator (JavaScript source allows it; Number() doesn’t).', expect: 'TEXT; Number() gives NaN.' },
  { kind: 'number text', column: 'num_text', value: '٣', what: 'Arabic-Indic digit three.', expect: 'TEXT; most number readers refuse it.' },
  // Booleans.
  { kind: 'boolean', column: 'flag', value: true, what: 'True.', expect: 'BOOLEAN true (CSV: true; SQLite stores 1).' },
  { kind: 'boolean', column: 'flag', value: false, what: 'False.', expect: 'BOOLEAN false (CSV: false; SQLite stores 0; falsy, but not missing).' },
  { kind: 'boolean', column: 'flag', value: null, what: 'Unknown.', expect: 'NULL: neither true nor false (WHERE flag and WHERE NOT flag both leave it out).' },
  // JSON, as text.
  { kind: 'json', column: 'doc', value: '{}', what: 'An empty object.', expect: 'JSON {}.' },
  { kind: 'json', column: 'doc', value: '[]', what: 'An empty array.', expect: 'JSON [].' },
  { kind: 'json', column: 'doc', value: '{"a":1,"b":[1,2,{"c":null}],"d":"text"}', what: 'Nested objects and arrays, and a JSON null.', expect: 'JSON; json_extract(doc, \'$.b[2].c\') is NULL.' },
  { kind: 'json', column: 'doc', value: '{"big":9007199254740993}', what: 'A JSON number beyond the safe range.', expect: 'JSON; JSON.parse reads big as 9007199254740992.' },
  { kind: 'json', column: 'doc', value: '{"price":0.1}', what: 'A decimal in JSON.', expect: 'JSON; price is the REAL 0.1.' },
  { kind: 'json', column: 'doc', value: '"just a string"', what: 'A JSON string on its own.', expect: 'JSON text holding a string, not an object.' },
  { kind: 'json', column: 'doc', value: 'null', what: 'JSON null.', expect: 'JSON null, unlike SQL NULL: the value is there and says null.' },
  { kind: 'json', column: 'doc', value: nest(32), what: 'Arrays nested 32 deep.', expect: 'JSON; a reader with a depth limit below 32 refuses it.' },
  { kind: 'json', column: 'doc', value: '{"é":"accented key","☕":true}', what: 'Keys outside ASCII.', expect: 'JSON with two keys.' },
  { kind: 'json', column: 'doc', value: '{"a":1,"a":2}', what: 'A key given twice.', expect: 'JSON that readers disagree on: JSON.parse keeps the last (a = 2); some keep the first.' },
  { kind: 'json', column: 'doc', value: '{"face":"\\ud83d\\ude00"}', what: 'An emoji written as JSON escapes of a surrogate pair.', expect: 'JSON; face is 😀.' },
];

const COLUMNS: ZooColumn[] = ['i', 'big', 'code', 'txt', 'day', 'at', 'local', 'dec', 'num_text', 'flag', 'doc'];

const ZOO = viewTable('zoo', 'Values at the edges, one case a row, each in the column of its type with the others empty; what each tests is in what, and how to read it in zoo_values.', 'a case', ['case_id'], [
  col('case_id', 'int', 'Case.'),
  col('kind', 'text', 'Which family of edge.'),
  col('what', 'text', 'What the value is.'),
  col('i', 'int', 'Integers a 64-bit float holds exactly.', { nullable: true }),
  col('big', 'text', 'Integers beyond ±(2⁵³ − 1), as text.', { nullable: true }),
  col('code', 'text', 'Codes that look like numbers.', { nullable: true }),
  col('txt', 'text', 'Text: CSV traps, empty against NULL, Unicode.', { nullable: true }),
  col('day', 'date', 'Dates at the edges.', { nullable: true }),
  col('at', 'timestamp', 'Instants, UTC.', { nullable: true }),
  col('local', 'local', 'Local wall clocks where clocks change.', { nullable: true }),
  col('zone', 'text', 'The local time’s zone.', { nullable: true }),
  col('reads_as', 'timestamp', 'The instant the local time reads as by the generator’s rule (skipped: an hour later; repeated: the first).', { nullable: true }),
  col('dec', 'decimal(6)', 'Decimals with six places.', { nullable: true }),
  col('num_text', 'text', 'Numbers written as text.', { nullable: true }),
  col('flag', 'bool', 'Booleans and NULL.', { nullable: true }),
  col('doc', 'json', 'JSON text.', { nullable: true }),
]);

const ZOO_VALUES = viewTable('zoo_values', 'Every value of the zoo, long: the exact text in the CSV file, the column’s type and what a reader should make of it.', 'a case', ['case_id'], [
  col('case_id', 'int', 'Case.', { ref: 'zoo.case_id' }),
  col('column', 'text', 'The zoo column the value is in.'),
  col('type', 'text', 'The column’s declared type.'),
  col('raw', 'text', 'The cell as written in zoo.csv (quoted where CSV needs it; empty for NULL and for the empty string).'),
  col('expect', 'text', 'What a reader should make of it.'),
]);

export const ZOO_TABLES = [ZOO, ZOO_VALUES];

/** The instant a local wall clock reads as in its zone, by the generator's rule. */
function readsAs(local: string, zone: string): string {
  const z = ZONES[zone];
  if (!z) throw new Error(`no zone ${zone}`);
  const [hh, mm, ss] = local.slice(11).split(':').map(Number) as [number, number, number];
  return isoUtc(localToInstant(z, parseDay(local.slice(0, 10)) * 86400 + hh * 3600 + mm * 60 + ss));
}

export function zooView({ out }: ViewContext): void {
  const rows: Cell[][] = [];
  const long: Cell[][] = [];
  ZOO_CASES.forEach((c, k) => {
    const id = k + 1;
    const row: Cell[] = [id, c.kind, c.what];
    for (const name of COLUMNS) {
      row.push(name === c.column ? c.value : null);
      if (name === 'local') {
        row.push(c.zone ?? null);
        row.push(c.zone ? readsAs(c.value as string, c.zone) : null);
      }
    }
    rows.push(row);
    long.push([id, c.column, TYPES[c.column], csvCell(c.value), c.expect]);
  });
  out.table('zoo', ZOO, rows);
  out.table('zoo', ZOO_VALUES, long);
  const doc = {
    about: 'Values at the edges: in JSON an empty string and a NULL stay apart. Sample data only.',
    cases: ZOO_CASES.map((c, k) => ({ case_id: k + 1, kind: c.kind, what: c.what, column: c.column, type: TYPES[c.column], value: c.value ?? null, ...(c.zone ? { zone: c.zone, reads_as: readsAs(c.value as string, c.zone) } : {}), expect: c.expect })),
  };
  out.file('zoo/zoo.json', `${jsonValue(doc)}\n`);
}
