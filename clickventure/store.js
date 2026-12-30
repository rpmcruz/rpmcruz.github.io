// The games on this television or, in the web version (see html/), in this browser. The app itself contains none: the player chooses one, and then
// its story file comes from the IF Archive, or where else its author has put it, and its pictures from our own pages.
// PACKS (an address), GAMES (the list), ENGINES (in how many files each is) and INSIDE are in config.js, which src/lg/build.py or src/library.py writes.
'use strict';

const LIST = 'clickventure:games'; // the newest list, for a start without a network
const bundled = new Set(GAMES.map((game) => game.slug));

function gamesList() {
  let games = GAMES;
  if (PACKS) try { games = JSON.parse(localStorage.getItem(LIST)) || GAMES; } catch { /* the one in the app */ }
  // What a version for tests has inside need not be on the web.
  const mine = GAMES.filter((game) => INSIDE.includes(game.slug));
  games = [...games.filter((game) => !INSIDE.includes(game.slug)), ...mine].sort((a, b) => (a.title < b.title ? -1 : 1));
  // A later list may have games for an interpreter that only a later app has.
  return games.filter((game) => game.engine in ENGINES);
}
async function newerList() {
  if (!PACKS) return; // all is here
  const reply = await fetch(`${PACKS}games.json`, { cache: 'no-cache' });
  if (!reply.ok) throw new Error(`The list of games answered ${reply.status}`);
  const games = await reply.json();
  try { localStorage.setItem(LIST, JSON.stringify(games)); } catch { /* then it is fetched again */ }
  // What is no longer in the list makes room for others.
  const listed = new Set([...games.map((game) => game.slug), ...INSIDE]);
  for (const slug of keptSlugs()) if (!listed.has(slug)) await forget(slug);
}
const pictureOf = (game) => (bundled.has(game.slug) ? `pictures/${game.picture}` : PACKS + game.picture);

// ---- what was downloaded: a database for each game, with {version, pack, story}, both as bytes

// A television of 2019 lets an app keep about 20 MB, which are two or three games. The one that was played
// longest ago makes room. Only when a whole database goes is the space free at once, and text takes twice as much.
const KEPT = 'clickventure:kept'; // which games, the last one played first
function keptSlugs() {
  try { return JSON.parse(localStorage.getItem(KEPT)) || []; } catch { return []; }
}
function setKept(slugs) {
  try { localStorage.setItem(KEPT, JSON.stringify(slugs)); } catch { /* then they are fetched again */ }
}
function inDatabase(slug, kind, run) {
  return new Promise((done, failed) => {
    const opening = indexedDB.open(`clickventure:${slug}`, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('game');
    opening.onerror = () => failed(opening.error);
    opening.onsuccess = () => {
      const base = opening.result, change = base.transaction('game', kind);
      let request = null, problem = null;
      try { request = run(change.objectStore('game')); } catch (error) { problem = error; change.abort(); }
      change.oncomplete = () => { base.close(); done(request.result); };
      change.onabort = () => { base.close(); failed(problem || change.error || new Error('Not kept')); };
    };
  });
}
function forget(slug) {
  setKept(keptSlugs().filter((one) => one !== slug));
  return new Promise((done) => {
    const going = indexedDB.deleteDatabase(`clickventure:${slug}`);
    going.onsuccess = going.onerror = going.onblocked = () => done();
  });
}
async function keep(slug, found) {
  for (;;) {
    const others = keptSlugs().filter((one) => one !== slug);
    try {
      await inDatabase(slug, 'readwrite', (game) => game.put(found, 'game'));
      setKept([slug, ...others]);
      return;
    } catch (error) {
      if (error.name !== 'QuotaExceededError' || !others.length) { await forget(slug); return; } // it can still be played
      await forget(others.pop());
    }
  }
}
async function recall(slug) {
  const slugs = keptSlugs();
  if (!slugs.includes(slug)) return null;
  const found = await inDatabase(slug, 'readonly', (game) => game.get('game')).catch(() => null);
  if (found) setKept([slug, ...slugs.filter((one) => one !== slug)]);
  return found;
}
indexedDB.deleteDatabase('clickventure'); // all games in one, as the first versions had it

// ---- downloads

const SILENCE = 20000; // milliseconds without any data until a download has failed

async function download(address, onBytes) {
  const { host } = new URL(address), parts = [];
  let size = 0;
  // Whatever goes wrong in the network: the browser only says that it did.
  const reached = (work) => new Promise((done, failed) => {
    const lost = () => failed(new Error(`${host} cannot be reached`)), timer = setTimeout(lost, SILENCE);
    work.then((value) => { clearTimeout(timer); done(value); }, () => { clearTimeout(timer); lost(); });
  });
  const reply = await reached(fetch(address));
  if (!reply.ok) throw new Error(`${host} answered ${reply.status}`);
  const reader = reply.body.getReader();
  for (let next = await reached(reader.read()); !next.done; next = await reached(reader.read())) {
    parts.push(next.value);
    onBytes(size += next.value.length);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

// What "deflate" has packed, as in a zip file (RFC 1951). Browsers can do this only since Chrome 103.
function inflated(bytes, size) {
  const out = new Uint8Array(size);
  let from = 0, to = 0, held = 0, count = 0;
  const bits = (n) => {
    while (count < n) { held |= bytes[from++] << count; count += 8; }
    const value = held & ((1 << n) - 1);
    held >>>= n;
    count -= n;
    return value;
  };
  // A code is known by how many symbols there are of each length, and the symbols in order.
  const code = (lengths) => {
    const counts = new Uint16Array(16), symbols = [];
    for (const length of lengths) if (length) counts[length]++;
    for (let length = 1; length < 16; length++) lengths.forEach((one, symbol) => { if (one === length) symbols.push(symbol); });
    return { counts, symbols };
  };
  const symbol = ({ counts, symbols }) => {
    for (let length = 1, value = 0, first = 0, index = 0; length < 16; length++) {
      value |= bits(1);
      const here = counts[length];
      if (value - here < first) return symbols[index + value - first];
      index += here;
      first = (first + here) << 1;
      value <<= 1;
    }
    throw new Error('The zip file is damaged');
  };
  const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const FAR = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  for (let last = 0; !last;) {
    last = bits(1);
    const kind = bits(2);
    if (kind === 0) { // not packed
      held = count = 0;
      const length = bytes[from] | (bytes[from + 1] << 8);
      out.set(bytes.subarray(from + 4, from + 4 + length), to);
      from += 4 + length;
      to += length;
      continue;
    }
    let texts, places;
    if (kind === 1) {
      texts = code(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
      places = code(Array(30).fill(5));
    } else {
      const [many, far, few] = [bits(5) + 257, bits(5) + 1, bits(4) + 4], short = Array(19).fill(0), lengths = [];
      for (let i = 0; i < few; i++) short[ORDER[i]] = bits(3);
      const packed = code(short);
      while (lengths.length < many + far) {
        const one = symbol(packed);
        if (one < 16) lengths.push(one);
        else {
          const again = one === 16 ? lengths[lengths.length - 1] : 0;
          for (let times = one === 16 ? 3 + bits(2) : one === 17 ? 3 + bits(3) : 11 + bits(7); times; times--) lengths.push(again);
        }
      }
      texts = code(lengths.slice(0, many));
      places = code(lengths.slice(many));
    }
    for (let one = symbol(texts); one !== 256; one = symbol(texts)) {
      if (one < 256) { out[to++] = one; continue; }
      const length = LENGTHS[one - 257] + bits(LENGTH_BITS[one - 257]), place = symbol(places);
      const back = FAR[place] + bits(place < 4 ? 0 : (place >> 1) - 1);
      for (let i = 0; i < length; i++, to++) out[to] = out[to - back];
    }
  }
  return out;
}
// Every file that may be the game: the download itself, what is in a zip file, and the chunks of a
// Blorb file. The same as stories() in engines/__init__.py.
async function* stories(data) {
  yield data;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const word = (at) => String.fromCharCode(...data.subarray(at, at + 4));
  if (word(0) === 'PK\x03\x04') {
    let end = data.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) return;
    let at = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left; left--) {
      const [method, size, whole, name, extra, note, start] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true),
        view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      const packed = data.slice(from, from + size);
      if (method === 0) yield* stories(packed);
      else if (method === 8) yield* stories(inflated(packed, whole));
      at += 46 + name + extra + note;
    }
  } else if (word(0) === 'FORM' && word(8) === 'IFRS') {
    for (let at = 12; at + 8 <= data.length;) {
      const size = view.getUint32(at + 4);
      yield data.slice(at + 8, at + 8 + size);
      at += 8 + size + (size % 2);
    }
  }
}
async function fingerprint(data) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// From a version of the app for tests, which has the pictures inside (src/lg/build.py --inside). As a
// script, because a page that is a file cannot read other files.
function packInside(slug) {
  return new Promise((done, failed) => {
    const script = document.createElement('script');
    script.src = `packs/${slug}.js`;
    script.onload = () => done({ pack: window.PACK, story: window.STORY });
    script.onerror = () => failed(new Error('The pictures are missing in the app'));
    document.head.append(script);
  });
}

// A game that can be played: {pack, story}. From this television or, the first time and when there
// are better pictures, from the network. onProgress(what is loaded now, share from 0 to 1).
async function getGame(slug, onProgress) {
  const game = gamesList().find((one) => one.slug === slug);
  const inside = INSIDE.includes(slug) ? await packInside(slug) : {};
  if (inside.story) return { pack: JSON.parse(inside.pack), story: Uint8Array.from(atob(inside.story), (one) => one.charCodeAt(0)) }; // html/ on the computer that made it
  const mine = await recall(slug), opened = ({ pack, story }) => ({ pack: JSON.parse(new TextDecoder().decode(pack)), story });
  if (mine && (!game || mine.version === game.version)) return opened(mine);
  if (!game) throw new Error('This game is not in the list any more');
  try {
    const all = game.bytes + game.story.bytes;
    const pack = inside.pack
      || await download(PACKS + game.pack, (bytes) => onProgress('the pictures', Math.min(1, bytes / all)));
    const file = await download(game.story.url, (bytes) => onProgress('the story', Math.min(1, (game.bytes + bytes) / all)));
    let story = null;
    for await (const one of stories(file)) if (await fingerprint(one) === game.story.sha256) { story = one; break; }
    // The pictures belong to objects of one release, by their numbers.
    if (!story) throw new Error(`There is another version of this game now at ${new URL(game.story.url).host}, which the pictures do not fit`);
    const found = { version: game.version, pack: typeof pack === 'string' ? new TextEncoder().encode(pack) : pack, story };
    await keep(slug, found);
    return opened(found);
  } catch (error) {
    if (mine) return opened(mine); // older pictures are better than none
    throw error;
  }
}

// ---- playing: on the page made from web/page.html

const runScript = (address) => new Promise((done, failed) => {
  const script = document.createElement('script');
  script.src = address;
  script.onload = done;
  script.onerror = () => failed(new Error('This version of the app cannot play this game'));
  document.body.append(script);
});
// Gets a game, puts it where web/page.js expects it, and starts that. say(text, share from 0 to 1);
// before(data): what else the page needs first.
async function openGame(slug, say, before = () => {}) {
  const { pack, story } = await getGame(slug, (what, share) => say(`Downloading ${what}…  ${Math.round(100 * share)}%`, share));
  say('Opening the game…', 1);
  if (pack.opened) document.documentElement.style.setProperty('--items', `url(${pack.opened})`);
  let text = '';
  for (let i = 0; i < story.length; i += 30000) text += String.fromCharCode(...story.subarray(i, i + 30000));
  window.DATA = { genre: (GAMES.find((game) => game.slug === slug) || {}).genre, ...pack.data, story: btoa(text) };
  // Chromium 53 on a TV remembers how it has read a script. When it reads the one of TADS 3 again, in a later game, that
  // ends with "Invalid or unexpected token". From an address that it has not seen it reads everything anew.
  const anew = document.documentElement.classList.contains('tv') ? `?${Date.now()}` : '';
  for (let i = 0; i < ENGINES[pack.engine]; i++) await runScript(`engines/${pack.engine}-${i}.js${anew}`);
  before(pack.data);
  await runScript('music.js');
  await runScript('page.js');
}
// The page is inert until the game is where the player left it; in a long one a box tells how far that is.
function whenPlaying(run) {
  const box = document.getElementById('box');
  const ready = new MutationObserver(() => {
    if (box.hidden && document.body.inert) return;
    ready.disconnect();
    run();
  });
  ready.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert', 'hidden'] });
}
