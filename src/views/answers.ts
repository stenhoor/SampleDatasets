/**
 * The answers view (smaltdb, smaltql, smaltbi, smaltnb, smaltai): questions over the core tables, each with SQL in the
 * dialect smaltdb runs (SQLite's, through smaltql) and its result computed here in JavaScript from the same rows, so a
 * query engine, a report or a model answering in words can be checked against a known answer.
 *
 * Between them the questions use joins (inner, left, self, anti), GROUP BY and HAVING-like filters, window functions
 * (rank, a running total), recursive CTEs (a bill of materials exploded as of a day, a reporting tree on two days, a
 * category's path through a tree that changed), date bucketing (year, month, weekday and hour), a semi-additive measure
 * (stock at each quarter's last snapshot), valid-time joins (a café's region on the day of each sale, the price in
 * force on a day) and SQL's three-valued logic (NOT IN over a column that holds NULLs).
 *
 * Results are exact where they can be: counts, and sums of money in whole minor units of one currency. A REAL result
 * (a product of the bill of materials' quantities) is given as text with the places its `real` entry names: compare
 * round(value, places) written with that many places.
 */
import { iso, parseDay, weekday } from '../calendar.ts';
import { fixed, jsonValue, type Cell } from '../format.ts';
import { col, read, viewTable, type ViewContext } from './common.ts';

export interface Answer {
  id: string;
  question: string;
  sql: string;
  columns: string[];
  rows: Cell[][];
  /** Columns that are REAL: compare round(value, places), written with that many places. */
  real?: Record<string, number>;
  notes: string;
  /** The core tables it reads. */
  tables: string[];
}

const QUESTIONS = viewTable('questions', 'Questions over the core tables, each with SQL and its expected result (computed in JavaScript from the same rows).', 'a question', ['id'], [
  col('id', 'text', 'Question id.'),
  col('question', 'text', 'The question in words.'),
  col('sql', 'text', 'SQL in the dialect smaltdb runs (SQLite’s, through smaltql).'),
  col('columns', 'json', 'The result’s columns, a list.'),
  col('rows', 'json', 'The expected rows in order, a list of lists.'),
  col('real', 'json', 'REAL columns and the places to compare them at, an object.', { nullable: true }),
  col('notes', 'text', 'What the question tests, and how to compare.'),
  col('tables', 'json', 'Core tables it reads, a list.'),
]);
export const ANSWERS_TABLES = [QUESTIONS];

/** Strings in code-unit order (SQLite's BINARY collation, for the ASCII these keys hold). */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const by = <T>(...keys: ((x: T) => string | number)[]) => (x: T, y: T): number => {
  for (const k of keys) {
    const a = k(x);
    const b = k(y);
    const c = typeof a === 'number' && typeof b === 'number' ? a - b : cmp(String(a), String(b));
    if (c !== 0) return c;
  }
  return 0;
};
const inForce = (from: Cell, to: Cell, day: string) => (from as string) <= day && (to === null || (to as string) >= day);

/** Every question's answer for a world's core. */
export function answersOf({ world, core }: Pick<ViewContext, 'world' | 'core'>): Answer[] {
  const T = (name: string) => read(core, name);
  const orders = T('orders');
  const lines = T('order_lines');
  const skus = T('skus');
  const products = T('products');
  const o = (name: string) => orders.at[name]!;
  const lastDay = iso(world.to);
  const out: Answer[] = [];

  // q01: date bucketing, one currency per sum.
  {
    const agg = new Map<string, { cur: string; year: string; n: number; total: number }>();
    for (const r of orders.rows) {
      const cur = r[o('currency_code')] as string;
      const year = (r[o('ordered_local')] as string).slice(0, 4);
      const k = `${cur}|${year}`;
      const e = agg.get(k) ?? { cur, year, n: 0, total: 0 };
      e.n++;
      e.total += r[o('total')] as number;
      agg.set(k, e);
    }
    out.push({
      id: 'q01-sales-by-currency-year',
      question: 'How many orders were there, and what did they total, in each currency and each year (by the local date of the sale)?',
      sql: `SELECT currency_code, substr(ordered_local, 1, 4) AS year, count(*) AS orders, sum(total) AS total_minor
FROM orders
GROUP BY currency_code, substr(ordered_local, 1, 4)
ORDER BY currency_code, year`,
      columns: ['currency_code', 'year', 'orders', 'total_minor'],
      rows: [...agg.values()].sort(by((e) => e.cur, (e) => e.year)).map((e) => [e.cur, e.year, e.n, e.total]),
      notes: 'Money is summed in whole minor units of one currency at a time (yen have no minor unit): never across currencies. The year is the local one (ordered_local), as the shop’s books keep it.',
      tables: ['orders'],
    });
  }

  // q02: joins, a window function (rank, ties shared).
  const skuProduct = new Map<number, number>();
  for (const r of skus.rows) skuProduct.set(r[skus.at.sku_id!] as number, r[skus.at.product_id!] as number);
  const productInfo = new Map<number, { name: string; category: string }>();
  for (const r of products.rows) productInfo.set(r[products.at.product_id!] as number, { name: r[products.at.name!] as string, category: r[products.at.category_id!] as string });
  {
    const units = new Map<number, number>();
    for (const r of lines.rows) {
      const p = skuProduct.get(r[lines.at.sku_id!] as number)!;
      units.set(p, (units.get(p) ?? 0) + (r[lines.at.qty!] as number));
    }
    const byDept = new Map<string, { id: number; name: string; units: number }[]>();
    for (const [id, u] of units) {
      const info = productInfo.get(id)!;
      const d = info.category.slice(0, 2);
      let list = byDept.get(d);
      if (!list) byDept.set(d, (list = []));
      list.push({ id, name: info.name, units: u });
    }
    const rows: Cell[][] = [];
    for (const d of [...byDept.keys()].sort(cmp)) {
      const list = byDept.get(d)!;
      const ranked = list.map((x) => ({ ...x, rank: 1 + list.filter((y) => y.units > x.units).length })).filter((x) => x.rank <= 3);
      ranked.sort(by((x) => x.rank, (x) => x.id));
      for (const x of ranked) rows.push([d, x.rank, x.id, x.name, x.units]);
    }
    out.push({
      id: 'q02-top-products-by-department',
      question: 'Which three products sold the most units in each department over the window (products that tie share a rank)?',
      sql: `WITH units AS (
  SELECT substr(p.category_id, 1, 2) AS department, p.product_id, p.name, sum(l.qty) AS units
  FROM order_lines l
  JOIN skus s ON s.sku_id = l.sku_id
  JOIN products p ON p.product_id = s.product_id
  GROUP BY substr(p.category_id, 1, 2), p.product_id, p.name
), ranked AS (
  SELECT department, product_id, name, units, rank() OVER (PARTITION BY department ORDER BY units DESC) AS rnk
  FROM units
)
SELECT department, rnk, product_id, name, units
FROM ranked
WHERE rnk <= 3
ORDER BY department, rnk, product_id`,
      columns: ['department', 'rnk', 'product_id', 'name', 'units'],
      rows,
      notes: 'A category id begins with its department’s (CF-WB-SO is under CF), so the first two letters name the department. rank() leaves gaps after a tie, so a department can show more than three rows, or a rank of 3 can be missing.',
      tables: ['order_lines', 'skus', 'products'],
    });
  }

  // q03: a recursive CTE, the bill of materials as of a day.
  {
    const day = lastDay;
    const items = T('items');
    const bom = T('bom');
    const kindOf = new Map<string, string>();
    const nameOf = new Map<string, string>();
    const itemOfSku = new Map<number, string>();
    for (const r of items.rows) {
      kindOf.set(r[items.at.item_id!] as string, r[items.at.kind!] as string);
      nameOf.set(r[items.at.item_id!] as string, r[items.at.name!] as string);
      if (r[items.at.sku_id!] !== null) itemOfSku.set(r[items.at.sku_id!] as number, r[items.at.item_id!] as string);
    }
    const children = new Map<string, { child: string; qty: number }[]>();
    for (const r of bom.rows) {
      if (!inForce(r[bom.at.valid_from!], r[bom.at.valid_to!], day)) continue;
      const p = r[bom.at.parent_item_id!] as string;
      let list = children.get(p);
      if (!list) children.set(p, (list = []));
      list.push({ child: r[bom.at.child_item_id!] as string, qty: Number(r[bom.at.qty_per!]) });
    }
    const explode = (root: string): Map<string, number> => {
      const sums = new Map<string, number>();
      const walk = (item: string, qty: number, depth: number) => {
        if (depth > 0) sums.set(item, (sums.get(item) ?? 0) + qty);
        if (depth > 20) throw new Error(`the bill of materials of ${root} is deeper than 20 levels`);
        for (const c of children.get(item) ?? []) walk(c.child, qty * c.qty, depth + 1);
      };
      walk(root, 1, 0);
      return sums;
    };
    // The best-selling SKU (by units) whose bill holds green coffee on the day.
    const units = new Map<number, number>();
    for (const r of lines.rows) units.set(r[lines.at.sku_id!] as number, (units.get(r[lines.at.sku_id!] as number) ?? 0) + (r[lines.at.qty!] as number));
    const candidates = [...units.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    let chosen: { sku: number; green: [string, number][] } | null = null;
    for (const [sku] of candidates) {
      const item = itemOfSku.get(sku);
      if (!item) continue;
      const green = [...explode(item).entries()].filter(([i]) => kindOf.get(i) === 'green').sort((a, b) => cmp(a[0], b[0]));
      // Skip a SKU whose answer sits within a hair of a rounding boundary (engines may sum in another order).
      const safe = green.every(([, q]) => {
        const f = q * 10000 - Math.floor(q * 10000);
        return Math.abs(f - 0.5) > 1e-6;
      });
      if (green.length && safe) {
        chosen = { sku, green };
        break;
      }
    }
    if (chosen) {
      const code = skus.rows.find((r) => r[skus.at.sku_id!] === chosen.sku)![skus.at.sku_code!] as string;
      out.push({
        id: 'q03-bom-green-coffee',
        question: `How many kilograms of each green coffee go into one unit of SKU ${chosen.sku} (${code}, the best-selling SKU with coffee in it), by the bill of materials in force on ${day}?`,
        sql: `WITH RECURSIVE parts(item_id, qty, depth) AS (
  SELECT i.item_id, 1.0, 0 FROM items i WHERE i.sku_id = ${chosen.sku}
  UNION ALL
  SELECT b.child_item_id, parts.qty * b.qty_per, parts.depth + 1
  FROM parts JOIN bom b ON b.parent_item_id = parts.item_id
  WHERE b.valid_from <= '${day}' AND (b.valid_to IS NULL OR b.valid_to >= '${day}')
)
SELECT p.item_id, i.name, round(sum(p.qty), 4) AS kg
FROM parts p JOIN items i ON i.item_id = p.item_id
WHERE i.kind = 'green'
GROUP BY p.item_id, i.name
ORDER BY p.item_id`,
        columns: ['item_id', 'name', 'kg'],
        rows: chosen.green.map(([i, q]) => [i, nameOf.get(i)!, fixed(q, 4)]),
        real: { kg: 4 },
        notes: 'Each path multiplies the quantities down from the SKU (a bag, its blend, the roasts, a roast’s green coffee at its roasting loss) and a green coffee reached by several paths is summed. Only rows in force on the day count. kg is REAL: compare round(kg, 4) written with four places.',
        tables: ['items', 'bom'],
      });
    }
  }

  // q04: a recursive CTE over valid time, on two days.
  {
    const roles = T('employee_roles');
    const emps = T('employees');
    const nameOf = new Map<number, string>();
    for (const r of emps.rows) nameOf.set(r[emps.at.employee_id!] as number, r[emps.at.name!] as string);
    const days = ['2023-06-30', '2024-06-30'];
    const rows: Cell[][] = [];
    for (const day of days) {
      const on = roles.rows.filter((r) => inForce(r[roles.at.valid_from!], r[roles.at.valid_to!], day));
      const reportsTo = new Map<number, Set<number>>();
      for (const r of on) {
        const m = r[roles.at.manager_id!] as number | null;
        if (m === null) continue;
        let s = reportsTo.get(m);
        if (!s) reportsTo.set(m, (s = new Set()));
        s.add(r[roles.at.employee_id!] as number);
      }
      const directors = [...new Set(on.filter((r) => r[roles.at.title!] === 'Regional Director').map((r) => r[roles.at.employee_id!] as number))].sort((a, b) => a - b);
      for (const d of directors) {
        const seen = new Set<number>([d]);
        const queue = [d];
        while (queue.length) {
          const e = queue.shift()!;
          for (const x of reportsTo.get(e) ?? []) if (!seen.has(x)) (seen.add(x), queue.push(x));
        }
        rows.push([day, d, nameOf.get(d)!, seen.size - 1]);
      }
    }
    out.push({
      id: 'q04-reports-under-directors',
      question: 'How many people reported to each Regional Director, directly or through others, on 2023-06-30 and on 2024-06-30 (Canada has a director of its own from 2024-01-01)?',
      sql: `WITH RECURSIVE days(day) AS (VALUES ('2023-06-30'), ('2024-06-30')),
on_day AS (
  SELECT d.day, r.employee_id, r.manager_id, r.title
  FROM days d
  JOIN employee_roles r ON r.valid_from <= d.day AND (r.valid_to IS NULL OR r.valid_to >= d.day)
),
tree(day, director_id, employee_id) AS (
  SELECT day, employee_id, employee_id FROM on_day WHERE title = 'Regional Director'
  UNION
  SELECT o.day, t.director_id, o.employee_id
  FROM tree t JOIN on_day o ON o.day = t.day AND o.manager_id = t.employee_id
)
SELECT t.day, t.director_id, e.name, count(*) - 1 AS reports
FROM tree t JOIN employees e ON e.employee_id = t.director_id
GROUP BY t.day, t.director_id, e.name
ORDER BY t.day, t.director_id`,
      columns: ['day', 'director_id', 'name', 'reports'],
      rows,
      notes: 'Each role holds from valid_from to valid_to (empty: still held); the tree is walked on each day with the roles held that day. UNION (not UNION ALL) keeps each person once under a director.',
      tables: ['employee_roles', 'employees'],
    });
  }

  // q05: a semi-additive measure.
  {
    const inv = T('inventory');
    const quarterOf = (d: string) => `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) + 2) / 3)}`;
    const last = new Map<string, string>();
    for (const r of inv.rows) {
      const d = r[inv.at.snapshot_on!] as string;
      const q = quarterOf(d);
      if (!last.has(q) || d > last.get(q)!) last.set(q, d);
    }
    const lastDays = new Set(last.values());
    const sums = new Map<string, { centres: Set<number>; onHand: number; onOrder: number }>();
    for (const r of inv.rows) {
      const d = r[inv.at.snapshot_on!] as string;
      if (!lastDays.has(d)) continue;
      const e = sums.get(d) ?? { centres: new Set<number>(), onHand: 0, onOrder: 0 };
      e.centres.add(r[inv.at.dc_id!] as number);
      e.onHand += r[inv.at.on_hand!] as number;
      e.onOrder += r[inv.at.on_order!] as number;
      sums.set(d, e);
    }
    out.push({
      id: 'q05-stock-at-quarter-end',
      question: 'How many units were on hand and on order across all centres at the last snapshot of each quarter?',
      sql: `WITH last AS (
  SELECT substr(snapshot_on, 1, 4) || '-Q' || ((CAST(substr(snapshot_on, 6, 2) AS INTEGER) + 2) / 3) AS quarter, max(snapshot_on) AS day
  FROM inventory
  GROUP BY substr(snapshot_on, 1, 4) || '-Q' || ((CAST(substr(snapshot_on, 6, 2) AS INTEGER) + 2) / 3)
)
SELECT l.quarter, l.day, count(DISTINCT i.dc_id) AS centres, sum(i.on_hand) AS on_hand, sum(i.on_order) AS on_order
FROM last l JOIN inventory i ON i.snapshot_on = l.day
GROUP BY l.quarter, l.day
ORDER BY l.quarter`,
      columns: ['quarter', 'day', 'centres', 'on_hand', 'on_order'],
      rows: [...last.entries()].sort((a, b) => cmp(a[0], b[0])).map(([q, d]) => {
        const e = sums.get(d)!;
        return [q, d, e.centres.size, e.onHand, e.onOrder];
      }),
      notes: 'Stock is semi-additive: it adds up across centres and SKUs, never across days. Summing every snapshot of a quarter would count the same units many times.',
      tables: ['inventory'],
    });
  }

  // q06: a valid-time join.
  {
    const cr = T('cafe_regions');
    const spans = new Map<number, { region: string; from: string; to: string | null }[]>();
    for (const r of cr.rows) {
      const c = r[cr.at.cafe_id!] as number;
      let list = spans.get(c);
      if (!list) spans.set(c, (list = []));
      list.push({ region: r[cr.at.region_id!] as string, from: r[cr.at.valid_from!] as string, to: r[cr.at.valid_to!] as string | null });
    }
    const agg = new Map<string, { region: string; cur: string; n: number; total: number }>();
    for (const r of orders.rows) {
      if (r[o('channel')] !== 'cafe') continue;
      const day = (r[o('ordered_local')] as string).slice(0, 10);
      for (const s of spans.get(r[o('cafe_id')] as number) ?? []) {
        if (!inForce(s.from, s.to, day)) continue;
        const cur = r[o('currency_code')] as string;
        const k = `${s.region}|${cur}`;
        const e = agg.get(k) ?? { region: s.region, cur, n: 0, total: 0 };
        e.n++;
        e.total += r[o('total')] as number;
        agg.set(k, e);
      }
    }
    out.push({
      id: 'q06-cafe-sales-by-region-on-the-day',
      question: 'How many café tickets were there, and what did they total, in each sales region as the region stood on the day of each sale, by currency?',
      sql: `SELECT cr.region_id, o.currency_code, count(*) AS tickets, sum(o.total) AS total_minor
FROM orders o
JOIN cafe_regions cr ON cr.cafe_id = o.cafe_id
  AND cr.valid_from <= substr(o.ordered_local, 1, 10)
  AND (cr.valid_to IS NULL OR cr.valid_to >= substr(o.ordered_local, 1, 10))
WHERE o.channel = 'cafe'
GROUP BY cr.region_id, o.currency_code
ORDER BY cr.region_id, o.currency_code`,
      columns: ['region_id', 'currency_code', 'tickets', 'total_minor'],
      rows: [...agg.values()].sort(by((e) => e.region, (e) => e.cur)).map((e) => [e.region, e.cur, e.n, e.total]),
      notes: 'Canada’s cafés move from their North American region to CAN on 2024-01-01: a sale counts where its café was that day, not where it is now. A region can hold several currencies; money is summed one currency at a time.',
      tables: ['orders', 'cafe_regions'],
    });
  }

  // q07: date bucketing, distinct counts, a running total.
  {
    const first = new Map<number, string>();
    for (const r of orders.rows) {
      const c = r[o('customer_id')] as number | null;
      if (c === null) continue;
      const m = (r[o('ordered_local')] as string).slice(0, 7);
      if (!first.has(c) || m < first.get(c)!) first.set(c, m);
    }
    const buyers = new Map<string, Set<number>>();
    for (const r of orders.rows) {
      const c = r[o('customer_id')] as number | null;
      if (c === null) continue;
      const m = (r[o('ordered_local')] as string).slice(0, 7);
      let s = buyers.get(m);
      if (!s) buyers.set(m, (s = new Set()));
      s.add(c);
    }
    let running = 0;
    const rows: Cell[][] = [];
    for (const m of [...buyers.keys()].sort(cmp)) {
      const s = buyers.get(m)!;
      let fresh = 0;
      for (const c of s) if (first.get(c) === m) fresh++;
      running += fresh;
      rows.push([m, s.size, fresh, running]);
    }
    out.push({
      id: 'q07-buyers-by-month',
      question: 'How many identified customers bought in each month, how many of them bought for the first time in the data, and how many had bought by then?',
      sql: `WITH firsts AS (
  SELECT customer_id, min(substr(ordered_local, 1, 7)) AS first_month
  FROM orders WHERE customer_id IS NOT NULL
  GROUP BY customer_id
), months AS (
  SELECT substr(o.ordered_local, 1, 7) AS month,
         count(DISTINCT o.customer_id) AS buyers,
         count(DISTINCT CASE WHEN f.first_month = substr(o.ordered_local, 1, 7) THEN o.customer_id END) AS new_buyers
  FROM orders o JOIN firsts f ON f.customer_id = o.customer_id
  GROUP BY substr(o.ordered_local, 1, 7)
)
SELECT month, buyers, new_buyers, sum(new_buyers) OVER (ORDER BY month ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS buyers_to_date
FROM months
ORDER BY month`,
      columns: ['month', 'buyers', 'new_buyers', 'buyers_to_date'],
      rows,
      notes: 'Anonymous café tickets (no customer_id) are left out. “First time” is the first order in the data, which starts at the window: a customer who joined years before counts as new in their first month here. count(DISTINCT CASE … END) ignores the NULLs the CASE gives.',
      tables: ['orders'],
    });
  }

  // q08: a self-join and a left join.
  {
    const cust = T('customers');
    const nameOf = new Map<number, string>();
    for (const r of cust.rows) nameOf.set(r[cust.at.customer_id!] as number, r[cust.at.name!] as string);
    const bought = new Set<number>();
    for (const r of orders.rows) if (r[o('customer_id')] !== null) bought.add(r[o('customer_id')] as number);
    const agg = new Map<number, { n: number; b: number }>();
    for (const r of cust.rows) {
      const ref = r[cust.at.referred_by!] as number | null;
      if (ref === null || !nameOf.has(ref)) continue;
      const e = agg.get(ref) ?? { n: 0, b: 0 };
      e.n++;
      if (bought.has(r[cust.at.customer_id!] as number)) e.b++;
      agg.set(ref, e);
    }
    out.push({
      id: 'q08-top-referrers',
      question: 'Which ten customers referred the most others (from the referral programme of 2025-03-01), and how many of those they referred bought something?',
      sql: `WITH buyers AS (SELECT DISTINCT customer_id FROM orders WHERE customer_id IS NOT NULL)
SELECT r.customer_id, r.name, count(*) AS referred, count(b.customer_id) AS referred_who_bought
FROM customers c
JOIN customers r ON r.customer_id = c.referred_by
LEFT JOIN buyers b ON b.customer_id = c.customer_id
GROUP BY r.customer_id, r.name
ORDER BY referred DESC, r.customer_id
LIMIT 10`,
      columns: ['customer_id', 'name', 'referred', 'referred_who_bought'],
      rows: [...agg.entries()].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]).slice(0, 10).map(([id, e]) => [id, nameOf.get(id)!, e.n, e.b]),
      notes: 'customers joined to itself on referred_by; count(column) leaves out the NULLs a LEFT JOIN gives where the referred customer never bought.',
      tables: ['customers', 'orders'],
    });
  }

  // q09 and q10: NOT EXISTS, and NOT IN over a column that holds NULLs.
  {
    const cust = T('customers');
    const bought = new Set<number>();
    let nullCustomer = false;
    for (const r of orders.rows) {
      const c = r[o('customer_id')] as number | null;
      if (c === null) nullCustomer = true;
      else bought.add(c);
    }
    const bySeg = new Map<string, number>();
    let never = 0;
    for (const r of cust.rows) {
      if (bought.has(r[cust.at.customer_id!] as number)) continue;
      never++;
      const s = r[cust.at.segment!] as string;
      bySeg.set(s, (bySeg.get(s) ?? 0) + 1);
    }
    out.push({
      id: 'q09-never-ordered',
      question: 'How many customers in each segment have no order in the data?',
      sql: `SELECT c.segment, count(*) AS customers
FROM customers c
WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id)
GROUP BY c.segment
ORDER BY c.segment`,
      columns: ['segment', 'customers'],
      rows: [...bySeg.entries()].sort((a, b) => cmp(a[0], b[0])).map(([s, n]) => [s, n]),
      notes: 'An anti-join. The customers table holds everyone who was ever a customer; the orders only the window, so customers who left before it, or joined and never bought, are here.',
      tables: ['customers', 'orders'],
    });
    out.push({
      id: 'q10-not-in-with-nulls',
      question: 'Asked with NOT IN instead of NOT EXISTS: how many customers have no order?',
      sql: `SELECT count(*) AS customers
FROM customers c
WHERE c.customer_id NOT IN (SELECT o.customer_id FROM orders o)`,
      columns: ['customers'],
      rows: [[nullCustomer ? 0 : never]],
      notes: 'orders.customer_id is NULL on anonymous café tickets, so for a customer who never ordered `customer_id NOT IN (…)` is NULL, not true, and no row passes: the answer is 0, unlike q09. A test of three-valued logic.',
      tables: ['customers', 'orders'],
    });
  }

  // q11: a join and grouping on two keys.
  {
    const ret = T('returns');
    const channelOf = new Map<number, string>();
    for (const r of orders.rows) channelOf.set(r[o('order_id')] as number, r[o('channel')] as string);
    const agg = new Map<string, { ch: string; reason: string; n: number; units: number }>();
    for (const r of ret.rows) {
      const ch = channelOf.get(r[ret.at.order_id!] as number);
      if (ch === undefined) continue;
      const reason = r[ret.at.reason!] as string;
      const k = `${ch}|${reason}`;
      const e = agg.get(k) ?? { ch, reason, n: 0, units: 0 };
      e.n++;
      e.units += r[ret.at.qty!] as number;
      agg.set(k, e);
    }
    out.push({
      id: 'q11-returns-by-reason',
      question: 'How many returns, and how many units, were there for each reason in each channel?',
      sql: `SELECT o.channel, r.reason, count(*) AS returns, sum(r.qty) AS units
FROM returns r JOIN orders o ON o.order_id = r.order_id
GROUP BY o.channel, r.reason
ORDER BY o.channel, r.reason`,
      columns: ['channel', 'reason', 'returns', 'units'],
      rows: [...agg.values()].sort(by((e) => e.ch, (e) => e.reason)).map((e) => [e.ch, e.reason, e.n, e.units]),
      notes: 'The kettle recall of 2024-09-16 shows as returns of the Cobalt kettle where the tier’s window reaches it.',
      tables: ['returns', 'orders'],
    });
  }

  // q12: a recursive CTE through a tree that changed.
  {
    const hist = T('category_history');
    const cats = T('categories');
    const nameOf = new Map<string, string>();
    for (const r of cats.rows) nameOf.set(r[cats.at.category_id!] as string, r[cats.at.name!] as string);
    const rows: Cell[][] = [];
    for (const day of ['2024-02-01', '2024-04-01']) {
      const parentOf = new Map<string, string | null>();
      for (const r of hist.rows) if (inForce(r[hist.at.valid_from!], r[hist.at.valid_to!], day)) parentOf.set(r[hist.at.category_id!] as string, r[hist.at.parent_id!] as string | null);
      const path: string[] = [];
      let at: string | null | undefined = 'TE-CH-LM';
      while (at !== null && at !== undefined && parentOf.has(at) && path.length < 10) {
        path.push(at);
        at = parentOf.get(at);
      }
      path.forEach((c, depth) => rows.push([day, depth, c, nameOf.get(c)!]));
    }
    rows.sort(by((r) => r[0] as string, (r) => -(r[1] as number)));
    out.push({
      id: 'q12-category-path-as-of',
      question: 'What was the path from the department down to the Latte Mixes category (TE-CH-LM) on 2024-02-01, and on 2024-04-01?',
      sql: `WITH RECURSIVE days(day) AS (VALUES ('2024-02-01'), ('2024-04-01')),
up(day, category_id, parent_id, depth) AS (
  SELECT d.day, h.category_id, h.parent_id, 0
  FROM days d
  JOIN category_history h ON h.category_id = 'TE-CH-LM' AND h.valid_from <= d.day AND (h.valid_to IS NULL OR h.valid_to >= d.day)
  UNION ALL
  SELECT u.day, h.category_id, h.parent_id, u.depth + 1
  FROM up u
  JOIN category_history h ON h.category_id = u.parent_id AND h.valid_from <= u.day AND (h.valid_to IS NULL OR h.valid_to >= u.day)
)
SELECT u.day, u.depth, u.category_id, c.name
FROM up u JOIN categories c ON c.category_id = u.category_id
ORDER BY u.day, u.depth DESC`,
      columns: ['day', 'depth', 'category_id', 'name'],
      rows,
      notes: 'Latte Mixes moved from Chai & Latte Mixes to Matcha on 2024-03-01 (the event latte-mix-moves): the categories table shows only where it is now, category_history where it was.',
      tables: ['category_history', 'categories'],
    });
  }

  // q13: the price in force on a day.
  {
    const prices = T('prices');
    const day = lastDay;
    const skuCode = new Map<number, string>();
    for (const r of skus.rows) skuCode.set(r[skus.at.sku_id!] as number, r[skus.at.sku_code!] as string);
    const inForceRows = prices.rows.filter((r) => inForce(r[prices.at.valid_from!], r[prices.at.valid_to!], day));
    const productsPriced = new Set(inForceRows.map((r) => skuProduct.get(r[prices.at.sku_id!] as number)!));
    // The Cobalt kettle (product 9) where it has prices that day, else the first product that has.
    const product = productsPriced.has(9) ? 9 : [...productsPriced].sort((a, b) => a - b)[0];
    if (product !== undefined) {
      const rows = inForceRows
        .filter((r) => skuProduct.get(r[prices.at.sku_id!] as number) === product)
        .map((r): Cell[] => [r[prices.at.sku_id!], skuCode.get(r[prices.at.sku_id!] as number)!, r[prices.at.country_code!], r[prices.at.currency_code!], r[prices.at.list_price!]])
        .sort(by((x) => x[0] as number, (x) => x[2] as string));
      out.push({
        id: 'q13-price-in-force',
        question: `What was the list price of each SKU of product ${product} (${productInfo.get(product)!.name}) in each country on ${day}?`,
        sql: `SELECT p.sku_id, s.sku_code, p.country_code, p.currency_code, p.list_price
FROM prices p JOIN skus s ON s.sku_id = p.sku_id
WHERE s.product_id = ${product}
  AND p.valid_from <= '${day}' AND (p.valid_to IS NULL OR p.valid_to >= '${day}')
ORDER BY p.sku_id, p.country_code`,
        columns: ['sku_id', 'sku_code', 'country_code', 'currency_code', 'list_price'],
        rows,
        notes: 'A price holds from valid_from to valid_to (empty: still in force). list_price is in minor units of its currency (yen have none). A plug sold only where it fits gives each country its own SKUs.',
        tables: ['prices', 'skus'],
      });
    }
  }

  // q14: weekday and hour, for a heatmap.
  {
    const cells = new Map<string, { wd: number; h: number; n: number }>();
    for (const r of orders.rows) {
      if (r[o('channel')] !== 'cafe') continue;
      const local = r[o('ordered_local')] as string;
      const wd = weekday(parseDay(local.slice(0, 10))) % 7;
      const h = Number(local.slice(11, 13));
      const k = `${wd}|${h}`;
      const e = cells.get(k) ?? { wd, h, n: 0 };
      e.n++;
      cells.set(k, e);
    }
    out.push({
      id: 'q14-tickets-by-weekday-hour',
      question: 'How many café tickets were rung up in each hour of each weekday (local time; Sunday is 0)?',
      sql: `SELECT CAST(strftime('%w', ordered_local) AS INTEGER) AS weekday, CAST(substr(ordered_local, 12, 2) AS INTEGER) AS hour, count(*) AS tickets
FROM orders
WHERE channel = 'cafe'
GROUP BY CAST(strftime('%w', ordered_local) AS INTEGER), CAST(substr(ordered_local, 12, 2) AS INTEGER)
ORDER BY weekday, hour`,
      columns: ['weekday', 'hour', 'tickets'],
      rows: [...cells.values()].sort(by((e) => e.wd, (e) => e.h)).map((e) => [e.wd, e.h, e.n]),
      notes: 'The local wall clock (ordered_local), as the till printed it: on the night clocks go back an hour repeats, and on the night they go forward an hour is missing. strftime(\'%w\') counts from Sunday, 0.',
      tables: ['orders'],
    });
  }
  return out;
}

export function answersView({ world, core, out }: ViewContext): void {
  const answers = answersOf({ world, core });
  out.table('answers', QUESTIONS, answers.map((a) => [a.id, a.question, a.sql, jsonValue(a.columns), jsonValue(a.rows), a.real ? jsonValue(a.real) : null, a.notes, jsonValue(a.tables)]));
  const doc = {
    about: 'Questions over the core tables with SQL and the expected result, computed from the same rows. Sample data only.',
    tier: world.tier.name,
    seed: world.seed,
    compare: 'Rows in order; whole numbers and text exactly; a column named in `real` as round(value, places) written with that many places.',
    questions: answers.map((a) => ({ id: a.id, question: a.question, sql: a.sql, expected: { columns: a.columns, rows: a.rows }, ...(a.real ? { real: a.real } : {}), notes: a.notes, tables: a.tables })),
  };
  out.file('answers/questions.json', `${jsonValue(doc)}\n`);
}
