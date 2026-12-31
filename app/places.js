// Search place, as in the Android app (Places.kt, PlaceSearch.kt): first the country, Croatia at the top, then the place.
// One file per country from the page's places database (GeoNames, CC BY 4.0), compared with the page's checksum before use.
'use strict';
/** [get] fetches a file of the places database by its name, as an ArrayBuffer. */
function Places(get) {
  const HOME = 'HR', loaded = {};
  let index = null;
  const problem = (s) => Object.assign(new Error(s), { forScreen: true });

  function list() {
    if (!index) {
      index = get('index.json').then((b) => JSON.parse(new TextDecoder().decode(b)).countries.filter(c => c.places > 0)
        .map(c => ({ ...c, folded: Atlas.fold(c.name) }))
        .sort((a, b) => (a.code !== HOME) - (b.code !== HOME) || (a.folded < b.folded ? -1 : 1)));
      index.catch(() => { index = null; });       // asked again the next time
    }
    return index.catch(() => { throw problem('The list of countries could not be reached. Please check the internet connection and try again.'); });
  }

  /** Croatia, then all countries by name; [q] narrows them: first those that begin so. */
  async function countries(q) {
    const f = Atlas.fold(q.trim()), all = await list();
    return all.filter(c => c.folded.startsWith(f)).concat(all.filter(c => !c.folded.startsWith(f) && c.folded.includes(f)));
  }

  async function fetched(c) {
    let b;
    try { b = await get(c.file); } catch (e) {
      throw problem(`The places of ${c.name} could not be reached. Please check the internet connection and try again.`);
    }
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
    if (sum !== c.sha256.toLowerCase()) {
      index = null;       // the places may have been made again since the list was read
      throw problem(`The places of ${c.name} did not arrive whole, so they are not used. Please try again later.`);
    }
    const tsv = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const all = tsv.split('\n').map(l => l.split('\t')).filter(f => f.length >= 6).map(f => ({ name: f[0], country: f[1], lat: +f[2], lon: +f[3],
      tz: f[4], pop: +f[5] || 0, region: f[6] || '', elevation: f[8] && Number.isFinite(+f[8]) ? +f[8] : null, ascii: f[7] || '' }));
    // GeoNames writes some names in ASCII in its own way (Đakovo: GJakovo), so both are searched
    const names = all.map(p => Atlas.fold(p.name)), ascii = all.map(p => Atlas.fold(p.ascii));
    return { size: all.length, search: (q, max = 40) => q.trim() ? Atlas.find(all, Atlas.fold(q.trim()), max, names, ascii) : all.slice(0, max) };
  }

  /** The places of country [c], largest first: { size, search(q) }. */
  function load(c) {
    if (!loaded[c.code]) { loaded[c.code] = fetched(c); loaded[c.code].catch(() => { delete loaded[c.code]; }); }
    return loaded[c.code];
  }
  return { countries, load };
}

/** The Search place overlay; [done] gets the place as Atlas.picked() gives it. */
function openPlaceSearch(date, time, done) {
  const places = openPlaceSearch.places || (openPlaceSearch.places = Places(async (name) => {
    const r = await fetch('../places/' + name, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return r.arrayBuffer();
  }));
  const el = document.createElement('div');
  el.className = 'overlay';
  el.innerHTML = `
    <div class="top"><button class="btn small" data-back hidden>Countries</button><input type="search" autocomplete="off" enterkeyhint="search">
      <button class="btn small" data-cancel>Cancel</button></div>
    <div class="mid"><div class="results"><p class="note" data-title></p><div data-rows></div>
      <p class="note">Places: GeoNames (geonames.org), CC BY 4.0</p></div></div>`;
  document.body.appendChild(el);
  const input = el.querySelector('input'), rows = el.querySelector('[data-rows]'), title = el.querySelector('[data-title]');
  const back = el.querySelector('[data-back]'), scroll = el.querySelector('.results');
  let country = null, found = null, asked = 0;

  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (country) start(); else close(); } };
  const close = () => { document.removeEventListener('keydown', key); el.remove(); };
  document.addEventListener('keydown', key);
  el.querySelector('[data-cancel]').onclick = close;
  back.onclick = start;

  function row(t, s, tap) {
    const r = document.createElement('div'); r.className = 'list-row';
    r.innerHTML = '<div class="grow"><div class="t" style="font-weight:400"></div><div class="s"></div></div>';
    r.querySelector('.t').textContent = t; r.querySelector('.s').textContent = s;
    r.onclick = tap; rows.appendChild(r);
  }
  function say(s) { rows.innerHTML = '<p class="note"></p>'; rows.firstChild.textContent = s; }
  function failed(e, again) {
    say(e.forScreen ? e.message : 'The places could not be read. Please try again later.');
    row('Try again', '', again);
  }

  function start() {
    country = found = null; back.hidden = true;
    title.textContent = 'Which country?'; input.placeholder = 'Search a country'; input.value = '';
    say('Opening the list of countries…'); show(); input.focus({ preventScroll: true });
  }
  function choose(c) {
    country = c; found = null; back.hidden = false;
    title.textContent = c.name; input.placeholder = `Search a place in ${c.name}`; input.value = '';
    say(`Fetching the places of ${c.name}…`); input.focus({ preventScroll: true });
    places.load(c).then((f) => { if (country === c) { found = f; show(); } }, (e) => { if (country === c) failed(e, () => choose(c)); });
  }
  async function show() {
    const n = ++asked, q = input.value;
    if (!country) {
      let l; try { l = await places.countries(q); } catch (e) { if (n === asked && !country) failed(e, start); return; }
      if (n !== asked || country) return;         // meanwhile something else was typed or chosen
      rows.innerHTML = ''; scroll.scrollTop = 0;
      for (const c of l) row(c.name, `${c.places.toLocaleString('en-US')} places`, () => choose(c));
      if (!l.length) say('No country found. Try another spelling.');
    } else if (found) {
      rows.innerHTML = ''; scroll.scrollTop = 0;
      for (const p of found.search(q)) {
        row(p.name, `${p.region ? p.region + '  ·  ' : ''}${Atlas.dm(p.lat, 'N', 'S')}  ${Atlas.dm(p.lon, 'E', 'W')}  ·  ${Atlas.zone(p.tz, date, time).text.split('  (')[0]}`,
          () => { close(); done(Atlas.picked(p, date, time)); });
      }
      if (!rows.firstChild) say(`No place found in ${country.name}. Try another spelling.`);
    }
  }
  input.oninput = show;
  input.onkeydown = (e) => { if (e.key === 'Enter') { const r = rows.querySelector('.list-row'); if (r) r.click(); } };
  start();
}
