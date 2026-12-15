// 资讯雷达 · 数据抓取脚本
// 抓取公开 RSS/Atom 源，计算推荐分，输出 data.json。
// 由 GitHub Actions 每 2 小时运行一次；也可本地执行：node scripts/fetch.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', 'data.json');
const MAX_AGE_MS = 7 * 24 * 3600 * 1000; // 只保留 7 天内资讯
const MAX_ITEMS = 150;
const PER_SOURCE = 25;

// 来源配置：name 显示名 / category 分类 / weight 推荐权重 / url 订阅地址
const SOURCES = [
  { name: 'IT之家',        category: '科技数码', weight: 1.00, url: 'https://www.ithome.com/rss/' },
  { name: 'Solidot',       category: '科技数码', weight: 0.90, url: 'https://www.solidot.org/index.rss' },
  { name: '少数派',         category: '科技数码', weight: 0.95, url: 'https://sspai.com/feed' },
  { name: 'The Verge',     category: '科技数码', weight: 0.90, url: 'https://www.theverge.com/rss/index.xml' },
  { name: '36氪',          category: '商业创投', weight: 1.00, url: 'https://36kr.com/feed' },
  { name: '虎嗅',          category: '商业创投', weight: 0.95, url: 'https://www.huxiu.com/rss/0.xml' },
  { name: 'TechCrunch',    category: '商业创投', weight: 0.90, url: 'https://techcrunch.com/feed/' },
  { name: 'BBC 中文',      category: '国际资讯', weight: 1.00, url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml' },
  { name: 'Hacker News',   category: '开发者',   weight: 1.00, url: 'https://hnrss.org/frontpage' },
  { name: '阮一峰的网络日志', category: '开发者', weight: 0.85, url: 'https://www.ruanyifeng.com/blog/atom.xml' },
  { name: 'Ars Technica',  category: '开发者',   weight: 0.88, url: 'https://feeds.arstechnica.com/arstechnica/index' },
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '\u201c', rdquo: '\u201d', hellip: '…', mdash: '—', lsquo: '\u2018', rsquo: '\u2019' };

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

function cleanText(raw) {
  if (!raw) return '';
  return decodeEntities(
    raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

function extractLink(block) {
  // Atom: <link href="..."/>，优先 rel=alternate 或无 rel
  const links = [...block.matchAll(/<link\b[^>]*>/gi)].map(m => m[0]);
  let fallback = '';
  for (const l of links) {
    const href = l.match(/href=["']([^"']+)["']/i);
    if (!href) continue;
    const rel = l.match(/rel=["']([^"']+)["']/i);
    if (!rel || rel[1] === 'alternate') return decodeEntities(href[1]);
    if (!fallback) fallback = decodeEntities(href[1]);
  }
  if (fallback) return fallback;
  // RSS: <link>url</link>
  const inner = cleanText(tag(block, 'link'));
  if (/^https?:\/\//i.test(inner)) return inner;
  const guid = cleanText(tag(block, 'guid'));
  if (/^https?:\/\//i.test(guid)) return guid;
  return '';
}

function parseFeed(xml, src, now) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const items = [];
  for (const b of blocks.slice(0, PER_SOURCE)) {
    const title = cleanText(tag(b, 'title'));
    const link = extractLink(b);
    if (!title || !link) continue;
    const dateRaw = cleanText(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    let ts = Date.parse(dateRaw);
    if (isNaN(ts)) ts = now - 48 * 3600 * 1000; // 无有效时间按 2 天前处理
    const summary = cleanText(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content')).slice(0, 180);
    const ageH = Math.max(0, (now - ts) / 3600000);
    const score = Math.max(1, Math.min(100, Math.round(100 * src.weight * Math.exp(-ageH / 30))));
    items.push({
      title: title.slice(0, 120),
      link,
      source: src.name,
      category: src.category,
      summary,
      publishedAt: new Date(ts).toISOString(),
      score,
    });
  }
  return items;
}

async function fetchSource(src, now) {
  try {
    const res = await fetch(src.url, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewsRadar/1.0; +https://github.com)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const xml = await res.text();
    const items = parseFeed(xml, src, now);
    if (!items.length) throw new Error('no items parsed');
    return { status: { name: src.name, category: src.category, ok: true, count: items.length }, items };
  } catch (e) {
    return { status: { name: src.name, category: src.category, ok: false, count: 0, error: String(e.message || e).slice(0, 120) }, items: [] };
  }
}

const now = Date.now();
const results = await Promise.all(SOURCES.map(s => fetchSource(s, now)));

// 抓取失败的来源：沿用上一轮 data.json 中该来源 7 天内的旧数据，避免页面空缺
let old = { items: [] };
try { old = JSON.parse(readFileSync(OUT, 'utf8')); } catch {}
const failed = new Set(results.filter(r => !r.status.ok).map(r => r.status.name));
const kept = (old.items || []).filter(it => failed.has(it.source) && now - Date.parse(it.publishedAt) < MAX_AGE_MS);

const byLink = new Map();
for (const it of [...results.flatMap(r => r.items), ...kept]) {
  if (now - Date.parse(it.publishedAt) >= MAX_AGE_MS) continue;
  if (!byLink.has(it.link)) byLink.set(it.link, it);
}
const items = [...byLink.values()].sort((a, b) => b.score - a.score).slice(0, MAX_ITEMS);

const data = {
  generatedAt: new Date(now).toISOString(),
  sources: results.map(r => r.status),
  items,
};
writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n', 'utf8');

for (const r of results) {
  console.log(`${r.status.ok ? 'OK  ' : 'FAIL'} ${r.status.name} (${r.status.category}): ${r.status.ok ? r.status.count + ' items' : r.status.error}`);
}
console.log(`\nTotal: ${items.length} items -> data.json (kept ${kept.length} old items from failed sources)`);
