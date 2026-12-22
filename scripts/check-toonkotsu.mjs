/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Popmango */

// Exercises Toonkotsu against the real source files: common/ and
// src/Toonkotsu/ are transpiled into tmp/ (so their packages still resolve),
// with the app's App.* factories stubbed and the site served from fixtures
// shaped like its relaunched pages.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const repo = process.cwd();
const require = createRequire(path.join(repo, 'package.json'));
const ts = require('typescript');
const out = path.join(repo, 'tmp', 'check-toonkotsu');
rmSync(out, { recursive: true, force: true });
for (const dir of ['common', 'src/Toonkotsu']) {
  mkdirSync(path.join(out, dir), { recursive: true });
  for (const file of readdirSync(path.join(repo, dir)).filter(f => f.endsWith('.ts'))) {
    const js = ts.transpileModule(readFileSync(path.join(repo, dir, file), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: true } }).outputText;
    writeFileSync(path.join(out, dir, file.replace(/\.ts$/, '.js')), js);
  }
}

// ---------------------------------------------------------------------------
// The site, as fixtures. Flight rows are written the way Next.js sends them:
// objects spread over rows and joined by $-references, text in T chunks.
// ---------------------------------------------------------------------------

const D = 'https://toonkotsu.com';
const IMG = 'https://img.toonkotsu.com';
const row = (id, value) => `${id}:${typeof value === 'string' ? value : JSON.stringify(value)}\n`;
const text = (id, value) => `${id}:T${Buffer.byteLength(value, 'utf8').toString(16)},${value}`;
const card = (id, title, extra = {}) => ({ id, title, ...extra });

const blackClover = card('wqk4fp95b', 'Black Clover', {
  altTitle: null, native: 'ブラッククローバー', cover: '9d9ac.jpg', status: 'ongoing', year: 2015, rating: 8.4,
  authors: ['Yuuki Tabata'], artists: ['Yuuki Tabata'], demographic: 'shounen', tagNames: ['Action', 'Fantasy'],
  editions: { e: 'a1b2', o: 'c3d4' }, chapters: 393,
});
const browsePayload = (items, page = 0, pages = 3) =>
  row(0, ['', ['$', '$1', 'c', { children: [null, ['$', '$L2', null, { filters: { sort: 'follows' }, result: '$@3' }]] }]]) +
  row(1, '"$Sreact.fragment"') +
  row(2, 'I["123",["static/chunks/x.js"],"Browse"]') +
  row(3, { items: [items[0], ...items.slice(1).map((_, i) => `$${(4 + i).toString(16)}`)], page, pages }) +
  items.slice(1).map((item, i) => row((4 + i).toString(16), item)).join('');
const browseItems = [blackClover, card('w3mswvp5p', 'Spicy', { cover: null, tagNames: ['Smut'], editions: '$undefined', chapters: 1 })];

const synopsis = 'Young Asta was born with no magic — ¡sí! 😀\nIn a world where magic is everything.';
const seriesPayload =
  row(0, ['$', 'main', null, { children: ['$', '$L1', null, { manga: '$6', collections: [], groups: [{ items: [] }] }] }]) +
  row(1, 'I["9",[],"Series"]') +
  row(6, { ...blackClover, altTitle: 'Black Clover (EN)', rating: 84, editions: '$7:editions', tagNames: ['Action'] }) +
  row(7, { mangaId: 'wqk4fp95b', editions: { e: 'ee11' } }) +
  row(8, ['$', 'script', null, { type: 'application/ld+json', dangerouslySetInnerHTML: { __html: JSON.stringify({ alternateName: ['ブラクロ'] }) } }]) +
  row(9, { text: '$a' }) +
  text('a', synopsis) +
  row('b', { tags: [{ name: 'Magic', spoiler: false }, { name: 'Twist', spoiler: true }] });

const upload = s => `wqk4fp95b~x~${s}`;
const chaptersJson = {
  chapters: [
    { id: upload('aaa~ch0001'), volume: '1', number: '1', title: "The Boy's Vow", pages: 55, date: '2026-12-01T00:00:00Z', groups: ['Night Owls'], also: [upload('zzz~ch0001')] },
    { id: upload('bbb~ch0001'), volume: '1', number: '1', title: null, pages: 20, date: '2026-12-02T00:00:00Z', groups: ['Moon TL'] },
    { id: upload('ccc~ch0002'), volume: null, number: '2', title: '', pages: 18, groups: ['Night Owls'] },
    { id: upload('ddd~ch0002'), volume: null, number: '2', pages: 19, groups: ['Moon TL'] },
    { id: upload('eee~chextra'), volume: null, number: null, title: 'Extra', pages: 5, groups: [] },
  ],
  numbersReset: false,
};
const tagsJson = { tags: [{ id: 'action', name: 'Action', group: 'genre' }, { id: 'smut', name: 'Smut', group: 'content' }, { id: 'isekai', name: 'Isekai', group: 'theme' }] };

const requests = [];
let slowOnce = true;
let challenge = false;
const route = request => {
  const { url, headers } = request;
  const json = (body, status = 200) => ({ status, data: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const flight = body => ({ status: 200, data: body, headers: { 'content-type': 'text/x-component' } });
  if (challenge) return { status: 403, data: '<html>Just a moment...</html>', headers: { 'cf-mitigated': 'challenge' } };
  if (url.startsWith(`${D}/browse?`)) {
    if (url.includes('sort=added') && slowOnce && !headers['cache-control']) return flight(row(0, { filters: {}, result: null }));
    if (url.includes('sort=added')) slowOnce = false;
    const page = Number(/[?&]page=(\d+)/.exec(url)?.[1] ?? 0);
    return flight(browsePayload(browseItems, page));
  }
  if (url === `${D}/api/tags`) return json(tagsJson);
  if (url === `${D}/title/a1b2c`) return { status: 200, data: `<html><head><link href="${D}/manga/wqk4fp95b" rel="canonical"></head></html>`, headers: {} };
  if (url === `${D}/title/h1dde`) return { status: 200, data: '<html><head></head><body><script>self.__next_f.push([1,"0:{\\"manga\\":{\\"id\\":\\"wfromrsc1\\",\\"title\\":\\"From RSC\\"},"])</script><script>self.__next_f.push([1,"\\"collections\\":[],\\"groups\\":[]}\\n"])</script></body></html>', headers: {} };
  if (url.startsWith(`${D}/title/`)) return { status: 200, data: '<html><head><title>Not found</title></head></html>', headers: {} };
  if (url === `${D}/manga/wqk4fp95b?_rsc=` || url === `${D}/manga/wfromrsc1?_rsc=`) return flight(seriesPayload);
  // The site answers a missing series with a 200 page of its own.
  if (url.startsWith(`${D}/manga/`)) return flight(row(0, ['$', 'div', null, { children: 'This page could not be found.' }]));
  if (url === `${D}/api/chapters/wqk4fp95b`) return json(chaptersJson);
  if (url === `${D}/api/chapter-likes/wqk4fp95b`) return json({ likes: { [upload('bbb~ch0001')]: 3, [upload('aaa~ch0001')]: 1 } });
  if (url.startsWith(`${D}/read/`)) return flight(row(0, ['$', 'div', null, { chapter: '$1' }]) + row(1, { id: decodeURIComponent(url.slice(`${D}/read/`.length, -'?_rsc='.length)), pages: 7 }));
  return { status: 404, data: 'not found', headers: {} };
};

const saved = new Map();
globalThis.App = {
  createSourceStateManager: () => ({ retrieve: async key => saved.get(key), store: async (key, value) => { saved.set(key, value); } }),
  createRequestManager: options => ({
    ...options,
    getDefaultUserAgent: async () => 'UA',
    schedule: async (request) => {
      const sent = await options.interceptor.interceptRequest(request);
      requests.push(sent);
      return options.interceptor.interceptResponse({ ...route(sent), request: sent, rawData: undefined });
    },
  }),
  createRequest: r => ({ ...r }), createCookie: c => c,
  createByteArray: r => r.bytes, createRawData: () => null,
  createSourceManga: x => x, createMangaInfo: x => x, createTagSection: x => x, createTag: x => x,
  createChapter: x => x, createChapterDetails: x => x, createPartialSourceManga: x => x,
  createPagedResults: x => x, createHomeSection: x => x, createSearchField: x => x,
  createDUIBinding: b => b, createDUISelect: r => r, createDUIInputField: r => r, createDUISwitch: r => r,
  createDUISection: s => s, createDUIForm: f => f, createDUINavigationButton: b => b,
};
const load = file => require(path.join(out, file));
const { readFlight, flightFromHtml } = load('src/Toonkotsu/rsc.js');
const { parseChapters, parseMangaIdFromUrl, coverUrl, contentRatingOf } = load('src/Toonkotsu/parsers.js');
const { ContentRating } = load('common/Types.js');
const { CloudflareError } = load('common/Cloudflare.js');
const { Toonkotsu } = load('src/Toonkotsu/Toonkotsu.js');

let fail = 0;
const t = (name, got, want) => { const ok = got === want; if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `\n        got  ${got}\n        want ${want}`}`); };
const error = async fn => { try { await fn(); return ''; } catch (e) { return e; } };

console.log('reading the site\'s flight data:');
{
  const browse = readFlight(browsePayload(browseItems)).find(v => 'filters' in v && 'result' in v);
  t('  a promise reference ($@) and an outlined row ($4) are followed', browse?.result?.items?.map(i => i.id).join(), 'wqk4fp95b,w3mswvp5p');
  t('  $undefined reads as null', browse?.result?.items?.[1]?.editions, null);
  const series = readFlight(seriesPayload);
  t('  a T chunk is cut by its UTF-8 byte length, accents and emoji included', series.find(v => Object.keys(v).join() === 'text')?.text, synopsis);
  t('  the row after a T chunk still reads', series.find(v => Array.isArray(v.tags))?.tags?.length, 2);
  t('  a path reference ($7:editions) walks into its row', series.find(v => 'manga' in v)?.manga?.editions?.e, 'ee11');
  const misc = readFlight(row(0, { a: '$$5 off', d: '$D2026-12-01T00:00:00.000Z', m: '$Q1', el: '$2:props:href', loop: '$3' }) +
    row(1, [['x', 1], ['y', '$undefined']]) + row(2, ['$', 'a', null, { href: '/manga/w1' }]) + row(3, { back: '$3' }));
  const m = misc.find(v => 'a' in v);
  t('  $$ escapes, $D dates, $Q maps and element props by name', `${m?.a}|${m?.d}|${m?.m?.x},${m?.m?.y}|${m?.el}`, '$5 off|2026-12-01T00:00:00.000Z|1,null|/manga/w1');
  t('  a row that refers to itself does not loop', typeof m?.loop, 'object');
  t('  the stream in an HTML page is joined across its scripts',
    readFlight(flightFromHtml(route({ url: `${D}/title/h1dde`, headers: {} }).data)).find(v => 'manga' in v)?.manga?.id, 'wfromrsc1');
}

console.log('\nlinks, covers and ratings:');
t('  a series link', parseMangaIdFromUrl('https://toonkotsu.com/manga/wqk4fp95b'), 'wqk4fp95b');
t('  a chapter link gives its series', parseMangaIdFromUrl('toonkotsu.com/read/wqk4fp95b~x~aaa~ch0001'), 'wqk4fp95b');
t('  so does an encoded one', parseMangaIdFromUrl('https://toonkotsu.com/read/wqk4fp95b%7Ex%7Eaaa'), 'wqk4fp95b');
t('  an address from before the relaunch', parseMangaIdFromUrl('https://www.toonkotsu.com/title/a1b2c-black-clover'), 'a1b2c');
t('  another site is not a link', parseMangaIdFromUrl('https://example.com/manga/wqk4fp95b'), undefined);
t('  the English cover first', coverUrl(blackClover), `${IMG}/api/cover/wqk4fp95b/ed-e-a1b2.webp?s=512`);
t('  then the original\'s', coverUrl({ ...blackClover, editions: { o: 'c3d4' } }), `${IMG}/api/cover/wqk4fp95b/ed-o-c3d4.webp?s=512`);
t('  then the plain cover file', coverUrl({ ...blackClover, editions: null }), `${IMG}/api/cover/wqk4fp95b/9d9ac.jpg?s=512`);
t('  no cover at all is an empty address', coverUrl({ id: 'w1', title: 'x' }), '');
t('  a Smut tag is adult, an Ecchi tag mature, none everyone',
  [['Smut'], ['Ecchi'], ['Action']].map(tagNames => contentRatingOf({ id: 'w', title: 'x', tagNames })).join(),
  [ContentRating.ADULT, ContentRating.MATURE, ContentRating.EVERYONE].join());
t('  the site\'s own rating wins over tags', contentRatingOf({ id: 'w', title: 'x', contentRating: 'safe', tagNames: ['Smut'] }), ContentRating.EVERYONE);

console.log('\nchapter list:');
const list = (options, from = chaptersJson) => parseChapters(from, { mangaId: 'x' }, { mainOnly: false, ...options });
const ids = (options, from) => list(options, from).chapters.map(c => decodeURIComponent(c.chapterId).split('~')[2]).join(',');
t('  One per Group lists every upload, in the site\'s order', ids({}), 'aaa,bbb,ccc,ddd,eee');
const all = list({}).chapters;
t('  the app gets ids it accepts (no ~)', all[0].chapterId, 'wqk4fp95b%7Ex%7Eaaa%7Ech0001');
t('  oldest lowest', all.map(c => c.sortingIndex).join(), '1,2,3,4,5');
t('  numbers, volumes and groups', `${all[0].chapNum} v${all[0].volume} ${all[0].group} | ${all[2].chapNum} v${all[2].volume}`, '1 v1 Night Owls | 2 vundefined');
t('  a chapter without a number keeps its title, with none it reads Oneshot',
  `${all[4].title} ${list({}, { chapters: [{ id: upload('x~y'), pages: 1 }] }).chapters[0].title}`, 'Extra Oneshot');
t('  each upload\'s page count is kept for its pages', list({}).pages.get(all[0].chapterId), 55);
t('  One per Chapter takes the most liked, else the one listed first',
  ids({ mainOnly: true, likes: { [upload('bbb~ch0001')]: 3, [upload('aaa~ch0001')]: 1 } }), 'bbb,ccc,eee');
t('  a preferred group beats likes', ids({ mainOnly: true, preferredGroups: ['night owls'], likes: { [upload('bbb~ch0001')]: 3 } }), 'aaa,ccc,eee');
t('  preferred groups count in list order', ids({ mainOnly: true, preferredGroups: ['zzz', 'moon tl', 'night owls'] }), 'bbb,ddd,eee');
t('  a hidden group\'s uploads are left out', ids({ hiddenGroups: ['moon tl'] }), 'aaa,ccc,eee');
t('  and One per Chapter takes another group\'s', ids({ mainOnly: true, hiddenGroups: ['night owls'] }), 'bbb,ddd,eee');
const restarted = { numbersReset: true, chapters: [[1, 1], [1, 2], [2, 1], [2, 2]].map(([v, n]) => ({ id: upload(`v${v}n${n}~ch`), volume: v, number: String(n), pages: 3, groups: ['A'] })) };
t('  where numbers restart each volume, the same number in two volumes is two chapters', ids({ mainOnly: true }, restarted), 'v1n1,v1n2,v2n1,v2n2');
t('  hiding every group says so, rather than reporting no chapters',
  /Hidden Groups/.test((await error(() => list({ hiddenGroups: ['night owls', 'moon tl'] }, { chapters: chaptersJson.chapters.slice(0, 4) }))).message), true);

console.log('\nthe source, against the site:');
saved.set('toonkotsu_hidden_tags', ['Smut']); // as saved before the relaunch: a tag name
const source = new Toonkotsu(require('cheerio'));
await source.settings.load();
const last = () => requests[requests.length - 1];
const search = await source.getSearchResultItems(
  { title: 'black clover', includedTags: [{ id: 'genre::action' }], excludedTags: [{ id: 'genre::isekai' }], parameters: { year_from: '2015' } }, undefined);
const searched = requests.find(r => r.url.startsWith(`${D}/browse?`));
const query = new URLSearchParams(searched.url.split('?')[1]);
t('  a search asks the catalogue as the site\'s own client does', `${searched.headers.rsc} ${searched.headers.accept} ${query.has('_rsc')}`, '1 */* true');
t('  with the text, tags and year', `${query.get('q')} | ${query.get('tags')} | ${query.get('from')}`, 'black clover | action | 2015');
t('  a tag hidden by name before the relaunch is hidden by its id, beside the excluded one', query.get('without'), 'smut,isekai');
t('  the ratings chosen in settings', query.get('rating'), 'safe,suggestive,erotica');
t('  no sort, page or type is sent when none is asked for', ['sort', 'page', 'origin'].map(k => query.has(k)).join(), 'false,false,false');
t('  results carry the site ids and English covers', `${search.items[0].mangaId} ${search.items[0].imageUrl}`, `wqk4fp95b ${IMG}/api/cover/wqk4fp95b/ed-e-a1b2.webp?s=512`);
t('  and their rating', `${search.items[0].contentRating} ${search.items[1].contentRating}`, `${ContentRating.EVERYONE} ${ContentRating.ADULT}`);
t('  a next page is offered while the site has one', search.metadata?.page, 2);
await source.getSearchResultItems({ title: '', includedTags: [{ id: 'sort::relevance' }, { id: 'order::asc' }], excludedTags: [], parameters: {} }, { page: 2 });
const paged = new URLSearchParams(last().url.split('?')[1]);
t('  the site counts pages from 0; Best Match without text is the default order', `${paged.get('page')} ${paged.has('sort')} ${paged.get('dir')}`, '1 false asc');

const ranked = await source.getDiscoverSectionItems({ id: 'most-read', title: 'Most Read', type: 'featured' }, undefined);
t('  Most Read is the follows sort, ranked', `${new URLSearchParams(last().url.split('?')[1]).get('sort')} ${ranked.items.map(i => i.subtitle).join(' / ')}`, 'follows #1 • ★ 8.4 / #2');
const next = await source.getDiscoverSectionItems({ id: 'most-read', title: 'Most Read', type: 'featured' }, ranked.metadata);
t('  and the next page carries on counting', next.items[0].subtitle.split(' ')[0], '#3');
const slow = await source.getDiscoverSectionItems({ id: 'recently-added', title: 'Recently Added', type: 'simpleCarousel' }, undefined);
t('  a list the site is still preparing is asked for once more, past the runtime\'s cache', `${slow.items.length} ${last().headers['cache-control']}`, '2 no-cache');

const before = requests.length;
const info = await source.getMangaDetails('a1b2c');
t('  a title saved before the relaunch is found under its new id', requests.slice(before).map(r => r.url.replace(D, '')).join(' '), '/title/a1b2c /manga/wqk4fp95b?_rsc=');
t('  and keeps the app\'s id', info.id, 'a1b2c');
t('  which is remembered', JSON.stringify(saved.get('toonkotsu_id_map')), '{"a1b2c":"wqk4fp95b"}');
const mi = info.mangaInfo;
t('  details: title, other titles, cover, status, rating',
  `${mi.titles.join('|')} ${mi.image} ${mi.status} ${mi.rating}`, `Black Clover|Black Clover (EN)|ブラッククローバー|ブラクロ ${IMG}/api/cover/wqk4fp95b/ed-e-ee11.webp?s=512 Ongoing 0.84`);
t('  the synopsis from its text chunk', mi.desc, synopsis);
t('  tags by the site\'s groups, spoilers left out, searchable by id',
  mi.tags.map(s => `${s.label}:${s.tags.map(x => `${x.label}=${x.id}`).join(',')}`).join(' | '),
  'Genres:Action=genre::action | Tags:Magic=genre::Magic | Demographic:Shounen=demo::shounen');
t('  the share link uses the new address', source.getMangaShareUrl('a1b2c'), `${D}/manga/wqk4fp95b`);
const looked = requests.length;
await source.getChapters('a1b2c');
t('  the next look-up needs no second trip to the old address', requests.slice(looked).map(r => r.url.replace(D, '')).join(' '), '/api/chapters/wqk4fp95b');
t('  the chapter list is asked for as the series page would', requests[requests.length - 1].headers.referer, `${D}/manga/wqk4fp95b`);
const pages = await source.getChapterDetails('a1b2c', 'wqk4fp95b%7Ex%7Eaaa%7Ech0001');
t('  pages are the site\'s own, one per page, no extra request', `${pages.pages.length} ${pages.pages[54]} ${requests.length - looked}`, `55 ${IMG}/api/page/wqk4fp95b~x~aaa~ch0001/data/54 1`);
const coldStart = new Toonkotsu(require('cheerio'));
const cold = await coldStart.getPages({ chapterId: 'wqk4fp95b%7Ex%7Ezzz%7Ech0001', sourceManga: { mangaId: 'wqk4fp95b' } });
t('  an upload the list did not count is counted from its reader page', `${cold.pages.length} ${last().url}`, `7 ${D}/read/wqk4fp95b~x~zzz~ch0001?_rsc=`);
t('  a chapter id from before the relaunch says to refresh',
  /relaunch/.test((await error(() => coldStart.getPages({ chapterId: '4581691', sourceManga: { mangaId: 'a1b2c' } }))).message), true);
t('  an old id the old address no longer knows is tried as a new one', (await coldStart.getMangaInfo('qqqqq').catch(e => e.message)).toString().includes("didn't return"), true);
t('  a link found only in the page\'s data', (await coldStart.getMangaInfo('h1dde')).mangaInfo.primaryTitle, 'Black Clover');
const pasted = await coldStart.getSearchResultItems({ title: 'https://toonkotsu.com/title/a1b2c', includedTags: [], excludedTags: [], parameters: {} });
t('  a pasted old link is added under the new id', pasted.items.map(i => i.mangaId).join(), 'wqk4fp95b');

saved.set('toonkotsu_deduplicate_chapters', true);
const perChapter = new Toonkotsu(require('cheerio'));
await perChapter.settings.load();
const picked = await perChapter.getChapterList({ mangaId: 'wqk4fp95b' });
t('  One per Chapter asks for likes and uses them', picked.map(c => decodeURIComponent(c.chapterId).split('~')[2]).join(), 'bbb,ccc,eee');

console.log('\nrequests and responses:');
const sent = (url, headers = {}) => requests.find(r => r.url === url && Object.entries(headers).every(([k, v]) => r.headers[k] === v));
const interceptor = new (load('src/Toonkotsu/network.js').ToonkotsuInterceptor)();
const pageRequest = await interceptor.interceptRequest({ url: `${IMG}/api/page/wqk4fp95b~x~aaa~ch0001/data/0`, method: 'GET', headers: {}, cookies: {} });
t('  a page goes with the app\'s own accept header, as the device test did', `${pageRequest.headers.accept} ${pageRequest.headers.referer} ${pageRequest.headers['user-agent']}`, `undefined ${D}/ UA`);
t('  the API asks for JSON', sent(`${D}/api/tags`)?.headers.accept, 'application/json');
saved.set('stored_cookies', { guest: 'stale' }); // a guest session an older build kept
const fresh = new Toonkotsu(require('cheerio'));
await fresh.getPages({ chapterId: 'wqk4fp95b%7Ex%7Eyyy%7Ech0001', sourceManga: { mangaId: 'wqk4fp95b' } });
t('  an older build\'s stored guest cookie is not sent, only the site\'s own', last().cookies.map(c => c.name).join(), 'tkv');
challenge = true;
const blocked = await error(() => coldStart.getChapterList({ mangaId: 'wnew00001' }));
t('  a Cloudflare challenge opens the site to clear it', `${blocked instanceof CloudflareError} ${blocked.request?.url}`, `true ${D}/`);
challenge = false;

console.log('\ntall pages, drawn on the app\'s canvas:');
{
  // A fake slice: an AVIF-like ftyp box, then its size and a tag the stub image reads back.
  const fakeSlice = (tag, width, height) => {
    const head = Buffer.alloc(18);
    head.writeUInt32BE(16, 0); head.write('ftypavif', 4, 'latin1');
    head.writeUInt16BE(width, 12); head.writeUInt16BE(height, 14); head.write(tag, 16, 'latin1');
    return Buffer.concat([head, Buffer.alloc(300, tag.charCodeAt(1))]);
  };
  // As on a device: an image is read from a native buffer when it is made, and encode() hands back a new one.
  const made = [];
  const draws = [];
  let canDecode = true;
  Object.assign(App, {
    createPBImage: ({ data }) => {
      const bytes = Buffer.from(data.bytes);
      const length = 18 + 300;
      const free = bytes.readUInt32BE(length);
      made.push({ tag: bytes.toString('latin1', 16, 18), freeBox: bytes.toString('latin1', length + 4, length + 8) === 'free' && free === bytes.length - length });
      return canDecode ? { width: bytes.readUInt16BE(12), height: bytes.readUInt16BE(14), tag: bytes.toString('latin1', 16, 18) } : { width: 0, height: 0 };
    },
    createPBCanvas: () => ({
      setSize: (w, h) => draws.push(`size ${w}x${h}`),
      drawImage: (image, sx, sy, sw, sh, dx, dy) => draws.push(`${image.tag} ${sx},${sy} ${sw}x${sh} -> ${dx},${dy}`),
      encode: format => (format === 'image/jpeg' ? { bytes: Uint8Array.from(Buffer.from('JPEGDATA')), length: 8 } : undefined),
    }),
  });
  const slice = (id, tag, y, height, natural = 1) => `<image id="${id}" x="0" y="${y}" width="800" height="${height}" preserveAspectRatio="none" ` +
    `href="data:image/avif;base64,${fakeSlice(tag, 800 * natural, height * natural).toString('base64')}"/>`;
  // Two slices with a 4-row seam between them, and a copy of each shifted over it.
  const svgPage = (natural = 1) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="2400"><use href="#s0" y="4"/><use xlink:href="#s1" y="-4"/>` +
    `${slice('s0', 'A0', 0, 1200, natural)}${slice('s1', 'A1', 1204, 1196, natural)}</svg>`;

  // Only rawData can be set on the app's own response, and its text is read
  // from whatever bytes it holds at the time: an SVG page's text is gone once
  // the drawn page replaces its bytes.
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  class AppResponse {
    #raw; #request; #text; #type;
    constructor(text, rawData, request, type) { this.#text = text; this.#raw = rawData; this.#request = request; this.#type = type; }
    get data() {
      if (this.#text !== undefined) return this.#text;
      try { return utf8.decode(this.#raw.bytes); } catch { return undefined; }
    }
    get status() { return 200; }
    get headers() { return { 'content-type': this.#type }; }
    get request() { return this.#request; }
    get rawData() { return this.#raw; }
    set rawData(value) { this.#raw = value; }
  }
  const { InterceptorChain } = load('common/Interceptor.js');
  const chain = new InterceptorChain({ interceptor: new (load('src/Toonkotsu/network.js').ToonkotsuInterceptor)() });
  const page = async (text, type = 'image/svg+xml', textToApp = undefined) => {
    const request = await chain.interceptRequest({ url: `${IMG}/api/page/wqk4fp95b~x~aaa~ch0001/data/3`, method: 'GET', headers: {}, cookies: [] });
    const response = new AppResponse(textToApp, { bytes: Uint8Array.from(Buffer.from(text, 'latin1')) }, request, type);
    const original = response.rawData;
    return { response, original, returned: await chain.interceptResponse(response) };
  };

  const plain = await page('RIFF....WEBPVP8 plain page', 'image/webp');
  t('  an ordinary page passes through untouched', plain.returned === plain.response && plain.response.rawData === plain.original && made.length === 0, true);
  const tall = await page(svgPage());
  t('  a tall page is drawn: each copy only where no slice covers it, each slice at its place',
    draws.join(' | '), 'size 800x2400 | A0 0,1196 800x4 -> 0,1200 | A0 0,0 800x1200 -> 0,0 | A1 0,0 800x4 -> 0,1200 | A1 0,0 800x1196 -> 0,1204');
  t('  each slice is read once, from the page\'s own buffer, the rest of it a "free" box', made.map(m => `${m.tag}:${m.freeBox}`).join(), 'A0:true,A1:true');
  t('  the app gets its own response back, holding the drawn page', `${tall.returned === tall.response} ${Buffer.from(tall.response.rawData.bytes).toString()}`, 'true JPEGDATA');
  draws.length = 0; made.length = 0;
  await page(svgPage(), 'application/octet-stream', '');
  t('  found by its first bytes too, when the type and the text say nothing', draws.length, 5);
  draws.length = 0;
  await page(svgPage(2));
  t('  slices larger than their place make a larger page, everything placed to scale', draws.join(' | '),
    'size 1600x4800 | A0 0,2392 1600x8 -> 0,2400 | A0 0,0 1600x2400 -> 0,0 | A1 0,0 1600x8 -> 0,2400 | A1 0,0 1600x2392 -> 0,2408');
  canDecode = false;
  t('  a device that cannot read a slice says so', /couldn't decode/.test((await error(() => page(svgPage()))).message), true);
  canDecode = true;
  t('  an SVG with no slices in it says so', /can't read/.test((await error(() => page('<svg width="1" height="1"></svg>'))).message), true);
}

console.log('\nsettings:');
const sections = await source.getSettingsSections();
const rows = Object.fromEntries(sections.flatMap(s => s.rows).map(r => [r.id, r]));
t('  the rows', sections.map(s => `${s.header}: ${s.rows.map(r => r.label).join(', ')}`).join(' / '),
  'Browse: Content ratings, Types, Hidden tags / Chapters: Chapter List, Hidden Groups, Preferred Groups / Home page: Rows shown');
t('  a tag hidden by name before the relaunch shows as hidden', (await rows.hidden_tags.value.get()).join(), 'smut');
source.settings.set('toonkotsu_visible_sections', ['trending', 'latest']);
t('  a home page row from before the relaunch is dropped', (await source.getDiscoverSections()).map(s => s.id).join(), 'latest');

rmSync(out, { recursive: true, force: true });
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
