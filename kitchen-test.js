// ==================================================================================================
// KITCHEN (TEST) PLANNER
// A visual, drag-and-drop kitchen planner. Self-contained: it only reads the shared price data
// (data/kitchen.json via PriceData) and the shared rates from script.js, and never changes the
// variables, inputs or results of any other tab.
//   - Cabinet catalog + prices: data/kitchen-test.json (Novacucina 2026 list: sizes and the
//                               catalog price for each finish level 0-10)
//   - Add-ons and multipliers:  data/kitchen.json (toe kick, profiles, countertop, backsplash,
//                               island back panel, dealer multipliers; same as the Kitchen tab)
// All lengths are in inches.
// ==================================================================================================
(function () {
  'use strict';

  const ROOT_ID = 'kitchen-test-calculator';
  const root = document.getElementById(ROOT_ID);
  if (!root) return;

  // Keep this tab's inputs from triggering the other calculators' page-wide input listeners.
  ['input', 'change'].forEach(evt => root.addEventListener(evt, e => e.stopPropagation()));

  const $ = id => document.getElementById(id);
  const STORAGE_KEY = 'thelia-kitchen-test-plan-v2';
  const CLEAR_KEY = 'thelia-kitchen-test-before-clear', REOPEN_KEY = 'thelia-kitchen-test-reopen';
  const SNAP_IN = 6;            // snap when an edge is within this many inches
  const CORNER_STRIP_IN = 23.6; // depth of the band along a wall used to detect corner overlaps (standard base depth)
  const ISLAND_DEPTH_IN = 36;   // footprint depth of the island on the floor plan

  // Shared rates from script.js (with safe fallbacks).
  const RATE = {
    usd: typeof dollarConversionRate !== 'undefined' ? dollarConversionRate : 1.17,
    duty: typeof customDutiesRate !== 'undefined' ? customDutiesRate : 0.10,
  };

  const WALLS = {
    w1: { name: 'Wall A', side: 'back wall' },
    w2: { name: 'Wall B', side: 'left wall' },
    w3: { name: 'Wall C', side: 'right wall' },
    w4: { name: 'Wall D', side: 'front wall' },
    island: { name: 'Island', side: 'kitchen side' },
  };
  const LAYOUTS = [
    { id: 'single', label: 'Single wall', walls: ['w1'] },
    { id: 'galley', label: 'Galley', walls: ['w1', 'w4'] },
    { id: 'L', label: 'L-shape', walls: ['w1', 'w2'] },
    { id: 'U', label: 'U-shape', walls: ['w1', 'w2', 'w3'] },
  ];
  const WALL_ORDER = ['w2', 'w1', 'w3', 'w4', 'island'];

  // ---------------------------------------------------------------- state
  let catalog = null;           // data/kitchen-test.json
  let byId = {};
  let kitchenReady = false;
  let uidCounter = 1;
  const history = [];

  const defaults = () => ({
    room: { w: 144, d: 120, h: 108 },
    layout: 'L',
    island: { on: false, len: 72 },
    level: 0,
    depthFilter: 'std',
    widthFilter: 'all',
    heightFilter: 'all',
    style: 'handles',
    plinthFin: 2,
    handle: '',        // no handle until the user picks one
    handleFin: 0,
    grooveType: 'classic',
    grooveFin: 2,
    plinthH: 10,
    counter: 'none',     // worktop color key (material:code:group), or 'none'
    counterEdge: '',     // edge + thickness, e.g. BD20
    splash: 'none',
    splashH: 18,
    dealer: 'retail',
    discount: 0,
    snap: true,
    items: [],
    activeWall: 'w1',
    selected: null,
    filter: { q: '', cat: 'all' },
  });
  let state = defaults();

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && Array.isArray(saved.items)) {
      state = Object.assign(defaults(), saved, { selected: null });
      if (!saved.handlePicked) state.handle = '';
      state.plinthH = 10; // plinth is always 10 cm // older saved plans had a default handle: ask again
      state.items.forEach(it => { uidCounter = Math.max(uidCounter, (it.uid || 0) + 1); });
    }
  } catch (e) { /* ignore a bad saved plan */ }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
  }
  function pushHistory() {
    history.push(JSON.stringify(state.items));
    if (history.length > 100) history.shift();
  }

  // ---------------------------------------------------------------- helpers
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r1 = v => Math.round(v * 10) / 10;
  // Every dimension is shown in inches and cm (Elia).
  const cmOf = inches => r1(inches * 2.54);
  const inch = v => `${r1(v)}" (${cmOf(v)} cm)`;
  const cmIn = cm => `${r1(cm)} cm (${r1(cm / 2.54)}")`;         // a size known in cm
  const mFt = m => `${(+m).toFixed(1)} m (${ftinRaw(m * 100 / 2.54)})`; // a length known in metres
  const ftin = v => `${ftinRaw(v)} (${cmOf(v)} cm)`;
  const ftinFull = v => `${ftinRaw(v)} (${r1(v)}", ${cmOf(v)} cm)`;
  // Depth text like "57/61" (cm) with inches.
  const depthTxt = dep => { const cm = String(dep).match(/[\d.]+/g) || []; return `${dep} cm${cm.length ? ` (${cm.map(c => r1(+c / 2.54)).join('/')}")` : ''}`; };
  function ftinRaw(v) {
    const t = Math.round(v * 2) / 2;
    let ft = Math.floor(t / 12), i = r1(t - ft * 12);
    if (i >= 12) { ft += 1; i = 0; }
    return `${ft}' ${i}"`;
  }
  function money(v, sym) {
    const n = Math.round(v);
    return `${sym}${n.toLocaleString('en-US')}`;
  }
  // Catalog entry for a placed item, with the item's own size / height-from-floor overrides applied.
  function itemDef(it) {
    const d = byId[it.id];
    if (!d || (it.w == null && it.h == null && it.y == null && it.dp == null && it.rw == null && !it.hoodPrep && it.fh == null)) return d;
    const o = withOverrides(d, it.w, it.h, it.y, it.dp);
    if (it.fh != null && d.fridge) fridgeHeight(o, d, +it.fh);
    // Width reduction (special work): a standard cabinet made narrower than its list width.
    if (it.rw != null && canReduce(d) && it.rw < d.widthIn - 0.05) { o.widthIn = +it.rw; o.widthCm = r1(it.rw * 2.54); o.reducedFromCm = d.widthCm; }
    if (it.hoodPrep && canHood(d)) o.hoodPrep = true;
    return o;
  }
  // Panel-ready fridge: the fridge front panel can be set to any height (the stack box above stays 36 cm). The price is
  // rebuilt from its parts: stack box (flat) + fridge front panel(s) + stack front panel, 22 mm panels (list pp.408-409).
  const fridgeFrontCm = d => d.heightCm - d.fridge.stackCm;
  const FRIDGE_FRONT = { min: 100, max: 275 };   // cm: the 22 mm panel table's range; the ceiling usually stops it first
  function fridgePrices(d, frontCm) {
    const F = d.fridge, n = F.fronts;
    return [...Array(11).keys()].map(l => F.stackEur + n * panelPrice(frontCm, d.widthCm / n, l) + panelPrice(F.stackCm, d.widthCm, l));
  }
  function fridgeHeight(o, d, frontCm) {
    const F = d.fridge;
    o.heightCm = r1(frontCm + F.stackCm);
    o.heightIn = o.heightCm / 2.54 + (d.toeIn || 0);
    o.prices = fridgePrices(d, frontCm);
    o.name = d.name.replace(/H\d+(\.\d)?/, 'H' + Math.round(o.heightCm));
    o.note = d.note.replace(/fridge front panels? \d+(\.\d)?/, m => m.replace(/\d+(\.\d)?$/, String(r1(frontCm))));
    o.fridgeCustom = true;
  }
  const canReduce = d => !!d.prices && !isResizable(d) && !['endpanel', 'filler', 'usa', 'tallapp'].includes(d.category) && d.kind !== 'fridgepanel';
  const canHood = d => d.category === 'wall';
  // Groove (gola) bases are ordered as the list code with F in front, 82 cm high, at the list price (list p.111).
  const GB = () => catalog && catalog.specialWorks && catalog.specialWorks.grooveBase;
  const grooveBase = d => !!GB() && state.style === 'profiles' && d.mount === 'floor' && !!d.prices && Math.round(d.heightCm) === 79 && d.category !== 'endpanel';
  const codeOf = d => grooveBase(d) ? GB().prefix + d.code : d.code;
  const hCmOf = d => grooveBase(d) ? GB().heightCm : d.heightCm;
  let baseStyle = null;
  function syncBaseHeights() {
    if (!catalog || baseStyle === state.style) return;
    baseStyle = state.style;
    const plinth = (catalog.plinth ? +state.plinthH : catalog.dimensions.plinthCm) / 2.54;
    catalog.items.forEach(d => { if (d.mount === 'floor' && d.prices && Math.round(d.heightCm) === 79 && d.toeIn != null) d.heightIn = hCmOf(d) / 2.54 + plinth; });
  }
  // Special-work surcharges (EUR list): width reduction (+ per drawer box) and preparation for the client's own hood.
  function specialWorks(it, d) {
    const SW = catalog && catalog.specialWorks; if (!SW) return { eur: 0, parts: [] };
    const parts = [];
    if (d.reducedFromCm) {
      const nDr = { drawers2: 2, drawers2b: 2, drawers3: 3, drawers4: 4 }[d.kind] || 0;
      parts.push({ label: `width reduced from ${cmIn(d.reducedFromCm)}`, eur: SW.widthReduction + nDr * SW.drawerReduction });
    }
    if (d.hoodPrep) parts.push({ label: "prepared for the client's hood", eur: SW.clientHood });
    // Every built-in dishwasher gets the height compensator and fixing bracket kit (as on Thelia's orders).
    if (SW.dishwasherKit && /^dishwasher/.test(d.kind)) parts.push({ label: SW.dishwasherKit.map(k => k.name).join(' + '), eur: SW.dishwasherKit.reduce((t, k) => t + k.eur, 0) });
    return { eur: parts.reduce((t, x) => t + x.eur, 0), parts };
  }
  function withOverrides(d, w, h, y, dp) {
    const o = Object.create(d);
    // A cabinet box is never made wider or taller than its list size, only reduced (Elia). Fillers, panels, spaces
    // and shelves are cut to size.
    const box = !!d.prices && !isResizable(d) && d.category !== 'filler' && !d.thick && d.materials !== 'shelf';
    if (box && w != null && +w > d.widthIn + 0.05) w = null;
    if (box && h != null && +h > d.heightIn + 0.05) h = null;
    if (w != null) { o.widthIn = +w; o.widthCm = r1(w * 2.54); }
    if (h != null) { o.heightIn = +h; o.heightCm = r1(h * 2.54); }
    if (y != null && isLiftable(d)) o.bottomIn = +y;
    if (d.materials === 'shelf' && w != null) o.prices = shelfPrices(o.widthCm, d.shelfDeep);
    if (d.thick) {
      if (dp != null) { o.depthCustomCm = +dp; o.depth = String(Math.round(dp)); o.depthIn = dp / 2.54; }
      o.prices = thickPrices(o.widthCm, o.depthCustomCm);
    }
    if (d.panelPriced && (w != null || h != null)) o.prices = [...Array(11).keys()].map(l => panelPrice(o.heightCm, o.widthCm, l));
    return o;
  }
  // Thick shelf / breakfast board: per m2 rate of each finish, 0.4 m2 minimum.
  function thickPrices(lenCm, depCm) {
    const T = catalog && catalog.thickShelves; if (!T) return [];
    return T.rates.map(r => Math.round(Math.max(T.minM2, lenCm * depCm / 10000) * r * 100) / 100);
  }
  // LED strip (SKY_B) recessed in a shelf, panel or wall-unit bottom: length = item width less a small trim, within the list's limits.
  // No lighting under a hood: a wall unit with a hood, or one prepared for the client's own hood, never gets a strip.
  const hasHood = d => d.category === 'wallhood' || !!d.hoodPrep;
  const ledAllowed = d => !!(catalog && catalog.lighting) && !hasHood(d) && (['shelf', 'panel'].includes(d.category) || ['wall', 'hung'].includes(d.mount));
  // Thelia rule: wall units (uppers) are always planned with integrated lighting, unless it is removed on that unit (it.led === false).
  const isUpper = d => d.mount === 'wall' && !!d.prices && !['filler', 'endpanel', 'room'].includes(d.category);
  // Elia: no automatic lighting on a wall unit whose underside is covered by a panel (a custom panel, or the top
  // panel over an appliance niche) that sits right below it and spans at least half its width.
  function bottomCovered(it, d) {
    if (!catalog || !it || !d) return false;
    const a = it.x, b = it.x + d.widthIn, need = d.widthIn / 2;
    const hit = (x0, x1, topIn) => topIn <= d.bottomIn + 0.5 && topIn >= d.bottomIn - 2 && Math.min(b, x1) - Math.max(a, x0) >= need;
    const panels = state.items.filter(o => o.uid !== it.uid && o.wall === it.wall && itemDef(o) && itemDef(o).category === 'panel');
    if (panels.some(o => { const od = itemDef(o); return hit(o.x, o.x + od.widthIn, top(od)); })) return true;
    return nichePanels([it.wall]).some(x => x.kind === 'top' && hit(x.x, x.x + x.wIn, x.y + x.hIn));
  }
  const ledAuto = (it, d) => isUpper(d) && !bottomCovered(it, d);
  const ledOn = (it, d) => !!it && ledAllowed(d) && (it.led === true || (it.led !== false && ledAuto(it, d)));
  function ledInfo(d) {
    const Lg = catalog.lighting;
    const mm = Math.max(Lg.minMm, Math.min(Lg.maxMm, d.widthCm * 10 - Lg.trimMm));
    return { mm, eur: mm / 1000 * Lg.perM, w: mm / 1000 * Lg.wPerM };
  }
  const triadeOf = (it, d) => it && it.tr != null ? Math.max(0, Math.round(+it.tr)) : (d.triade || 0);
  // Power supplies for all strips: the small G supply when it is enough, else H supplies by watts and outputs; one USA cable each.
  function ledPower(n, watts) {
    const Lg = catalog.lighting, [G, H] = Lg.drivers;
    if (!n) return { list: [], eur: 0 };
    const k = n <= G.out && watts <= G.w ? null : Math.max(Math.ceil(watts / H.w), Math.ceil(n / H.out));
    const list = k ? [{ code: H.code, n: k, eur: H.eur }] : [{ code: G.code, n: 1, eur: G.eur }];
    const cnt = list.reduce((t, x) => t + x.n, 0);
    list.push({ code: Lg.cable.code, n: cnt, eur: Lg.cable.eur });
    return { list, eur: list.reduce((t, x) => t + x.n * x.eur, 0), supplies: cnt };
  }
  // Shelf price for a length (cm): per-metre rate of each finish for the depth band, minimum charge 0.5 m.
  function shelfPrices(lenCm, deep) {
    const S = catalog && catalog.shelves; if (!S) return [];
    return S.rates.map(r => Math.round(Math.max(S.minM, lenCm / 100) * r[deep ? 1 : 0] * 100) / 100);
  }
  // Items that do not stand on the floor can be moved up and down; spaces, windows and doors can be resized.
  const isLiftable = d => ['wall', 'window', 'stack', 'hung'].includes(d.mount);
  const isResizable = d => ['space', 'room', 'panel', 'shelf'].includes(d.category);
  const isPanel = d => d && (d.category === 'panel' || d.category === 'shelf'); // free panels may overlap cabinets
  function activeWalls() {
    const lay = LAYOUTS.find(l => l.id === state.layout) || LAYOUTS[0];
    const ws = lay.walls.slice();
    if (state.island.on) ws.push('island');
    return WALL_ORDER.filter(w => ws.includes(w));
  }
  function wallLength(w) {
    if (w === 'w1' || w === 'w4') return state.room.w;
    if (w === 'w2' || w === 'w3') return state.room.d;
    return state.island.len;
  }
  const wallTitle = w => `${WALLS[w].name} (${WALLS[w].side})`;
  const isCabinet = d => d.category !== 'room';
  // Units that get a plinth: everything standing on the floor (base, tall, appliance spaces), on-feet living bases included.
  const isFloorCabinet = d => isCabinet(d) && d.bottomIn === 0 && d.rate !== 'none' && (!d.noPlinth || (d.mount === 'feet' && !!d.prices));
  const top = d => d.bottomIn + d.heightIn;
  const vOverlap = (a, b) => a.bottomIn < top(b) - 0.01 && b.bottomIn < top(a) - 0.01;

  function allowedOn(d, wall) {
    if (wall !== 'island') return true;
    return d.bottomIn === 0 && d.heightIn <= 40 && d.category !== 'room' && d.category !== 'corner' && d.category !== 'space';
  }

  // Footprint of a placed item in room coordinates (x to the right, y down, origin = back-left corner).
  function footprint(it) {
    const d = itemDef(it); const W = state.room.w, D = state.room.d;
    const w = d.widthIn, dep = d.depthIn, x = it.x;
    switch (it.wall) {
      case 'w1': return { x: x, y: 0, w: w, h: dep };
      case 'w2': return { x: 0, y: D - x - w, w: dep, h: w };
      case 'w3': return { x: W - dep, y: x, w: dep, h: w };
      case 'w4': return { x: W - x - w, y: D - dep, w: w, h: dep };
      default: {
        const ix = (W - state.island.len) / 2, iy = D / 2 - ISLAND_DEPTH_IN / 2;
        return { x: ix + x, y: iy, w: w, h: Math.min(dep, ISLAND_DEPTH_IN) };
      }
    }
  }
  // Band along a wall (room coordinates) and the projection back onto the wall's elevation.
  function wallStrip(w) {
    const W = state.room.w, D = state.room.d, s = CORNER_STRIP_IN;
    switch (w) {
      case 'w1': return { x: 0, y: 0, w: W, h: s };
      case 'w2': return { x: 0, y: 0, w: s, h: D };
      case 'w3': return { x: W - s, y: 0, w: s, h: D };
      case 'w4': return { x: 0, y: D - s, w: W, h: s };
      default: return null;
    }
  }
  function projectToWall(w, r) {
    const W = state.room.w, D = state.room.d;
    switch (w) {
      case 'w1': return [r.x, r.x + r.w];
      case 'w2': return [D - (r.y + r.h), D - r.y];
      case 'w3': return [r.y, r.y + r.h];
      case 'w4': return [W - (r.x + r.w), W - r.x];
      default: return null;
    }
  }
  function intersect(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    return (x2 - x > 0.05 && y2 - y > 0.05) ? { x, y, w: x2 - x, h: y2 - y } : null;
  }

  // Corner zones: parts of this wall already taken by cabinets standing on a neighbouring wall.
  function cornerZones(w) {
    const strip = wallStrip(w);
    if (!strip) return [];
    const walls = activeWalls();
    const zones = [];
    state.items.forEach(it => {
      if (it.wall === w || it.wall === 'island' || !walls.includes(it.wall)) return;
      const d = itemDef(it);
      if (!d || !isCabinet(d) || isPanel(d)) return;
      const hit = intersect(footprint(it), strip);
      if (!hit) return;
      const [a, b] = projectToWall(w, hit);
      zones.push({ x: a, w: b - a, bottomIn: d.bottomIn, heightIn: d.heightIn, from: it.wall, uid: it.uid });
    });
    return zones;
  }

  // Everything on wall `w` that a cabinet shaped like `d` may not overlap.
  function blockers(w, d, excludeUid) {
    const list = [];
    if (isPanel(d)) return list;
    state.items.forEach(it => {
      if (it.wall !== w || it.uid === excludeUid) return;
      const o = itemDef(it);
      if (o && !isPanel(o) && vOverlap(o, d)) list.push({ a: it.x, b: it.x + o.widthIn });
    });
    cornerZones(w).forEach(z => { if (z.uid !== excludeUid && vOverlap(z, d)) list.push({ a: z.x, b: z.x + z.w }); });
    return list;
  }
  const collides = (x, wd, list) => list.some(k => x < k.b - 0.05 && k.a < x + wd - 0.05);

  // Snap to nearby edges, then move to the nearest spot that does not overlap anything.
  function placeOnWall(w, d, rawX, excludeUid, snap) {
    const L = wallLength(w), wd = d.widthIn;
    let x = rawX;
    if (snap) {
      const edges = [0, L];
      state.items.forEach(it => {
        if (it.wall !== w || it.uid === excludeUid) return;
        const o = itemDef(it); if (!o) return;
        edges.push(it.x, it.x + o.widthIn);
      });
      cornerZones(w).forEach(z => { if (z.uid !== excludeUid) edges.push(z.x, z.x + z.w); });
      let best = null;
      edges.forEach(e => {
        [[e, Math.abs(rawX - e)], [e - wd, Math.abs(rawX + wd - e)]].forEach(([cx, dist]) => {
          if (dist <= SNAP_IN && (!best || dist < best.dist)) best = { x: cx, dist };
        });
      });
      if (best) x = best.x;
    }
    const list = blockers(w, d, excludeUid);
    const cands = [x];
    list.forEach(k => { cands.push(k.b, k.a - wd); });
    cands.push(0, L - wd);
    const ok = cands.filter(c => c >= -0.01 && !collides(c, wd, list));
    const inside = ok.filter(c => c + wd <= L + 0.05);
    const pool = inside.length ? inside : ok;
    if (!pool.length) return null;
    pool.sort((p, q) => Math.abs(p - x) - Math.abs(q - x));
    return { x: Math.max(0, r1(pool[0])), fits: pool[0] + wd <= L + 0.05 };
  }

  // Where a click-to-add cabinet goes: right after the last cabinet in its row.
  function appendPosition(w, d) {
    const list = blockers(w, d, null);
    const end = list.reduce((m, k) => Math.max(m, k.b), 0);
    const p = placeOnWall(w, d, end, null, false);
    if (p && p.fits) return p;
    return placeOnWall(w, d, 0, null, false);
  }

  // ---------------------------------------------------------------- pricing
  function pricingTable() {
    if (!kitchenReady) return null;
    return state.style === 'profiles' ? pricingProfiles : pricingHandles; // from data/kitchen.json
  }
  function levelOf(it) { return (it && it.level !== undefined && it.level !== null && it.level !== '') ? +it.level : +state.level; }
  // Items priced by material (sideboards) pick a material instead of a finish level; it.level holds the material index.
  const hasOwn = it => it && it.level !== undefined && it.level !== null && it.level !== '';
  // Material-priced items (end panels, sideboards): the user picks a finish family (with its price list level),
  // which points at one of the item's material columns.
  function famsFor(d) {
    const F = (catalog && catalog.finishFamilies) || [];
    return F.filter(f => f.cols[d.materials] !== undefined && f.cols[d.materials] < d.prices.length);
  }
  function famOf(it, d) {
    const fams = famsFor(d); if (!fams.length) return null;
    const own = it && it.finish && fams.find(f => f.id === it.finish);
    if (own) return own;
    const ovc = colorBy(state.color), ovf = ovc && fams.find(f => f.id === ovc.f);
    if (ovf) return ovf;
    const lv = +state.level;
    return fams.find(f => f.pl === lv) || fams.filter(f => f.pl !== null && f.pl <= lv).pop() || fams[0];
  }
  const famLabel = f => f ? f.name : '';
  // Door colors by name (finishColors in kitchen-test.json): each color belongs to a finish family,
  // and the family gives the price list level (cabinets) or the material column (end panels, sideboards, shelves).
  const FCOLORS = () => (catalog && catalog.finishColors) || [];
  const famById = id => ((catalog && catalog.finishFamilies) || []).find(f => f.id === id);
  const colorBy = k => k ? FCOLORS().find(c => c.k === k) : null;
  const colorName = c => c ? `${c.c ? c.c + ' ' : ''}${c.n} (${c.g})` : '';
  const firstColorOf = famId => FCOLORS().find(c => c.f === famId);
  const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // Search by code, color name, finish or category; every word must match. The current choice always stays listed.
  function colorMatches(c, q) {
    const words = fold(q).split(/\s+/).filter(Boolean); if (!words.length) return true;
    const hay = fold(`${c.c} ${c.n} ${c.g} ${c.cat} ${c.it || ""}`);
    return words.every(w => hay.includes(w));
  }
  function colorOptions(sel, famIds, q) {
    let html = '', cat = null;
    for (const c of FCOLORS()) {
      if (famIds && !famIds.includes(c.f)) continue;
      if (q && c.k !== sel && !colorMatches(c, q)) continue;
      if (c.cat !== cat) { if (cat !== null) html += '</optgroup>'; cat = c.cat; html += `<optgroup label="${esc(cat)}">`; }
      html += `<option value="${esc(c.k)}" data-sw="${esc(c.c)}" data-q="${esc(fold(`${c.c} ${c.n} ${c.g} ${c.cat} ${c.it || ''}`))}" ${c.k === sel ? 'selected' : ''}>${esc(c.g)}: ${c.c ? esc(c.c) + ' ' : ''}${esc(c.n)}</option>`;
    }
    return html + (cat !== null ? '</optgroup>' : '');
  }
  // The color shown for an item (null when only a price list level or family is known).
  function colorOfItem(it, d) {
    if (d && d.matLabels) {
      const f = famOf(it, d); if (!f) return null;
      const own = colorBy(it && it.color); if (own && own.f === f.id) return own;
      const ov = colorBy(state.color); if (ov && ov.f === f.id) return ov;
      return null;
    }
    if (hasOwn(it)) return colorBy(it.color);
    return colorBy(state.color);
  }
  function priceIndex(it, d) {
    if (d && d.matLabels) { const f = famOf(it, d); return f ? f.cols[d.materials] : (hasOwn(it) ? Math.min(+it.level, d.prices.length - 1) : 0); }
    return levelOf(it);
  }
  // Catalog (EUR) price of one cabinet.
  function itemEuro(d, wall, level) {
    if (!d.prices) return 0;
    return d.prices[level] || 0; // Novacucina list price for this finish level (EUR)
  }
  function multipliers() {
    const dealer = state.dealer;
    const big = (typeof dealerMultipliersNovacucina !== 'undefined' && dealerMultipliersNovacucina) || {};
    const small = (typeof smallerMultipliersNovacucina !== 'undefined' && smallerMultipliersNovacucina) || {};
    // Catalog price: the € list converted to dollars (× 1.17, Thelia's EUR→USD coefficient).
    // The sale-group multipliers already include the 1.17 (e.g. retail 2.34 = 2 × 1.17).
    if (dealer === 'none') return { cab: RATE.usd, small: RATE.usd, sym: '$' };
    return { cab: big[dealer] ?? 1, small: small[dealer] ?? 1, sym: '$' };
  }
  // A list (EUR) amount as shown to the user: sale group (in dollars) and extra discount applied.
  const px = eur => money(eur * multipliers().cab * discountFactor(), multipliers().sym);
  const discountFactor = () => 1 - Math.min(100, Math.max(0, +state.discount || 0)) / 100;

  // Fronts that take a handle, as front widths in cm (an estimate from the cabinet type).
  function frontsOf(d) {
    const w = d.widthCm, half = w / 2;
    const n = (k, ww) => Array(k).fill(ww);
    switch (d.kind) {
      case 'door1': case 'tall1': case 'wdoor1': case 'wlift': case 'stack': case 'hood': case 'hoodlift': case 'dishwasher': case 'pantry': case 'fridgecol1': case 'ovenbase': case 'pullout': return [w];
      case 'door2': case 'sink': case 'wdoor2': case 'hood2': case 'tall2w': return w >= 60 ? n(2, half) : [w];
      case 'drawers2': case 'drawers2b': case 'dishwasher2': case 'wlift2': case 'tall2': case 'fridgecol': case 'ovencol1': case 'ovenmicro1': return n(2, w);
      case 'drawers3': case 'tall4': case 'ovencol': case 'cooktop': return n(3, w);
      case 'drawers4': return n(4, w);
      case 'corner': return [w > 120 ? 60 : 45];
      case 'lcorner': return n(2, 45);
      case 'corner-tall': case 'ovencorner': return n(2, 60);
      case 'fridgepanel': return w > 91.5 ? [half, half, w] : [w, w];
      default: return [];
    }
  }
  const isTallUnit = d => ['tall', 'tallapp', 'tallcorner'].includes(d.category) || (d.mount === 'floor' && d.heightCm >= 139);
  // A cabinet can carry its own handle (it.handle = model id, '-' = no handle; it.handleFin = finish index).
  const ownHandle = it => !!(it && it.handle);
  const handleModel = it => ownHandle(it) ? (it.handle === '-' ? null : catalog.handles.models.find(m => m.id === it.handle) || null)
    : catalog.handles.models.find(m => m.id === state.handle) || null;
  const handleFinOf = it => ownHandle(it) ? +(it.handleFin || 0) : +state.handleFin;
  const needHandle = it => !!(catalog && catalog.handles && state.style === 'handles' && !(ownHandle(it) ? true : handleModel()));
  // Price of one handle for a front. Tall-only handles are priced by door height and only on tall units (null = not priced).
  function handlePrice(frontCm, d, it) {
    const H = handleModel(it), fin = handleFinOf(it);
    if (H.pushPull) return /^drawers/.test(d.kind) ? H.pushPull.drawer : /lift/.test(d.kind) ? H.pushPull.lift : H.pushPull.door;
    if (H.tallOnly && !(d && isTallUnit(d))) return null;
    if (H.tallTable && d && isTallUnit(d) && d.heightCm >= (H.tallMinCm || 199)) {
      const r = H.tallTable.find(x => x[0] >= d.heightCm * 10 - 1) || H.tallTable[H.tallTable.length - 1];
      return r[1][Math.min(fin, r[1].length - 1)] || 0;
    }
    const mm = H.tallOnly ? d.heightCm * 10 : frontCm * 10;
    const row = H.table.find(r => r[0] >= mm - 1) || H.table[H.table.length - 1];
    return row[1][Math.min(fin, row[1].length - 1)] || 0;
  }
  // General 22 mm panel (list pp.408-409), priced by height and width band at a price list level.
  function panelPrice(hCm, wCm, lvl) {
    const P = catalog && catalog.panels; if (!P) return 0;
    const b = P.bands.find(x => hCm <= x.h[1] + 0.05) || P.bands[P.bands.length - 1];
    const r = b.w.find(x => wCm <= x[0][1] + 0.05) || b.w[b.w.length - 1];
    return r[1][Math.min(10, Math.max(0, lvl))] || 0;
  }
  // Panels the 22 mm front/side table can't cover (wider than its widest band, or taller than its top band)
  // are priced as a Smart panel (ZPL, per m2 by finish family, list pp. 547-556).
  function needsSmart(d) {
    const P = catalog && catalog.panels, S = catalog && catalog.smartPanels;
    if (!P || !S || d.category !== 'panel') return false;
    return !!panelTooWide(d) || d.heightCm > P.bands[P.bands.length - 1].h[1] + 0.05;
  }
  // A panel takes the dearer of the two tables when both apply; only the Smart panel when the table can't cover it.
  function usesSmart(d, it) {
    if (needsSmart(d)) return true;
    if (d.category !== 'panel' || !(catalog && catalog.smartPanels)) return false;
    const sm = smartInfo(d, it);
    return !!sm && sm.eur > itemEuro(d, it.wall, priceIndex(it, d));
  }
  function smartInfo(d, it) {
    const S = catalog.smartPanels;
    const c = hasOwn(it) ? colorBy(it.color) : colorBy(state.color);
    let fid = c && c.f;
    if (!fid || !S.rates[fid]) { const lv = levelOf(it); const f = ((catalog.finishFamilies) || []).find(f => f.pl === lv && S.rates[f.id]); fid = f && f.id; }
    const r = fid && S.rates[fid]; if (!r) return null;
    const m2 = Math.max(S.minM2, d.widthCm * d.heightCm / 10000);
    const long = Math.max(d.widthCm, d.heightCm) * 10, short = Math.min(d.widthCm, d.heightCm) * 10;
    return { fam: famById(fid), rate: r[0], m2, eur: m2 * r[0], tooBig: long > S.maxLongMm + 0.5 || short > r[1] + 0.5, maxLong: S.maxLongMm, maxShort: r[1] };
  }
  function panelTooWide(d) {
    const P = catalog && catalog.panels; if (!P) return 0;
    const b = P.bands.find(x => d.heightCm <= x.h[1] + 0.05) || P.bands[P.bands.length - 1];
    const max = b.w[b.w.length - 1][0][1];
    return d.widthCm > max + 0.05 ? max : 0;
  }
  // Exposed cabinet sides: the end of a run, or a side that a neighbour only partly covers (a tall unit next to a base
  // or wall unit). A side against the room wall or fully covered by a neighbour is not exposed.
  const SIDE_PANEL_COLOR = '#1f8a9c'; // finished side panels: teal on the drawings, so they stand out from cabinets and selection
  const NO_SIDE_PANEL = ['room', 'filler', 'endpanel', 'sideboard', 'living', 'space', 'panel', 'shelf'];
  // Catalog filler (2-15 cm, priced as one) that matches a cabinet's height, mount and depth.
  function wallFiller(d) {
    if (!catalog) return null;
    const mount = d.mount === 'wall' ? 'wall' : 'floor';
    if (!['floor', 'wall'].includes(d.mount) || d.mount === 'floor' && !d.toeIn) return null;
    const c = catalog.items.filter(f => f.category === 'filler' && f.widthCm === 5 && f.mount === mount && Math.abs(f.heightCm - d.heightCm) < 0.6 && f.prices);
    return c.find(f => f.depth === d.depth && !/^RW/.test(f.id)) || c.find(f => !/^RW/.test(f.id)) || null;
  }
  function exposedSides(walls) {
    const out = [];
    walls.forEach(w => {
      const items = state.items.filter(it => it.wall === w && itemDef(it));
      const L = wallLength(w);
      const niches = catalog.specialWorks && catalog.specialWorks.nicheDepthCm ? items.filter(it => itemDef(it).kind === 'applspace').map(it => ({ a: it.x, b: it.x + itemDef(it).widthIn })) : [];
      const others = items.filter(it => itemDef(it).category !== 'room' && !isPanel(itemDef(it))).map(it => { const o = itemDef(it); return { a: it.x, b: it.x + o.widthIn, lo: o.bottomIn, hi: top(o), uid: it.uid }; })
        .concat(cornerZones(w).map(z => ({ a: z.x, b: z.x + z.w, lo: z.bottomIn, hi: z.bottomIn + z.heightIn, uid: z.uid })));
      items.forEach(it => {
        const d = itemDef(it);
        if (!d.prices || NO_SIDE_PANEL.includes(d.category) || d.matLabels) return;
        const lo = d.bottomIn, hi = top(d), a = it.x, b = it.x + d.widthIn;
        const covered = edge => others.some(o => o.uid !== it.uid && Math.abs((edge === 'L' ? o.b : o.a) - (edge === 'L' ? a : b)) < 0.6 && o.lo <= lo + 0.8 && o.hi >= hi - 0.8);
        ['L', 'R'].forEach(side => {
          // Per-cabinet choice (Selected box): it.sp.L / it.sp.R === true adds a finished side panel, false removes it.
          const pref = it.sp && it.sp[side];
          if (pref === false) return;
          if (covered(side) || niches.some(n => Math.abs((side === 'L' ? n.b : n.a) - (side === 'L' ? a : b)) < 0.6)) { // the niche's Smart panel covers it
            if (pref !== true) return;
            // Added by hand on a covered side: a finished side panel between the two units.
            const SW = catalog.specialWorks, floor = d.bottomIn === 0 && d.toeIn != null && !!catalog.smartPanels && !!SW;
            out.push(floor ? { it, d, side, manual: true, smart: true, hCm: Math.round(d.heightIn * 2.54), dCm: Math.round(d.depthIn * 2.54) + (SW.endPanelExtraDepthCm || 0) }
              : { it, d, side, manual: true, hCm: d.heightCm, dCm: Math.round(d.depthIn * 2.54) });
            return;
          }
          // Against a side wall: a side panel there too, so doors and drawers clear the wall.
          // At a wall, or within 15 cm of it: the filler (2-15 cm, one price) closes the gap.
          const gapIn = side === 'L' ? a : L - b;
          const inGap = others.some(o => o.uid !== it.uid && o.lo < hi - 0.8 && o.hi > lo + 0.8 && (side === 'L' ? o.b <= a + 0.05 && o.b > 0.05 : o.a >= b - 0.05 && o.a < L - 0.05));
          const atWall = w !== 'island' && gapIn < 15 / 2.54 + 0.05 && !inGap;
          // Against a wall: a 2 cm filler (with its side panel), as on Thelia's orders (LRB82 / MRBM2).
          const fl = atWall ? wallFiller(d) : null;
          if (fl) { out.push({ it, d, side, atWall, filler: fl, gapIn: Math.max(0, gapIn), hCm: d.heightCm, dCm: Math.round(d.depthIn * 2.54) }); return; }
          // Floor units: a 22 mm Smart panel down to the floor (over the plinth), a little deeper than the cabinet.
          const SW = catalog.specialWorks, floor = d.bottomIn === 0 && d.toeIn != null && !!catalog.smartPanels && !!SW;
          if (floor) out.push({ it, d, side, atWall, smart: true, hCm: Math.round(d.heightIn * 2.54), dCm: Math.round(d.depthIn * 2.54) + (SW.endPanelExtraDepthCm || 0) });
          else out.push({ it, d, side, atWall, hCm: d.heightCm, dCm: Math.round(d.depthIn * 2.54) });
        });
      });
    });
    return out;
  }
  // Washer/dryer niche (as on estimate 2026/00440): a full-height 22 mm Smart panel on each open side, deeper than the
  // cabinets, and a Smart top panel over the appliances. Side panels run up to the highest unit over or beside the niche.
  function nichePanels(walls) {
    const SW = catalog && catalog.specialWorks, out = [];
    if (!SW || !SW.nicheDepthCm || !catalog.smartPanels) return out;
    const dCm = SW.nicheDepthCm, t = 2.2 / 2.54;
    walls.forEach(w => {
      const items = state.items.filter(it => it.wall === w && itemDef(it));
      const L = wallLength(w);
      items.forEach(it => {
        const d = itemDef(it); if (d.kind !== 'applspace') return;
        const a = it.x, b = it.x + d.widthIn;
        let hi = top(d);
        items.forEach(o => {
          if (o.uid === it.uid) return; const od = itemDef(o); if (od.category === 'room') return;
          const oa = o.x, ob = o.x + od.widthIn;
          if ((oa < b - 0.5 && ob > a + 0.5) || Math.abs(ob - a) < 0.6 || Math.abs(oa - b) < 0.6) hi = Math.max(hi, top(od));
        });
        const hCm = Math.round(hi * 2.54);
        // Per-gap choice (Selected box): it.np.L / .R / .T === true adds that panel, false removes it.
        const np = it.np || {};
        [['L', a], ['R', L - b]].forEach(([side, gap]) => {
          const auto = !(w !== 'island' && gap < 15 / 2.54 + 0.05); // not against the room wall
          if (np[side] === false || (!auto && np[side] !== true)) return;
          out.push({ it, d, side, kind: 'side', manual: !auto, x: side === 'L' ? a : b - t, y: 0, wIn: t, hIn: hi, wCm: dCm, hCm });
        });
        if (np.T !== false) out.push({ it, d, kind: 'top', x: a, y: top(d), wIn: d.widthIn, hIn: t, wCm: Math.round(d.widthCm), hCm: dCm });
      });
    });
    return out;
  }
  function computeTotals() {
    const walls = activeWalls();
    const placed = state.items.filter(it => walls.includes(it.wall) && itemDef(it));
    const dims = catalog ? catalog.dimensions : { countertopDepthIn: 25.6, islandBackPanelHeightIn: 30 };
    let cabinets = 0, floorInches = 0, counterRun = 0, splashRun = 0, islandRun = 0;
    const lin = { base: 0, wall: 0, tall: 0, stack: 0 };
    const lines = [];
    let ledEur = 0, ledN = 0, ledW = 0, ledMm = 0;
    placed.forEach(it => {
      const d = itemDef(it);
      const sm = usesSmart(d, it) ? smartInfo(d, it) : null;
      const tr = d.thick && catalog.thickShelves ? triadeOf(it, d) : 0;
      const sw = specialWorks(it, d);
      const eur = (sm ? sm.eur : itemEuro(d, it.wall, priceIndex(it, d))) + tr * (tr ? catalog.thickShelves.triade : 0) + sw.eur;
      cabinets += eur;
      let led = null;
      if (ledOn(it, d)) { led = ledInfo(d); ledEur += led.eur; ledN++; ledW += led.w; ledMm += led.mm; }
      if (isFloorCabinet(d)) floorInches += d.widthIn;
      if (d.countertop) { counterRun += d.widthIn; if (it.wall !== 'island') splashRun += d.widthIn; }
      if (it.wall === 'island' && isCabinet(d)) islandRun += d.widthIn;
      if (isCabinet(d)) {
        const k = ['tall', 'tallapp', 'tallcorner'].includes(d.category) ? 'tall' : d.category === 'wallhood' ? 'wall' : d.category === 'wall' ? 'wall' : d.category === 'stack' ? 'stack' : (d.bottomIn === 0 ? 'base' : null);
        if (k) lin[k] += d.widthIn;
      }
      lines.push({ it, d, eur, led, tr, sw });
    });
    const t = pricingTable();
    const lvl = +state.level;
    // Plinth: Novacucina list price per metre of front plinth (finish x height) + 1 magnetic hook per metre.
    // Falls back to the Kitchen tab's toe-kick rate when the catalog has no plinth table.
    const P = catalog && catalog.plinth;
    const plinthM = Math.ceil(floorInches * 2.54 / 10) / 10;
    const toeKick = P
      ? (floorInches > 0 ? plinthM * ((P.perMetre[String(state.plinthH)] || [])[+state.plinthFin] || 0) + Math.ceil(plinthM) * P.hook : 0)
      : (kitchenReady ? Math.ceil(floorInches * 1.2) * toekickPrice : 0);
    // Plinth corner connection pieces where floor runs on two walls meet.
    const PC = catalog && catalog.specialWorks && catalog.specialWorks.plinthCorner;
    const hasFloor = w => placed.some(it => it.wall === w && isFloorCabinet(itemDef(it)));
    const plinthCorners = PC && floorInches > 0 ? [['w1', 'w2'], ['w1', 'w3'], ['w4', 'w2'], ['w4', 'w3']].filter(([a, b]) => walls.includes(a) && walls.includes(b) && hasFloor(a) && hasFloor(b)).length : 0;
    const plinthCornerEur = plinthCorners * (PC ? PC.eur : 0);
    const HG = catalog && catalog.handles;
    let profiles = 0, handles = 0, wallDeduct = 0, fronts = 0, unpricedFronts = 0, grooveM = { top: 0, mid: 0 };
    const handleIds = new Set();
    if (HG) {
      placed.forEach(it => {
        const d = itemDef(it); if (!d.prices) return;
        // Handle kitchens, or a cabinet given its own handle in a groove kitchen.
        if (state.style === 'handles' || (ownHandle(it) && it.handle !== '-')) {
          const H = handleModel(it); if (!H) return;
          const fw = frontsOf(d);
          const ln = lines.find(l => l.it === it);
          fw.forEach(w => { const p = handlePrice(w, d, it); if (p === null) unpricedFronts++; else { fronts++; handles += p; handleIds.add(H.id); if (ln) { ln.hEur = (ln.hEur || 0) + p; ln.hN = (ln.hN || 0) + 1; ln.hId = H.id; } } });
          if (d.mount === 'wall' && ['wall', 'wallhood', 'usa'].includes(d.category)) wallDeduct += HG.wallGrooveDeduct[String(Math.round(d.widthCm))] || 0;
        } else if (d.countertop) {
          grooveM.top += d.widthCm / 100;
          const n = frontsOf(d).length;
          if (/^drawers/.test(d.kind) && n > 1) grooveM.mid += (n - 1) * d.widthCm / 100;
        }
      });
      if (state.style !== 'handles') {
        const G = HG.grooves[state.grooveType] || HG.grooves.classic, fi = +state.grooveFin;
        const metres = m => m > 0 ? Math.max(2, Math.ceil(m * 10) / 10) : 0; // list: minimum billable 2 m
        grooveM.top = metres(grooveM.top); grooveM.mid = metres(grooveM.mid);
        profiles = grooveM.top * G.top[fi] + grooveM.mid * G.mid[fi] + (grooveM.top ? G.caps[fi] : 0);
      }
    } else profiles = kitchenReady && state.style === 'profiles' ? Math.ceil(floorInches * 1.2) * profilePrice : 0;
    const islandPanel = kitchenReady && islandRun > 0 ? islandRun * dims.islandBackPanelHeightIn * (fridgePanels[lvl] || 0) : 0;
    const counterSq = counterRun * dims.countertopDepthIn;
    const splashSq = splashRun * (+state.splashH || 0);
    // Worktops at the Novacucina list price of the chosen colour (price group) and edge.
    const cw = wtColor(state.counter), cr = topRow(cw), counterM = counterRun * 0.0254;
    const counterPieces = walls.filter(w => placed.some(it => it.wall === w && itemDef(it).countertop)).length;
    const counter = counterEuro(cw, cr, counterM, counterPieces);
    const sw2 = wtColor(state.splash), splashM = splashRun * 0.0254, splashMm = (+state.splashH || 0) * 25.4, sr = splashRow(sw2, splashMm);
    const splash = splashEuro(sw2, sr, splashM, splashMm);

    const sides = catalog && catalog.panels ? exposedSides(walls) : [];
    sides.forEach(x => {
      if (x.filler) { x.eur = x.filler.prices[Math.min(priceIndex(x.it, x.d), x.filler.prices.length - 1)] || 0; return; }
      if (x.smart) { const sm = smartInfo({ widthCm: x.dCm, heightCm: x.hCm }, x.it); if (sm) { x.eur = sm.eur; return; } x.smart = false; }
      x.eur = panelPrice(x.hCm, x.dCm, levelOf(x.it));
    });
    const niche = catalog ? nichePanels(walls) : [];
    niche.forEach(x => { const sm = smartInfo({ widthCm: x.wCm, heightCm: x.hCm }, x.it); x.eur = sm ? sm.eur : 0; });
    const nicheEur = niche.reduce((t, x) => t + x.eur, 0);
    const sidePanels = sides.reduce((t, x) => t + x.eur, 0) + nicheEur;
    const power = catalog && catalog.lighting ? ledPower(ledN, ledW) : { list: [], eur: 0 };
    const lighting = ledEur + power.eur;
    const cabinetEUR = cabinets + toeKick + plinthCornerEur + profiles + handles - wallDeduct + islandPanel + sidePanels + lighting;
    const surfaceEUR = counter + splash;
    const m = multipliers(), f = discountFactor();
    // Exact list pricing: no customization range (unlike the Kitchen tab's per-inch estimate).
    const cabLow = cabinetEUR * m.cab * f, cabHigh = cabLow;
    const surface = surfaceEUR * m.small * f;
    const dutyFactor = 0.5 * 0.95 * RATE.duty * RATE.usd; // same formula as the Kitchen tab
    const dutyLow = (cabinetEUR + surfaceEUR) * dutyFactor;
    const dutyHigh = dutyLow;
    const inEuro = state.dealer === 'none';
    return {
      ready: !!t, lines, lin, floorInches, plinthM, counterSq, splashSq, islandRun, top: { w: cw, r: cr, m: counterM, pieces: counterPieces }, sp: { w: sw2, r: sr, m: splashM, mm: splashMm },
      plinthCorners, niche, nicheEur, euro: { cabinets, toeKick, plinthCornerEur, profiles, handles, wallDeduct, islandPanel, sidePanels, counter, splash, ledEur, power: power.eur }, led: { n: ledN, mm: ledMm, w: ledW, power }, sides, fronts, unpricedFronts, grooveM, handleIds: [...handleIds],
      m, f, cabLow, cabHigh, surface, dutyLow, dutyHigh, inEuro,
      totalLow: cabLow + surface + (inEuro ? 0 : dutyLow),
      totalHigh: cabHigh + surface + (inEuro ? 0 : dutyHigh),
      unit: eur => eur * m.cab * f, // shown per line, before the customization range
    };
  }

  // ---------------------------------------------------------------- drawing (elevation)
  const COLORS = {
    front: '#f3eee6', frontStroke: '#5b4d43', carcass: '#d9d1c6', toe: '#3b3430', appliance: '#c8ccd2',
    applianceDark: '#59606a', glass: '#cfe6f3', select: '#E1B12C', bad: '#c0392b',
  };
  const COUNTER_NONE = '#d7d2ca';
  // ---------------------------------------------------------------- worktops (Novacucina 2026 list pp. 471-544)
  // catalog.worktops: one entry per material, with its colours (code, name, price group), countertop rows
  // (edge + thickness, price per running metre for tops up to 64 cm deep, or per m2) and backsplash rows.
  const WT = () => (catalog && catalog.worktops) || [];
  const wtKey = (m, c) => `${m.id}:${c.c}:${c.g}`;
  function wtColor(k) {
    if (!k || k === 'none') return null;
    const [id, code, g] = String(k).split(':');
    const m = WT().find(x => x.id === id); if (!m) return null;
    const c = m.colors.find(x => x.c === code && x.g === g); if (!c) return null;
    return { m, c, gi: Math.max(0, m.cols.indexOf(c.g)) };
  }
  const EDGE_NAMES = { BD: 'Straight edge', BMT: 'Half-round edge', BB: 'Bevelled edge', BSG: 'Drip-stop edge', K01S: 'K01S profile', K01D: 'K01D profile', K01I: 'K01I profile', K02: 'K02 profile', K03: 'K03 profile' };
  const edgeId = r => r.e + r.th;
  const edgeLabel = r => `${EDGE_NAMES[r.e] || r.e}, ${r.th} mm (${Math.round(r.th / 25.4 * 100) / 100}")`;
  // Countertop rows a colour can have: priced in its group and not marked unavailable for it.
  const topRows = w => w ? w.m.tops.filter(r => r.p[w.gi] != null && !(w.c.no || []).includes(edgeId(r))) : [];
  function topRow(w) {
    const rows = topRows(w); if (!rows.length) return null;
    return rows.find(r => edgeId(r) === state.counterEdge) || rows.find(r => edgeId(r) === 'BD20') || rows.find(r => r.e === 'BD') || rows[0];
  }
  const TOP_DEPTH_M = 0.64; // standard top on 57/61 cm cabinets (list p. 473)
  // List (EUR) price of a countertop run: per running metre, or per m2 for glass (0.5 m2 minimum per piece),
  // plus any fixed charge per piece (stainless 10/10).
  function counterEuro(w, r, metres, pieces) {
    if (!w || !r || !(metres > 0)) return 0;
    const rate = r.p[w.gi] || 0;
    const base = w.m.topUnit === 'm2' ? Math.max(metres * TOP_DEPTH_M, (w.m.minM2 || 0) * pieces) * rate : metres * rate;
    return base + (r.fix || 0) * pieces;
  }
  // Backsplash: per running metre by height band (laminate, Fenix) or per m2 (stone, porcelain, steel, glass).
  // Takes the cheapest row that covers the height, preferring the countertop's thickness for per-m2 materials.
  function splashRow(w, hMm) {
    if (!w || !w.m.splash) return null;
    const S = w.m.splash, ok = S.rows.filter(r => r.p[w.gi] != null);
    if (!ok.length) return null;
    if (S.unit === 'm2') {
      const tr = state.counter === state.splash ? topRow(w) : null;
      return (tr && ok.find(r => r.th === tr.th)) || ok.slice().sort((a, b) => a.p[w.gi] - b.p[w.gi])[0];
    }
    const fit = ok.filter(r => r.h >= hMm - 0.5).sort((a, b) => a.p[w.gi] - b.p[w.gi]);
    return fit[0] || ok.slice().sort((a, b) => b.h - a.h)[0];
  }
  function splashEuro(w, r, metres, hMm) {
    if (!w || !r || !(metres > 0) || !(hMm > 0)) return 0;
    const rate = r.p[w.gi] || 0;
    if (w.m.splash.unit === 'm2') return metres * hMm / 1000 * rate;
    return metres * rate * (r.h && hMm > r.h + 0.5 ? Math.ceil(hMm / r.h) : 1);
  }
  // Worktop colour dropdown, grouped like the door colours (by material family).
  function worktopOptions(sel, splashOnly) {
    let html = '<option value="none">Not included</option>', cat = null;
    WT().forEach(m => {
      if (splashOnly && !m.splash) return;
      m.colors.forEach(c => {
        if (m.cat !== cat) { if (cat !== null) html += '</optgroup>'; cat = m.cat; html += `<optgroup label="${esc(cat)}">`; }
        const k = wtKey(m, c);
        const q = fold(`${c.c} ${c.n} ${m.name} ${m.cat}`);
        html += `<option value="${esc(k)}" data-img="assets/tops/${esc(c.img)}" data-q="${esc(q)}" ${k === sel ? 'selected' : ''}>${esc(m.name)}: ${esc(c.c.startsWith('INOX') ? '' : c.c + ' ')}${esc(c.n)}</option>`;
      });
    });
    return html + (cat !== null ? '</optgroup>' : '');
  }
  function fillWorktopUI() {
    if (!WT().length) return;
    if (state.counter !== 'none' && !wtColor(state.counter)) state.counter = 'none';  // older plans used generic materials
    if (state.splash !== 'none' && !wtColor(state.splash)) state.splash = 'none';
    const cs = $('kt-counter'), ss = $('kt-splash');
    cs.innerHTML = worktopOptions(state.counter, false); cs.value = state.counter;
    ss.innerHTML = worktopOptions(state.splash, true); ss.value = state.splash;
    colorPicker(cs); colorPicker(ss);
    showWorktopInfo();
  }
  // Worktops use the Kitchen tab's countertop (smaller) sale-group multipliers.
  const pxs = eur => money(eur * multipliers().small * discountFactor(), multipliers().sym);
  const perFt = eurPerM => `${pxs(eurPerM * 0.3048)}/ft`;
  function showWorktopInfo() {
    const w = wtColor(state.counter), er = $('kt-counter-edge'), row = $('kt-counter-edge-row');
    if (!w) { $('kt-counter-info').textContent = ''; row.style.display = 'none'; }
    else {
      const r = topRow(w), rows = topRows(w);
      er.innerHTML = rows.map(x => {
        const rate = w.m.topUnit === 'm2' ? x.p[w.gi] * TOP_DEPTH_M : x.p[w.gi];
        return `<option value="${edgeId(x)}" ${x === r ? 'selected' : ''}>${esc(edgeLabel(x))} · ${perFt(rate)}${x.fix ? ` + ${pxs(x.fix)} per piece` : ''}</option>`;
      }).join('');
      row.style.display = rows.length ? '' : 'none';
      $('kt-counter-info').textContent = `${w.m.name} · price group ${w.c.g} · list p. ${w.m.page}${r ? ` · ${r.code}` : ''}. Priced per running foot for tops up to ${cmIn(64)} deep${w.m.topUnit === 'm2' ? ' (glass: per m², 0.5 m² minimum per piece)' : ''}.`;
    }
    const s = wtColor(state.splash), hMm = (+state.splashH || 0) * 25.4;
    $('kt-splash-h-row').style.display = s ? '' : 'none';
    if (!s) { $('kt-splash-info').textContent = ''; return; }
    const sr = splashRow(s, hMm);
    $('kt-splash-info').textContent = sr ? `${s.m.name} · price group ${s.c.g} · list p. ${s.m.page} · ${sr.code}, ${sr.th} mm, ${s.m.splash.unit === 'm2' ? `${pxs(sr.p[s.gi])}/m² (${pxs(sr.p[s.gi] * 0.092903)}/sq ft)` : `up to ${cmIn(sr.h / 10)} high, ${perFt(sr.p[s.gi])}`}.` : '';
  }

  // Returns SVG markup for one cabinet. Coordinates: x, y in inches with y measured up from the floor;
  // Y() converts to SVG space.
  function cabinetSVG(d, x, Y, opts) {
    const b = d.bottomIn, w = d.widthIn, h = d.heightIn;
    const k = d.kind, style = state.style;
    const toe = d.toeIn || 0;
    const s = [];
    const rect = (rx, ry, rw, rh, fill, extra) =>
      s.push(`<rect x="${rx}" y="${Y(ry + rh)}" width="${Math.max(0, rw)}" height="${Math.max(0, rh)}" fill="${fill}" ${extra || ''}/>`);
    const line = (x1, y1, x2, y2, col, sw) => s.push(`<line x1="${x1}" y1="${Y(y1)}" x2="${x2}" y2="${Y(y2)}" stroke="${col || COLORS.frontStroke}" stroke-width="${sw || 0.35}"/>`);
    const fy = b + toe, fh = h - toe; // front area
    const g = 0.25;                    // gap between fronts
    const handle = (cx, cy, vertical) => {
      if (style === 'profiles') return;
      if (vertical) rect(cx - 0.35, cy - 2.5, 0.7, 5, '#7a6b5f', 'rx="0.3"');
      else rect(cx - 2.5, cy - 0.35, 5, 0.7, '#7a6b5f', 'rx="0.3"');
    };
    const front = (fx, fyy, fw, fhh) => {
      rect(fx + g, fyy + g, fw - 2 * g, fhh - 2 * g, COLORS.front, `stroke="${COLORS.frontStroke}" stroke-width="0.3"`);
      if (style === 'profiles') line(fx + g, fyy + fhh - 1.2, fx + fw - g, fyy + fhh - 1.2, '#9b8b7e', 0.5);
    };
    const doorRow = (fx, fyy, fw, fhh, n, handleAtTop) => {
      const dw = fw / n;
      for (let i = 0; i < n; i++) {
        front(fx + i * dw, fyy, dw, fhh);
        const hx = n === 1 ? fx + dw - 2 : (i === 0 ? fx + dw - 2 : fx + i * dw + 2);
        handle(hx, handleAtTop ? fyy + fhh - 4 : fyy + 4, true);
      }
    };
    const drawers = (fx, fyy, fw, fhh, parts) => {
      const tot = parts.reduce((a, p) => a + p, 0);
      let yy = fyy + fhh;
      parts.forEach(p => {
        const ph = fhh * p / tot; yy -= ph;
        front(fx, yy, fw, ph);
        handle(fx + fw / 2, yy + ph - 2.2, false);
      });
    };

    // carcass
    rect(x, b, w, h, COLORS.carcass, `stroke="${COLORS.frontStroke}" stroke-width="0.4"`);
    if (toe && toe > 4) { rect(x + 1.5, b, 1.2, toe, COLORS.toe); rect(x + w - 2.7, b, 1.2, toe, COLORS.toe); } // tall feet (sideboards)
    else if (toe) rect(x + 0.6, b, w - 1.2, toe, COLORS.toe);

    switch (k) {
      case 'door1': doorRow(x, fy, w, fh, 1, true); break;
      case 'pullout': drawers(x, fy, w, fh, [1]); break;
      case 'door2': case 'sink': doorRow(x, fy, w, fh, 2, true); break;
      case 'drawers3': drawers(x, fy, w, fh, [1, 1.6, 1.6]); break;
      case 'drawers2': case 'cooktop': drawers(x, fy, w, fh, [1, 1]); break;
      case 'drawers2b': drawers(x, fy, w, fh, [1, 2.6]); break;
      case 'drawers4': drawers(x, fy, w, fh, [1, 1, 1, 1]); break;
      case 'dishwasher2': drawers(x, fy, w, fh, [1, 1]); s.push(`<text x="${x + w / 2}" y="${Y(fy + fh * 0.75)}" class="kt-svg-sub" text-anchor="middle">DW</text>`); break;
      case 'lcorner': doorRow(x, fy, w, fh, 2, true); line(x + w / 2, fy + 1, x + w / 2, fy + fh - 1, COLORS.bad, 0.25); break;
      case 'ovenbase': {
        const ovH = 23.5; const lo = (fh - ovH) * 0.35;
        front(x, fy, w, lo);
        rect(x + 0.8, fy + lo + 0.3, w - 1.6, ovH - 0.6, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lo + 3, w - 6, ovH - 9, '#2a2e33', 'rx="0.5"');
        front(x, fy + lo + ovH, w, fh - lo - ovH); break;
      }
      case 'tall1': { const lowH = fh * 0.6; doorRow(x, fy, w, lowH, 1, true); doorRow(x, fy + lowH, w, fh - lowH, 1, false); break; }
      case 'tall2w': doorRow(x, fy, w, fh, 2, true); break;
      case 'fridgepanel': {
        const st = 36 / 2.54, nF = d.widthCm > 91.5 ? 2 : 1;
        doorRow(x, fy, w, fh - st, nF, true); front(x, fy + fh - st, w, st);
        break;
      }
      case 'fridgecol1': doorRow(x, fy, w, fh, 1, true); s.push(`<text x="${x + w / 2}" y="${Y(fy + fh / 2)}" class="kt-svg-sub" text-anchor="middle">fridge</text>`); break;
      case 'ovencol1': {
        const lowH = 26, ovenH = 23.5;
        doorRow(x, fy, w, lowH, 1, true);
        rect(x + 0.8, fy + lowH + 0.4, w - 1.6, ovenH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + 3, w - 6, ovenH - 9, '#2a2e33', 'rx="0.5"');
        doorRow(x, fy + lowH + ovenH, w, fh - lowH - ovenH, 1, false); break;
      }
      case 'ovenmicro1': {
        const lowH = 26, ovenH = 23.5, microH = 17.7;
        doorRow(x, fy, w, lowH, 1, true);
        rect(x + 0.8, fy + lowH + 0.4, w - 1.6, ovenH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + 3, w - 6, ovenH - 9, '#2a2e33', 'rx="0.5"');
        rect(x + 0.8, fy + lowH + ovenH + 0.4, w - 1.6, microH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + ovenH + 3, w - 9, microH - 6, '#2a2e33', 'rx="0.5"');
        const upY = fy + lowH + ovenH + microH; doorRow(x, upY, w, fh - (upY - fy), 1, false); break;
      }
      case 'pantry': front(x, fy, w, fh); handle(x + 2, fy + fh * 0.55, true); break;
      case 'hood2': doorRow(x, b, w, h, 2, false);
        s.push(`<path d="M ${x + w * 0.12} ${Y(b)} L ${x + w * 0.88} ${Y(b)} L ${x + w * 0.8} ${Y(b - 3)} L ${x + w * 0.2} ${Y(b - 3)} Z" fill="${COLORS.appliance}" stroke="${COLORS.applianceDark}" stroke-width="0.3"/>`); break;
      case 'hoodlift': front(x, b, w, h); handle(x + w / 2, b + 2, false);
        s.push(`<path d="M ${x + w * 0.12} ${Y(b)} L ${x + w * 0.88} ${Y(b)} L ${x + w * 0.8} ${Y(b - 3)} L ${x + w * 0.2} ${Y(b - 3)} Z" fill="${COLORS.appliance}" stroke="${COLORS.applianceDark}" stroke-width="0.3"/>`); break;
      case 'ovencorner': {
        const dw = Math.min(w * 0.55, 23.6), lowH = 26, ovenH = 23.5;
        doorRow(x, fy, dw, lowH, 1, true);
        rect(x + 0.8, fy + lowH + 0.4, dw - 1.6, ovenH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + 3, dw - 6, ovenH - 9, '#2a2e33', 'rx="0.5"');
        doorRow(x, fy + lowH + ovenH, dw, fh - lowH - ovenH, 1, false);
        rect(x + dw + g, fy + g, w - dw - 2 * g, fh - 2 * g, '#e4ddd3', `stroke="${COLORS.frontStroke}" stroke-width="0.3"`); break;
      }
      case 'wlift2': front(x, b + h / 2, w, h / 2); front(x, b, w, h / 2); handle(x + w / 2, b + 2, false); break;
      case 'filler': front(x, fy, w, fh); for (let i = 1; i < 3; i++) line(x + w * i / 3, fy + 2, x + w * i / 3, fy + fh - 2, '#b9ab9e', 0.3); break;
      case 'corner': { const dw = Math.min(w * 0.55, 23.6); doorRow(x, fy, dw, fh, 1, true); rect(x + dw + g, fy + g, w - dw - 2 * g, fh - 2 * g, '#e4ddd3', `stroke="${COLORS.frontStroke}" stroke-width="0.3"`); line(x + dw + 1, fy + 1, x + w - 1, fy + fh - 1, '#b9ab9e', 0.3); break; }
      case 'corner-tall': { const lowH = fh * 0.62; doorRow(x, fy, w, lowH, 2, true); doorRow(x, fy + lowH, w, fh - lowH, 2, false); break; }
      case 'dishwasher':
        front(x, fy, w, fh); handle(x + w / 2, fy + fh - 2.2, false);
        s.push(`<text x="${x + w / 2}" y="${Y(fy + fh / 2)}" class="kt-svg-sub" text-anchor="middle">DW</text>`); break;
      case 'tall2': { const lowH = fh * 0.62; doorRow(x, fy, w, lowH, 1, true); doorRow(x, fy + lowH, w, fh - lowH, 1, false); break; }
      case 'tall4': { const dH = 30; drawers(x, fy, w, dH, [1, 1]); doorRow(x, fy + dH, w, fh - dH, 1, true); break; }
      case 'ovencol': {
        const lowH = 24, ovenH = 23.5, microH = 17.7;
        drawers(x, fy, w, lowH, [1, 1]);
        rect(x + 0.8, fy + lowH + 0.4, w - 1.6, ovenH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + 3, w - 6, ovenH - 9, '#2a2e33', 'rx="0.5"');
        rect(x + 0.8, fy + lowH + ovenH + 0.4, w - 1.6, microH - 0.8, COLORS.applianceDark, 'rx="0.6"');
        rect(x + 3, fy + lowH + ovenH + 3, w - 9, microH - 6, '#2a2e33', 'rx="0.5"');
        const upY = fy + lowH + ovenH + microH; doorRow(x, upY, w, fh - (upY - fy), 1, false); break;
      }
      case 'fridgecol': { const lowH = fh * 0.55; doorRow(x, fy, w, lowH, 1, true); doorRow(x, fy + lowH, w, fh - lowH, 1, false); break; }
      case 'wdoor1': doorRow(x, b, w, h, 1, false); break;
      case 'wdoor2': doorRow(x, b, w, h, 2, false); break;
      case 'wlift': case 'stack': front(x, b, w, h); handle(x + w / 2, b + 2, false); break;
      case 'hood':
        front(x, b, w, h);
        s.push(`<path d="M ${x + w * 0.12} ${Y(b)} L ${x + w * 0.88} ${Y(b)} L ${x + w * 0.8} ${Y(b - 3)} L ${x + w * 0.2} ${Y(b - 3)} Z" fill="${COLORS.appliance}" stroke="${COLORS.applianceDark}" stroke-width="0.3"/>`); break;
      case 'applspace':
        rect(x + 0.3, b, w - 0.6, h, '#f4f1ec', `stroke="${COLORS.applianceDark}" stroke-width="0.4" stroke-dasharray="2 1.2"`);
        break;
      case 'range':
        rect(x + 0.3, b, w - 0.6, h, COLORS.appliance, `stroke="${COLORS.applianceDark}" stroke-width="0.4" rx="0.5"`);
        rect(x + 2.5, b + 6, w - 5, h - 16, '#2a2e33', 'rx="0.8"');
        for (let i = 0; i < 5; i++) s.push(`<circle cx="${x + w * (i + 1) / 6}" cy="${Y(b + h - 4)}" r="1" fill="${COLORS.applianceDark}"/>`);
        break;
      case 'fridge': {
        rect(x + 0.3, b, w - 0.6, h, COLORS.appliance, `stroke="${COLORS.applianceDark}" stroke-width="0.4" rx="1"`);
        line(x + w / 2, b + 1, x + w / 2, b + h - 1, COLORS.applianceDark, 0.4);
        rect(x + w / 2 - 2.2, b + h * 0.45, 0.7, 14, COLORS.applianceDark); rect(x + w / 2 + 1.5, b + h * 0.45, 0.7, 14, COLORS.applianceDark);
        break;
      }
      case 'window':
        rect(x, b, w, h, '#ffffff', `stroke="#7d8a94" stroke-width="1"`);
        rect(x + 1.5, b + 1.5, w - 3, h - 3, COLORS.glass, `stroke="#7d8a94" stroke-width="0.4"`);
        line(x + w / 2, b + 1.5, x + w / 2, b + h - 1.5, '#7d8a94', 0.6); break;
      case 'door':
        rect(x, b, w, h, '#efe7dc', `stroke="#6d5a49" stroke-width="1.2"`);
        rect(x + 2, b, w - 4, h - 2, '#cdb79e', `stroke="#6d5a49" stroke-width="0.4"`);
        s.push(`<circle cx="${x + w - 5}" cy="${Y(b + 36)}" r="0.9" fill="#6d5a49"/>`); break;
      default: front(x, fy, w, fh);
    }
    // Wall unit prepared for the client's own hood: show the hood under it.
    if (d.hoodPrep) s.push(`<path d="M ${x + w * 0.12} ${Y(b)} L ${x + w * 0.88} ${Y(b)} L ${x + w * 0.8} ${Y(b - 3)} L ${x + w * 0.2} ${Y(b - 3)} Z" fill="${COLORS.appliance}" stroke="${COLORS.applianceDark}" stroke-width="0.3"/>`);
    // labels
    const fs = opts.fs;
    if (d.category !== 'room' && w >= 4) {
      // Short description of the cabinet (e.g. "Hob base, 1 door"), wrapped to fit the cabinet width.
      const lines = labelLines(shortName(d), w, h, fs);
      if (lines) {
        const lh = lines.f * 1.15, mid = b + toe + (h - toe) / 2;
        const y0 = Y(mid) - (lines.t.length - 1) * lh / 2 + lines.f * 0.35;
        const bw = Math.min(w - 1, Math.max(...lines.t.map(t => t.length)) * lines.f * 0.55 + 1.6), bh = lines.t.length * lh + lines.f * 0.3;
        s.push(`<rect x="${x + w / 2 - bw / 2}" y="${y0 - lines.f * 0.95}" width="${bw}" height="${bh}" rx="${lines.f * 0.3}" fill="#fbf8f3" fill-opacity="0.92"/>`);
        s.push(`<text class="kt-svg-desc" text-anchor="middle" style="font-size:${lines.f}px;stroke-width:${r1(lines.f * 0.45)}px">${lines.t.map((t, i) => `<tspan x="${x + w / 2}" y="${y0 + i * lh}">${esc(t)}</tspan>`).join('')}</text>`);
      }
    } else if (d.category === 'room') {
      s.push(`<text x="${x + w / 2}" y="${Y(b + h / 2)}" class="kt-svg-code" text-anchor="middle" style="font-size:${fs * 0.8}px">${d.kind === 'door' ? 'Door' : 'Window'}</text>`);
    }
    return s.join('');
  }

  // Cabinet description for the drawings: the list name without the bracketed notes.
  function shortName(d) {
    return String(d.name || d.code).replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  }
  // Wrap a label into lines that fit width w (inches); shrink the font down to 55% before giving up.
  function labelLines(text, w, h, fs) {
    const words = text.split(' ');
    for (let f = fs * 0.78; f >= fs * 0.42; f *= 0.88) {
      const maxCh = Math.floor((w - 1.5) / (f * 0.52));
      if (maxCh < 3) continue;
      const out = []; let cur = '';
      let ok = true;
      words.forEach(wd => {
        if (wd.length > maxCh) ok = false;
        const nxt = cur ? `${cur} ${wd}` : wd;
        if (nxt.length <= maxCh) cur = nxt; else { out.push(cur); cur = wd; }
      });
      if (cur) out.push(cur);
      if (ok && out.length * f * 1.15 <= h - 3 && out.length <= 5) return { t: out, f };
    }
    return null;
  }

  // ---------------------------------------------------------------- plan rendering
  let scale = 4; // px per inch, shared by all elevations so sizes compare across walls
  const elevSVG = {};
  let dragPreview = null; // { wall, x, d, ok, uid }

  function computeScale() {
    const host = $('kt-elevations');
    const avail = Math.max(320, (host.clientWidth || 800) - 8);
    const maxLen = Math.max(...activeWalls().map(wallLength), 48);
    scale = Math.max(1.2, Math.min(5, avail / (maxLen + 54))); // + side padding and the height labels on the right
  }

  function renderElevations() {
    const host = $('kt-elevations');
    computeScale();
    const walls = activeWalls();
    const H = state.room.h;
    const fs = Math.max(2.4, Math.min(4.5, 11 / scale));
    const html = [];
    walls.forEach(w => {
      const L = wallLength(w);
      const padL = 6, padR = 6 + fs * 8.5; // room on the right for the heights
      const Y = y => H - y;
      const items = state.items.filter(it => it.wall === w && itemDef(it));
      const zones = cornerZones(w);
      const s = [];
      // wall + floor
      s.push(`<rect x="0" y="0" width="${L}" height="${H}" fill="#fbfaf8" stroke="#b9b1a7" stroke-width="0.5"/>`);
      for (let gx = 12; gx < L; gx += 12) s.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${H}" stroke="#efebe6" stroke-width="0.3"/>`);
      s.push(`<line x1="${-padL}" y1="${H}" x2="${L + padR}" y2="${H}" stroke="#463930" stroke-width="0.9"/>`);
      // corner zones
      zones.forEach(z => {
        s.push(`<rect x="${z.x}" y="${Y(z.bottomIn + z.heightIn)}" width="${z.w}" height="${z.heightIn}" fill="url(#kt-hatch)" stroke="#a99c8f" stroke-width="0.3"/>`);
        if (z.w > fs * 3) s.push(`<text x="${z.x + z.w / 2}" y="${Y(z.bottomIn + z.heightIn / 2)}" class="kt-svg-code" text-anchor="middle" style="font-size:${fs * 0.7}px">${WALLS[z.from].name}</text>`);
      });
      // countertop strips
      items.forEach(it => {
        const d = itemDef(it);
        if (!d.countertop) return;
        const ct = catalog.dimensions.countertopCm / 2.54;
        s.push(`<rect x="${it.x - 0.2}" y="${Y(top(d) + ct)}" width="${d.widthIn + 0.4}" height="${ct}" fill="${(wtColor(state.counter) || { c: { hex: COUNTER_NONE } }).c.hex}" stroke="#6f6760" stroke-width="0.25"/>`);
        if (wtColor(state.splash) && w !== 'island' && +state.splashH > 0) {
          s.push(`<rect x="${it.x}" y="${Y(top(d) + ct + +state.splashH)}" width="${d.widthIn}" height="${+state.splashH}" fill="${wtColor(state.splash).c.hex}" opacity="0.6"/>`);
        }
        if (d.kind === 'sink') s.push(`<path d="M ${it.x + d.widthIn / 2 - 1} ${Y(top(d) + ct)} L ${it.x + d.widthIn / 2 - 1} ${Y(top(d) + ct + 9)} Q ${it.x + d.widthIn / 2 + 4} ${Y(top(d) + ct + 11)} ${it.x + d.widthIn / 2 + 5} ${Y(top(d) + ct + 6)}" fill="none" stroke="#6f7680" stroke-width="0.9"/>`);
        if (d.kind === 'cooktop') rect2(s, it.x + 3, Y(top(d) + ct + 0.8), d.widthIn - 6, 0.8, '#222');
      });
      // items
      items.forEach(it => {
        const d = itemDef(it);
        const bad = it.x + d.widthIn > L + 0.05 || blockers(w, d, it.uid).some(k => it.x < k.b - 0.05 && k.a < it.x + d.widthIn - 0.05) || top(d) > H;
        const sel = state.selected === it.uid;
        const moving = dragPreview && dragPreview.uid === it.uid;
        s.push(`<g class="kt-item${sel ? ' kt-sel' : ''}" data-uid="${it.uid}" opacity="${moving ? 0.35 : 1}">`);
        s.push(cabinetSVG(d, it.x, Y, { fs }));
        if (sel || bad) s.push(`<rect x="${it.x - 0.4}" y="${Y(top(d)) - 0.4}" width="${d.widthIn + 0.8}" height="${d.heightIn + 0.8}" fill="none" stroke="${bad ? COLORS.bad : COLORS.select}" stroke-width="${sel ? 1.1 : 0.8}" ${bad && !sel ? 'stroke-dasharray="2 1"' : ''}/>`);
        s.push('</g>');
      });
      // LED lighting: strip on the unit's underside and a soft glow below it
      if (catalog && catalog.lighting) items.forEach(it => {
        const d = itemDef(it); if (!ledOn(it, d)) return;
        const len = ledInfo(d).mm / 25.4, x0 = it.x + (d.widthIn - len) / 2, yb = Y(d.bottomIn), drop = Math.min(14, Math.max(4, d.bottomIn * 0.35));
        s.push(`<g class="kt-led" pointer-events="none"><polygon points="${x0},${yb} ${x0 + len},${yb} ${x0 + len + 2},${yb + drop} ${x0 - 2},${yb + drop}" fill="url(#kt-led-glow)"/>`
          + `<rect x="${x0}" y="${yb - 0.35}" width="${len}" height="0.7" fill="#ffd34d" stroke="#e0a800" stroke-width="0.15"><title>SKY_B LED ${r1(len)}" (${r1(len * 2.54)} cm)</title></rect></g>`);
      });
      // exposed sides that get a side panel
      if (catalog && catalog.panels) exposedSides([w]).forEach(x => {
        const fw = x.filler && x.gapIn > 0.9 ? x.gapIn : 0.9; // a filler fills the gap to the wall
        const sx = x.filler && x.gapIn > 0.9 ? (x.side === 'L' ? 0 : x.it.x + x.d.widthIn) : x.atWall || x.manual ? (x.side === 'L' ? x.it.x : x.it.x + x.d.widthIn - 0.9) : x.side === 'L' ? x.it.x - 0.9 : x.it.x + x.d.widthIn;
        const ph = x.smart ? x.d.heightIn : x.d.heightIn - (x.d.toeIn || 0);
        const tip = x.manual ? `Finished side panel (added by hand), ${cmIn(x.hCm)} × ${cmIn(x.dCm)}` : x.filler ? `At the wall: ${cmIn(Math.max(2, Math.round(x.gapIn * 2.54)))} filler ${codeOf(x.filler)} with side panel` : x.smart ? `Exposed side: 22 mm Smart panel to the floor, ${cmIn(x.dCm)} × ${cmIn(x.hCm)}` : `${x.atWall ? 'Against the wall: side panel so doors and drawers clear the wall' : 'Exposed side: side panel'}, ${cmIn(x.hCm)} × ${cmIn(x.dCm)}`;
        s.push(`<rect x="${sx}" y="${Y(top(x.d))}" width="${fw}" height="${ph}" class="kt-sidepanel${x.filler ? ' kt-sp-filler' : ''}" fill="${x.filler ? '#8a7a6e' : SIDE_PANEL_COLOR}" stroke="${x.filler ? '#5e5249' : '#0d4f5c'}" stroke-width="0.25"><title>${esc(tip)} added</title></rect>`);
      });
      if (catalog) nichePanels([w]).forEach(x => {
        const tip = x.kind === 'side' ? `Washer/dryer niche: full-height 22 mm Smart panel, ${cmIn(x.wCm)} × ${cmIn(x.hCm)}` : `Washer/dryer niche: Smart top panel, ${cmIn(x.wCm)} × ${cmIn(x.hCm)}`;
        s.push(`<rect x="${x.x}" y="${Y(x.y + x.hIn)}" width="${x.wIn}" height="${x.hIn}" fill="${SIDE_PANEL_COLOR}" stroke="#0d4f5c" stroke-width="0.25"><title>${esc(tip)}</title></rect>`);
      });
      // dimensions: each cabinet (base/tall row, then wall-unit row), the full run, then the wall
      const floorItems = items.filter(it => itemDef(it).category !== 'room');
      const rowGap = fs * 2.1;
      let dimY = H + 4;
      const cabRow = list => {
        dimY += fs * 0.2;
        list.slice().sort((p, q) => p.x - q.x).forEach(it => {
          const wd = itemDef(it).widthIn;
          const fit = wd >= fs * 2.6;
          s.push(dimLine(it.x, it.x + wd, dimY, fit ? `${r1(wd)}"` : '', fs * 0.72, true, fit ? `${cmOf(wd)} cm` : ''));
        });
        dimY += rowGap + fs * 0.8;
      };
      const lowRow = floorItems.filter(it => itemDef(it).bottomIn === 0);
      const highRow = floorItems.filter(it => itemDef(it).bottomIn > 0);
      if (lowRow.length) cabRow(lowRow);
      if (highRow.length) cabRow(highRow);
      if (floorItems.length) {
        const a = Math.min(...floorItems.map(it => it.x)), b = Math.max(...floorItems.map(it => it.x + itemDef(it).widthIn));
        s.push(dimLine(a, b, dimY, `Cabinet run ${ftinFull(b - a)}`, fs * 0.8));
        dimY += rowGap;
      }
      s.push(dimLine(0, L, dimY, `${w === 'island' ? 'Island' : 'Wall'} ${ftinFull(L)}`, fs * 0.8));
      // heights, on the right: a chain floor → base top → wall-unit bottom → wall-unit top / tall top, then the ceiling
      {
        const cabs = floorItems.map(it => itemDef(it)).filter(d => d.heightIn > 0);
        const low = cabs.filter(d => d.bottomIn === 0), high = cabs.filter(d => d.bottomIn > 0);
        const baseTop = low.filter(d => top(d) < 50).map(top), tallTop = low.filter(d => top(d) >= 50).map(top);
        const pts = [0, baseTop.length ? Math.max(...baseTop) : null, high.length ? Math.min(...high.map(d => d.bottomIn)) : null,
          high.length ? Math.max(...high.map(top)) : null, tallTop.length ? Math.max(...tallTop) : null]
          .filter(v => v !== null).map(r1).filter(v => v < H - 0.4).concat([r1(H)]).sort((p, q) => p - q).filter((v, i, a) => i === 0 || v - a[i - 1] > 0.4);
        // Elia: show the total height from the floor at each point, not the length of each segment.
        const x1 = L + fs * 1.2, top_ = pts[pts.length - 1], tf = fs * 0.72;
        s.push(`<g class="kt-dim-line kt-dim-v"><line x1="${x1}" y1="${Y(0)}" x2="${x1}" y2="${Y(top_)}" stroke="#7d7065" stroke-width="0.35"/>`
          + pts.map(v => `<line x1="${x1 - 1.5}" y1="${Y(v)}" x2="${x1 + 1.5}" y2="${Y(v)}" stroke="#7d7065" stroke-width="0.35"/>`
            + (v > 0 ? `<text x="${x1 + 2}" y="${Y(v) + tf * (v >= r1(H) ? 1.1 : 0.35)}" class="kt-svg-dim" style="font-size:${tf}px">${v >= r1(H) ? 'Ceiling ' : ''}${inch(v)}</text>` : '')).join('') + '</g>');
      }
      const padB = dimY - H + fs * 1.2;
      s.push('<g class="kt-preview"></g>');
      const vbW = L + padL + padR, vbH = H + padB;

      const used = floorItems.length ? r1(Math.max(...floorItems.map(it => it.x + itemDef(it).widthIn))) : 0;
      html.push(`<div class="kt-card kt-wall${state.activeWall === w ? ' kt-active' : ''}" data-wall="${w}">
        <div class="kt-card-head"><h3>${esc(wallTitle(w))}</h3>
          <span class="kt-muted">${w === 'island' ? 'Island length' : 'Wall'} ${ftin(L)} · ${items.filter(it => isCabinet(itemDef(it))).length} cabinets${used > L + 0.05 ? ` · <b class="kt-bad">${inch(used - L)} too long</b>` : ''}</span>
          ${state.activeWall === w ? '<span class="kt-badge">Adding here</span>' : `<button type="button" class="kt-link" data-activate="${w}">Add cabinets here</button>`}
        </div>
        <svg class="kt-elev" data-wall="${w}" viewBox="${-padL} 0 ${vbW} ${vbH}" width="${vbW * scale}" height="${vbH * scale}" xmlns="http://www.w3.org/2000/svg">
          <defs><linearGradient id="kt-led-glow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd34d" stop-opacity="0.55"/><stop offset="1" stop-color="#ffd34d" stop-opacity="0"/></linearGradient><pattern id="kt-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="3" fill="#ece6de"/><line x1="0" y1="0" x2="0" y2="3" stroke="#b7aa9c" stroke-width="0.8"/></pattern></defs>
          ${s.join('')}
        </svg></div>`);
    });
    const hidden = state.items.filter(it => !walls.includes(it.wall)).length;
    if (hidden) html.push(`<p class="kt-hint">${hidden} item(s) sit on walls not used by this layout. They are hidden and not priced. Switch the layout back to see them.</p>`);
    host.innerHTML = html.join('');
    walls.forEach(w => { elevSVG[w] = host.querySelector(`svg[data-wall="${w}"]`); });
  }
  function rect2(s, x, y, w, h, fill) { s.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`); }
  // Vertical dimension at x from height y1 to y2 (inches above the floor), label turned to read upward.
  function vDim(x, y1, y2, label, fs, Y) {
    const a = Y(y1), b = Y(y2), m = (a + b) / 2, room = Math.abs(a - b) >= String(label).length * fs * 0.55;
    return `<g class="kt-dim-line kt-dim-v"><line x1="${x}" y1="${a}" x2="${x}" y2="${b}" stroke="#7d7065" stroke-width="0.35"/>
      <line x1="${x - 1.5}" y1="${a}" x2="${x + 1.5}" y2="${a}" stroke="#7d7065" stroke-width="0.35"/>
      <line x1="${x - 1.5}" y1="${b}" x2="${x + 1.5}" y2="${b}" stroke="#7d7065" stroke-width="0.35"/>
      ${room ? `<text x="${x - 0.8}" y="${m}" transform="rotate(-90 ${x - 0.8} ${m})" text-anchor="middle" class="kt-svg-dim" style="font-size:${fs}px">${label}</text>` : `<text x="${x + 1.2}" y="${m + fs * 0.35}" class="kt-svg-dim" style="font-size:${fs}px">${label}</text>`}</g>`;
  }
  function dimLine(a, b, y, label, fs, light, sub) {
    return `<g class="kt-dim-line${light ? ' kt-dim-cab' : ''}"><line x1="${a}" y1="${y}" x2="${b}" y2="${y}" stroke="#7d7065" stroke-width="0.35"/>
      <line x1="${a}" y1="${y - 1.5}" x2="${a}" y2="${y + 1.5}" stroke="#7d7065" stroke-width="0.35"/>
      <line x1="${b}" y1="${y - 1.5}" x2="${b}" y2="${y + 1.5}" stroke="#7d7065" stroke-width="0.35"/>
      <text x="${(a + b) / 2}" y="${y - 0.8}" text-anchor="middle" class="kt-svg-dim" style="font-size:${fs}px">${label}</text>${sub ? `<text x="${(a + b) / 2}" y="${y + fs * 1.05}" text-anchor="middle" class="kt-svg-dim" style="font-size:${fs}px">${sub}</text>` : ''}</g>`;
  }

  // Floor plan: which wall a point (room inches) is nearest to, and where along that wall it falls.
  function fpWallAt(px, py) {
    const W = state.room.w, D = state.room.d;
    const opts = [];
    activeWalls().forEach(w => {
      if (w === 'w1') opts.push([w, Math.abs(py), px]);
      if (w === 'w4') opts.push([w, Math.abs(D - py), W - px]);
      if (w === 'w2') opts.push([w, Math.abs(px), D - py]);
      if (w === 'w3') opts.push([w, Math.abs(W - px), py]);
      if (w === 'island') {
        const ix = (W - state.island.len) / 2, iy = D / 2 - ISLAND_DEPTH_IN / 2;
        const dx = Math.max(ix - px, 0, px - ix - state.island.len), dy = Math.max(iy - py, 0, py - iy - ISLAND_DEPTH_IN);
        opts.push([w, Math.hypot(dx, dy) - 6, px - ix]);
      }
    });
    opts.sort((a, b) => a[1] - b[1]);
    return opts.length ? { wall: opts[0][0], t: opts[0][2] } : null;
  }
  function renderFpPreview() {
    const g = $('kt-floorplan').querySelector('.kt-fp-preview'); if (!g) return;
    if (!dragPreview || !dragPreview.wall) { g.innerHTML = ''; return; }
    const f = footprint({ id: dragPreview.d.id, wall: dragPreview.wall, x: dragPreview.x });
    const col = dragPreview.ok ? '#2e8b57' : COLORS.bad;
    g.innerHTML = `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${col}" fill-opacity="0.25" stroke="${col}" stroke-width="1.2" stroke-dasharray="3 2"/>`;
  }
  function renderPreview() {
    renderFpPreview();
    Object.keys(elevSVG).forEach(w => {
      const svg = elevSVG[w]; if (!svg) return;
      const g = svg.querySelector('.kt-preview'); if (!g) return;
      if (!dragPreview || dragPreview.wall !== w) { g.innerHTML = ''; return; }
      const d = dragPreview.d, H = state.room.h;
      const col = dragPreview.ok ? '#2e8b57' : COLORS.bad;
      g.innerHTML = `<g opacity="0.55">${cabinetSVG(d, dragPreview.x, y => H - y, { fs: 3 })}</g>
        <rect x="${dragPreview.x}" y="${H - top(d)}" width="${d.widthIn}" height="${d.heightIn}" fill="none" stroke="${col}" stroke-width="0.9" stroke-dasharray="2 1"/>`;
    });
  }

  function renderFloorPlan() {
    const host = $('kt-floorplan');
    const W = state.room.w, D = state.room.d, pad = 22;
    const walls = activeWalls();
    const avail = Math.max(260, Math.min(560, host.clientWidth || 480));
    const sc = Math.min(avail / (W + 2 * pad), 340 / (D + 2 * pad));
    const fs = 11 / sc;
    const s = [];
    s.push(`<rect x="0" y="0" width="${W}" height="${D}" fill="#fbfaf8"/>`);
    const edges = {
      w1: [0, 0, W, 0], w2: [0, D, 0, 0], w3: [W, 0, W, D], w4: [W, D, 0, D],
    };
    Object.entries(edges).forEach(([w, [x1, y1, x2, y2]]) => {
      const on = walls.includes(w);
      s.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${on ? (state.activeWall === w ? COLORS.select : '#463930') : '#c9c2b9'}" stroke-width="${on ? 4 : 2.5}" ${on ? `class="kt-fp-wall" data-activate="${w}"` : ''}/>`);
    });
    // items, wall cabinets drawn lighter and on top of base
    const placed = state.items.filter(it => walls.includes(it.wall) && itemDef(it));
    const order = it => { const d = itemDef(it); return d.category === 'room' ? 2 : d.bottomIn === 0 ? 0 : 1; };
    placed.slice().sort((a, b) => order(a) - order(b)).forEach(it => {
      const d = itemDef(it), f = footprint(it);
      let fill = '#e9e1d6', stroke = '#5b4d43', extra = '';
      if (d.category === 'room') { fill = d.kind === 'window' ? COLORS.glass : '#cdb79e'; f.h = 3; if (it.wall === 'w2') { f.w = 3; } if (it.wall === 'w3') { f.x = W - 3; f.w = 3; } if (it.wall === 'w4') { f.y = D - 3; } }
      else if (d.bottomIn > 0) { fill = 'none'; stroke = '#7d7065'; extra = 'stroke-dasharray="3 2"'; }
      else if (d.rate === 'none' || d.category === 'space') fill = COLORS.appliance;
      const sel = state.selected === it.uid;
      const moving = dragPreview && dragPreview.uid === it.uid && dragPreview.wall;
      if (moving) extra += ' opacity="0.3"';
      s.push(`<rect class="kt-fp-item" data-uid="${it.uid}" x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${fill}" stroke="${sel ? COLORS.select : stroke}" stroke-width="${sel ? 2 : 0.7}" ${extra}/>`);
    });
    if (state.island.on) {
      const ix = (W - state.island.len) / 2, iy = D / 2 - ISLAND_DEPTH_IN / 2;
      s.push(`<rect x="${ix}" y="${iy}" width="${state.island.len}" height="${ISLAND_DEPTH_IN}" fill="none" stroke="${state.activeWall === 'island' ? COLORS.select : '#463930'}" stroke-width="1.5" stroke-dasharray="4 2" class="kt-fp-wall" data-activate="island"/>`);
      s.push(`<text x="${W / 2}" y="${D / 2 + ISLAND_DEPTH_IN / 2 + fs * 1.2}" text-anchor="middle" class="kt-svg-dim" style="font-size:${fs}px">Island ${ftin(state.island.len)}</text>`);
    }
    // labels
    const lab = (x, y, t, rot) => s.push(`<text x="${x}" y="${y}" text-anchor="middle" class="kt-svg-dim" style="font-size:${fs}px" ${rot ? `transform="rotate(${rot} ${x} ${y})"` : ''}>${t}</text>`);
    lab(W / 2, -fs * 0.8, `${WALLS.w1.name} · ${ftin(W)}`);
    lab(-fs * 0.9, D / 2, `${WALLS.w2.name} · ${ftin(D)}`, -90);
    lab(W + fs * 0.9, D / 2, `${WALLS.w3.name} · ${ftin(D)}`, 90);
    lab(W / 2, D + fs * 1.5, `${WALLS.w4.name}`);
    s.push('<g class="kt-fp-preview"></g>');
    host.innerHTML = `<svg class="kt-fp-svg" viewBox="${-pad} ${-pad} ${W + 2 * pad} ${D + 2 * pad}" width="${(W + 2 * pad) * sc}" height="${(D + 2 * pad) * sc}" xmlns="http://www.w3.org/2000/svg">${s.join('')}</svg>`;

    // overall footprint
    const cabs = placed.filter(it => isCabinet(itemDef(it)) && it.wall !== 'island');
    let txt = 'Add cabinets to see the kitchen size.';
    if (cabs.length) {
      const fps = cabs.map(footprint);
      const x0 = Math.min(...fps.map(f => f.x)), x1 = Math.max(...fps.map(f => f.x + f.w));
      const y0 = Math.min(...fps.map(f => f.y)), y1 = Math.max(...fps.map(f => f.y + f.h));
      txt = `Kitchen footprint: ${ftin(x1 - x0)} wide × ${ftin(y1 - y0)} deep (room ${ftin(W)} × ${ftin(D)})`;
    }
    $('kt-footprint').textContent = txt;
  }

  // ---------------------------------------------------------------- catalog
  function catalogMatches(d) {
    const f = state.filter;
    if (f.cat !== 'all' && d.category !== f.cat) return false;
    if (state.widthFilter !== 'all' && String(d.widthCm) !== state.widthFilter) return false;
    if (state.heightFilter !== 'all' && String(d.heightCm) !== state.heightFilter) return false;
    const df = state.depthFilter;
    if (d.prices && df !== 'all' && !isPanel(d)) {
      if (df === 'std' && d.depth !== (d.category === 'sideboard' ? '49' : (d.mount === 'wall' || d.category === 'living') ? '34' : '57/61')) return false;
      if (df !== 'std' && d.depth !== df) return false;
    }
    const q = f.q.trim().toLowerCase();
    if (!q) return true;
    const hay = [d.name, d.code, codeOf(d), d.category, `${r1(d.widthIn)}"`, `${r1(d.widthIn)} in`, `${Math.round(d.widthIn)}`, `${d.widthCm} cm`, `${d.widthCm}cm`, `h${d.heightCm}`, `d${d.depth}`].join(' ').toLowerCase();
    return q.split(/\s+/).every(t => hay.includes(t));
  }
  function thumbSVG(d) {
    const sc = 0.85, H = d.heightIn, w = d.widthIn;
    const b = d.bottomIn; const dd = Object.assign({}, d, { bottomIn: 0 });
    return `<svg width="${Math.max(8, w * sc)}" height="${H * sc}" viewBox="0 0 ${w} ${H}" aria-hidden="true">${cabinetSVG(dd, 0, y => H - y, { fs: 99 })}</svg>`;
  }
  function renderChips() {
    const cats = [{ id: 'all', label: 'All' }].concat(catalog ? catalog.categories : []);
    $('kt-chips').innerHTML = cats.map(c => `<button type="button" class="kt-chip${state.filter.cat === c.id ? ' on' : ''}" data-cat="${c.id}">${esc(c.label)}</button>`).join('');
  }
  // Width / height dropdowns list only the sizes that exist in the chosen category.
  function renderSizeFilters() {
    const pool = catalog.items.filter(d => state.filter.cat === 'all' || d.category === state.filter.cat);
    const fill = (id, key, vals, unit) => {
      const el = $(id);
      if (state[key] !== 'all' && !vals.includes(+state[key])) state[key] = 'all';
      el.innerHTML = '<option value="all">Any</option>' + vals.map(v => `<option value="${v}">${v} cm (${r1(v / 2.54)}")</option>`).join('');
      el.value = state[key];
    };
    const uniq = arr => [...new Set(arr)].sort((a, b) => a - b);
    fill('kt-width', 'widthFilter', uniq(pool.map(d => d.widthCm)));
    fill('kt-height', 'heightFilter', uniq(pool.map(d => d.heightCm)));
  }
  function renderCatalog() {
    if (!catalog) return;
    renderChips();
    renderSizeFilters();
    const m = multipliers(), f = discountFactor();
    const all = catalog.items.filter(catalogMatches);
    const MAX = 150;
    const list = all.slice(0, MAX);
    const wall = state.activeWall;
    const groups = {};
    list.forEach(d => (groups[d.category] = groups[d.category] || []).push(d));
    const out = [];
    catalog.categories.forEach(c => {
      if (!groups[c.id]) return;
      out.push(`<div class="kt-cat-head">${esc(c.label)}</div>`);
      groups[c.id].forEach(d => {
        const eur = d.matLabels ? Math.min(...d.prices) : itemEuro(d, wall, +state.level);
        const price = !d.prices ? 'not priced' : kitchenReady ? `${d.matLabels ? 'from ' : ''}${money(eur * m.cab * f, m.sym)}` : '…';
        const dis = !allowedOn(d, wall);
        out.push(`<div class="kt-cab${dis ? ' kt-dis' : ''}" data-cat-id="${esc(d.id)}" title="${esc(d.note || d.name)}${dis ? ' (not for the island)' : ''}">
          <div class="kt-thumb">${thumbSVG(d)}</div>
          <div class="kt-cab-info"><div class="kt-cab-name">${esc(d.name)}</div>
          <div class="kt-cab-size">W ${d.widthCm} cm (${r1(d.widthIn)}") · H ${hCmOf(d)} cm (${r1(hCmOf(d) / 2.54)}")${d.prices ? ` · D ${esc(depthTxt(d.depth))}` : ''}</div>
          <div class="kt-cab-meta"><span>${esc(codeOf(d))}</span><b>${price}</b></div></div></div>`);
      });
    });
    if (all.length > MAX) out.push(`<p class="kt-hint">Showing ${MAX} of ${all.length}. Search or pick a category to narrow the list.</p>`);
    $('kt-catalog').innerHTML = out.length ? out.join('') : '<p class="kt-hint">No cabinet matches that search.</p>';
  }

  // ---------------------------------------------------------------- summary
  function renderSummary() {
    const T = computeTotals();
    const sym = T.m.sym;
    const range = (a, b) => Math.round(a) === Math.round(b) ? money(a, sym) : `${money(a, sym)} – ${money(b, sym)}`;
    if (!T.ready) { $('kt-total').textContent = '…'; $('kt-breakdown').innerHTML = '<p class="kt-hint">Loading prices…</p>'; return; }
    const missing = T.lines.some(l => l.d.prices && frontsOf(l.d).length && needHandle(l.it));
    $('kt-total').textContent = missing ? 'Select a handle' : range(T.totalLow, T.totalHigh);
    $('kt-total').classList.toggle('kt-total-missing', missing);
    const row = (l, v, cls) => `<div class="breakdown-row ${cls || ''}"><span>${l}</span><span>${v}</span></div>`;
    const sub = (l, v) => `<div class="breakdown-subrow"><span>${l}</span><span>${v}</span></div>`;
    const u = T.unit;
    const rows = [];
    rows.push(row('Cabinets', range(T.cabLow, T.cabHigh)));
    rows.push(sub('Cabinet units', money(u(T.euro.cabinets), sym)));
    if (T.euro.toeKick) rows.push(sub(catalog && catalog.plinth ? `Plinth (${mFt(T.plinthM)}, H ${cmIn(state.plinthH)})` : `Toe kick (${inch(Math.ceil(T.floorInches * 1.2))})`, money(u(T.euro.toeKick), sym)));
    if (T.euro.plinthCornerEur) rows.push(sub(`Plinth corner connection${T.plinthCorners > 1 ? 's' : ''} (${T.plinthCorners})`, money(u(T.euro.plinthCornerEur), sym)));
    if (T.euro.profiles) rows.push(sub(catalog && catalog.handles ? `Groove (${[T.grooveM.top ? `${mFt(T.grooveM.top)} under top` : '', T.grooveM.mid ? `${mFt(T.grooveM.mid)} between drawers` : ''].filter(Boolean).join(', ')})` : `Profiles (${inch(Math.ceil(T.floorInches * 1.2))})`, money(u(T.euro.profiles), sym)));
    if (T.euro.handles) rows.push(sub(`Handles (${T.fronts} front${T.fronts === 1 ? "" : "s"}: ${esc(T.handleIds.join(', '))})`, money(u(T.euro.handles), sym)));
    if (state.style === 'handles' && T.unpricedFronts) rows.push(sub(`${T.unpricedFronts} non-tall fronts`, 'no handle priced (tall-only handle)'));
    if (missing) rows.push(sub('<b class="kt-bad">Handles: not selected yet</b>', '<button type="button" class="kt-link" data-goto-handles="1">Choose a handle</button>'));
    if (T.euro.wallDeduct) rows.push(sub('Wall units without groove', `−${money(u(T.euro.wallDeduct), sym)}`));
    if (T.sides.length) { const nf = T.sides.filter(x => x.filler).length, nw = T.sides.filter(x => x.atWall && !x.filler).length, nm = T.sides.filter(x => x.manual).length, ne = T.sides.length - nw - nf - nm;
      rows.push(sub(`Side panels (${[ne ? `${ne} exposed` : '', nw ? `${nw} against a wall` : '', nf ? `${nf} filler${nf > 1 ? 's' : ''} at a wall` : '', nm ? `${nm} added by hand` : ''].filter(Boolean).join(', ')})`, money(u(T.euro.sidePanels - T.nicheEur), sym))); }
    if (T.niche.length) { const ns = T.niche.filter(x => x.kind === 'side').length, nt = T.niche.length - ns;
      rows.push(sub(`Washer/dryer niche: Smart panels (${[ns ? `${ns} full-height side${ns > 1 ? 's' : ''}` : '', nt ? `${nt} top` : ''].filter(Boolean).join(', ')}, ${cmIn(catalog.specialWorks.nicheDepthCm)} deep)`, money(u(T.nicheEur), sym))); }
    if (T.led.n) {
      rows.push(sub(`LED lighting (${T.led.n} SKY_B strip${T.led.n > 1 ? 's' : ''}, ${mFt(T.led.mm / 1000)})`, money(u(T.euro.ledEur), sym)));
      rows.push(sub(`LED power: ${T.led.power.list.map(x => `${x.n} × ${x.code}`).join(', ')}`, money(u(T.euro.power), sym)));
    }
    if (T.euro.islandPanel) rows.push(sub(`Island back panel (${inch(T.islandRun)} × ${inch(30)})`, money(u(T.euro.islandPanel), sym)));
    if (state.style === 'handles' && !(catalog && catalog.handles) && T.lines.some(l => l.d.prices)) rows.push(sub('Handles', 'not included'));
    rows.push(row('Countertop & Backsplash', money(T.surface, sym)));
    const us = eur => eur * T.m.small * T.f;
    if (T.top.w && T.top.r && T.top.m > 0) rows.push(sub(`Countertop: ${esc(T.top.w.m.name)} ${esc(T.top.w.c.c.startsWith('INOX') ? '' : T.top.w.c.c + ' ')}${esc(T.top.w.c.n)}, ${esc(edgeLabel(T.top.r))} (${T.top.r.code}), ${mFt(T.top.m)}${T.top.pieces > 1 ? ` in ${T.top.pieces} pieces` : ''}`, money(us(T.euro.counter), sym)));
    if (T.sp.w && T.sp.r && T.sp.m > 0 && T.sp.mm > 0) rows.push(sub(`Backsplash: ${esc(T.sp.w.m.name)} ${esc(T.sp.w.c.c.startsWith('INOX') ? '' : T.sp.w.c.c + ' ')}${esc(T.sp.w.c.n)} (${T.sp.r.code}), ${mFt(T.sp.m)} × ${cmIn(T.sp.mm / 10)}`, money(us(T.euro.splash), sym)));
    if (T.f < 1) rows.push(row('Additional discount', `${r1((1 - T.f) * 100)}% applied`));
    rows.push(row(T.inEuro ? 'Est. Custom Duties (not in catalog total)' : 'Estimated Custom Duties', `$${Math.round(T.dutyLow).toLocaleString()}`));
    $('kt-breakdown').innerHTML = rows.join('');

    // size card
    const walls = activeWalls();
    const wl = walls.map(w => {
      const its = state.items.filter(it => it.wall === w && itemDef(it) && isCabinet(itemDef(it)));
      const run = its.length ? Math.max(...its.map(it => it.x + itemDef(it).widthIn)) - Math.min(...its.map(it => it.x)) : 0;
      return `<div class="breakdown-row"><span>${WALLS[w].name}</span><span>${run ? ftin(run) : '—'} of ${ftin(wallLength(w))}</span></div>`;
    }).join('');
    $('kt-size').innerHTML = `<h4>Kitchen size</h4>${wl}
      <div class="kt-lin">Linear run: base ${inch(T.lin.base)} · wall ${inch(T.lin.wall)} · tall ${inch(T.lin.tall)}${T.lin.stack ? ` · stack ${inch(T.lin.stack)}` : ''}</div>`;

    // itemized list
    const out = ['<h4>Cabinet list</h4>'];
    walls.forEach(w => {
      const its = T.lines.filter(l => l.it.wall === w).sort((a, b) => a.it.x - b.it.x);
      if (!its.length) return;
      out.push(`<div class="kt-items-wall">${esc(WALLS[w].name)}</div>`);
      its.forEach(l => {
        const cc = colorOfItem(l.it, l.d);
        const lv = cc ? ` · ${esc(colorName(cc))}` : l.d.matLabels ? ` · ${esc(famLabel(famOf(l.it, l.d)) || l.d.matLabels[priceIndex(l.it, l.d)])}` : hasOwn(l.it) ? ` · Price List ${l.it.level}` : '';
        const hd = ownHandle(l.it) && (state.style === 'handles' || l.it.handle !== '-') ? ` · ${l.it.handle === '-' ? 'no handle' : 'handle ' + esc(l.it.handle)}` : '';
        out.push(`<div class="kt-line${state.selected === l.it.uid ? ' on' : ''}" data-uid="${l.it.uid}"><span>${esc(codeOf(l.d))} <em>${esc(l.d.name)}${lv}${hd}</em></span><span>${!l.d.prices ? '—' : money(u(l.eur + (l.hEur || 0) + (l.led ? l.led.eur : 0)), sym)}${l.hN ? `<small class="kt-muted kt-line-h">incl. ${l.hN} × ${esc(l.hId)} ${money(u(l.hEur), sym)}</small>` : ''}${l.led ? `<small class="kt-muted kt-line-h">incl. LED ${cmIn(l.led.mm / 10)} ${money(u(l.led.eur), sym)}</small>` : ''}${l.sw && l.sw.eur ? `<small class="kt-muted kt-line-h">incl. ${esc(l.sw.parts.map(p => p.label).join(', '))} ${money(u(l.sw.eur), sym)}</small>` : ''}${l.tr ? `<small class="kt-muted kt-line-h">incl. ${l.tr} × Triade ${money(u(l.tr * catalog.thickShelves.triade), sym)}</small>` : ''}</span></div>`);
        // Its finished side panels (teal on the drawings), each a line of its own in the cabinet's finish.
        const fin = cc ? ` · ${esc(colorName(cc))}` : '';
        T.sides.filter(x => x.it === l.it).forEach(x => {
          const what = x.filler ? `Filler ${esc(codeOf(x.filler))} at the wall, with side panel` : `${x.smart ? 'Smart side panel 22 mm, to the floor' : 'Side panel 22 mm'}${x.manual ? ' (added by hand)' : x.atWall ? ' (against the wall)' : ' (exposed end)'}`;
          out.push(`<div class="kt-line kt-line-panel" data-uid="${l.it.uid}"><span>↳ ${x.side === 'L' ? 'Left' : 'Right'}: <em>${what}, ${cmIn(x.hCm)} × ${cmIn(x.dCm)}${fin}</em></span><span>${money(u(x.eur), sym)}</span></div>`);
        });
        T.niche.filter(x => x.it === l.it).forEach(x => {
          out.push(`<div class="kt-line kt-line-panel" data-uid="${l.it.uid}"><span>↳ ${x.kind === 'top' ? 'Top' : x.side === 'L' ? 'Left' : 'Right'}: <em>Smart panel 22 mm, ${cmIn(x.wCm)} × ${cmIn(x.hCm)}${fin}</em></span><span>${money(u(x.eur), sym)}</span></div>`);
        });
      });
    });
    if (out.length === 1) out.push('<p class="kt-hint">No cabinets yet. Drag one from the list onto a wall.</p>');
    $('kt-items').innerHTML = out.join('');
  }

  function renderSelection() {
    const host = $('kt-selection');
    const it = state.items.find(i => i.uid === state.selected);
    if (!it || !itemDef(it)) { host.className = 'kt-selection kt-sel-empty'; host.innerHTML = 'Click a cabinet on the floor plan or a wall drawing to see its details, finish and price here.'; return; }
    host.className = 'kt-selection'; floatSync();
    const d = itemDef(it);
    const L = wallLength(it.wall);
    const cur = d.matLabels ? famOf(it, d) : null;
    const levels = selColorOptions(it, d, '');
    host.style.display = 'flex';

    host.innerHTML = `
      <button type="button" class="kt-sel-close" id="kt-sel-close" title="Close (Esc)" aria-label="Close">×</button>
      <div class="kt-sel-name"><b>${esc(codeOf(d))}</b> ${esc(d.name)}<br><span class="kt-muted">W ${cmIn(d.widthCm)} × H ${cmIn(hCmOf(d))}${d.prices ? `, D ${esc(depthTxt(d.depth))}` : ''}; ${inch(d.heightIn)} high incl. plinth · ${esc(WALLS[it.wall].name)}${d.page ? ` · list p. ${d.page}` : ''}${d.note ? ` · ${esc(d.note)}` : ''}</span></div>
      <label>From left <span class="kt-ftin"><input type="number" id="kt-sel-x" step="0.5" min="0" value="${r1(it.x)}"><em>in</em><small class="kt-cm">${cmOf(it.x)} cm</small></span></label>
      <label>Gap to right <span class="kt-muted">${inch(Math.max(0, L - it.x - d.widthIn))}</span></label>
      ${isResizable(d) || d.thick || d.fridge || (canReduce(byId[it.id]) && catalog.specialWorks) || (canHood(d) && catalog.specialWorks) ? `<div class="kt-sel-head">Customization</div>` : ''}
      ${d.fridge ? fridgeRow(it, d) : ''}
      ${isResizable(d) ? `<label>${d.category === 'shelf' ? 'Length' : 'Width'} <span class="kt-ftin"><input type="number" id="kt-sel-w" step="0.5" min="6" value="${r1(d.widthIn)}"><em>in</em><small class="kt-cm">${cmOf(d.widthIn)} cm</small></span></label>
      ${d.category === 'shelf' ? '' : `<label>Height <span class="kt-ftin"><input type="number" id="kt-sel-h" step="0.5" min="6" value="${r1(d.heightIn)}"><em>in</em><small class="kt-cm">${cmOf(d.heightIn)} cm</small></span></label>`}` : ''}
      ${d.thick ? `<label>Depth <span class="kt-ftin"><input type="number" id="kt-sel-dp" step="0.5" min="6.7" max="47" value="${r1(d.depthCustomCm / 2.54)}"><em>in</em><small class="kt-cm">${r1(d.depthCustomCm)} cm</small></span></label>
      <label>Triade brackets <span class="kt-ftin"><input type="number" id="kt-sel-tr" step="1" min="0" max="12" value="${triadeOf(it, d)}"><em>× ${px(catalog.thickShelves.triade)}</em></span></label>
      ${thickNote(it, d)}` : ''}
      ${canReduce(byId[it.id]) && catalog.specialWorks ? `<label>Width <span class="kt-ftin"><input type="number" id="kt-sel-rw" step="0.1" min="${r1(byId[it.id].widthIn / 2)}" max="${r1(byId[it.id].widthIn)}" value="${r1(d.widthIn)}"><em>in</em><small class="kt-cm">${cmOf(d.widthIn)} cm</small></span></label>
      <p class="kt-hint">${d.reducedFromCm ? `Reduced from the ${cmIn(d.reducedFromCm)} list width to ${cmIn(d.widthCm)}, special work +${px(specialWorks(it, d).parts[0].eur)}. Cabinets can only be reduced, never made wider.` : `List width ${cmIn(d.widthCm)}, the most this unit can be. A narrower width is made to order: +${px(catalog.specialWorks.widthReduction)}${/^drawers/.test(d.kind) ? ` + ${px(catalog.specialWorks.drawerReduction)} per drawer` : ''}.`}</p>` : ''}
      ${canHood(d) && catalog.specialWorks ? `<label class="kt-check"><input type="checkbox" id="kt-sel-hood" ${it.hoodPrep ? 'checked' : ''}> Prepared for the client's own hood <span class="kt-muted">+${px(catalog.specialWorks.clientHood)}</span></label>` : ''}
      ${hasHood(d) && d.mount === 'wall' && catalog.lighting ? '<p class="kt-hint">No lighting: this unit has a hood.</p>' : ''}
      ${ledAllowed(d) ? `<div class="kt-led-row"><button type="button" id="kt-sel-led" class="${ledOn(it, d) ? 'kt-led-on' : ''}">${ledOn(it, d) ? '✕ Remove lighting' : '💡 Add lighting'}</button>${ledOn(it, d) ? `<span class="kt-muted">SKY_B LED ${cmIn(ledInfo(d).mm / 10)}: ${money(ledInfo(d).eur * multipliers().cab * discountFactor(), multipliers().sym)}, power supply added in the summary${ledAuto(it, d) && it.led !== true ? ' (standard on wall units)' : ''}</span>` : `<span class="kt-muted">SKY_B LED strip under this unit, ${px(catalog.lighting ? catalog.lighting.perM || 179 : 179)}/m</span>`}</div>` : ''}
      ${sidePanelRow(it, d)}
      ${nichePanelRow(it, d)}
      ${panelNote(it, d)}
      ${isLiftable(d) ? `<label>Bottom above floor <span class="kt-ftin"><input type="number" id="kt-sel-y" step="0.5" min="0" value="${r1(d.bottomIn)}"><em>in</em><small class="kt-cm">${cmOf(d.bottomIn)} cm</small></span></label>
      <p class="kt-hint">Drag it up or down on the wall drawing too (Alt = no snapping).</p>` : ''}
      ${d.prices ? `<label class="kt-sel-colorrow">Color / material <span class="kt-color-pick"><select id="${d.matLabels ? 'kt-sel-finish' : 'kt-sel-level'}">${levels}</select></span></label>` : ''}
      ${d.prices ? '<a class="kt-ref-a" href="assets/reference/novacucina-2026-finishes-pp8-49.pdf" target="_blank" rel="noopener">See the colors (PDF)</a>' : ''}
      ${handlePicker(it, d)}
      <div class="kt-sel-actions"><button type="button" id="kt-sel-dup">Duplicate</button>
      <button type="button" id="kt-sel-del" class="kt-danger">Remove</button></div>`;
    colorPicker(host.querySelector('#kt-sel-level, #kt-sel-finish'));
    colorPicker(host.querySelector('#kt-sel-handle'));
  }

  // Color dropdown with a search box at the top and a swatch picture for every color.
  // It drives a hidden <select> (the source of truth): picking sets its value and fires 'change'.
  const optPic = o => o && o.dataset.img ? `<img class="kt-sw kt-sw-h" src="${esc(o.dataset.img)}" alt="" loading="lazy">` : o && o.dataset.sw ? swatchImg(o.dataset.sw) : '<span class="kt-sw kt-sw-none"></span>';
  const swatchImg = code => code ? `<img class="kt-sw" src="assets/colors/${encodeURIComponent(code)}.jpg" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="kt-sw"></span>';
  document.addEventListener('pointerdown', e => {
    document.querySelectorAll('.kt-cpick.open').forEach(w => { if (!w.contains(e.target)) { w.classList.remove('open'); w.lastChild.hidden = true; } });
  });
  function colorPicker(sel) {
    if (!sel) return;
    let wrap = sel.nextElementSibling && sel.nextElementSibling.classList.contains('kt-cpick') ? sel.nextElementSibling : null;
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'kt-cpick';
      wrap.innerHTML = '<button type="button" class="kt-cpick-btn" aria-haspopup="listbox"></button><div class="kt-cpick-pop" hidden><input type="search" class="kt-cpick-q" placeholder="' + esc(sel.dataset.ph || 'Search color or code, e.g. M9016, larice, fenix') + '" autocomplete="off"><div class="kt-cpick-list" role="listbox"></div></div>';
      sel.after(wrap); sel.classList.add('kt-cpick-src');
      const btn = wrap.firstChild, pop = wrap.lastChild, q = pop.firstChild, list = pop.lastChild;
      const fill = () => {
        const words = fold(q.value).split(/\s+/).filter(Boolean);
        let html = '', n = 0;
        [...sel.children].forEach(g => {
          const opts = g.tagName === 'OPTGROUP' ? [...g.children] : [g];
          const rows = opts.filter(o => o.value !== '#' && (!words.length || words.every(w => (o.dataset.q || fold(o.textContent)).includes(w))))
            .map(o => { n++; return `<button type="button" role="option" class="kt-cpick-opt${o.value === sel.value ? ' on' : ''}" data-v="${esc(o.value)}">${optPic(o)}<span>${esc(o.textContent)}</span></button>`; });
          if (rows.length) html += (g.tagName === 'OPTGROUP' ? `<div class="kt-cpick-grp">${esc(g.label)}</div>` : '') + rows.join('');
        });
        list.innerHTML = html || '<p class="kt-hint">No color matches that search.</p>';
        return n;
      };
      const close = () => { pop.hidden = true; wrap.classList.remove('open'); };
      const pick = v => { close(); if (v !== sel.value) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); } };
      btn.addEventListener('click', () => {
        if (!pop.hidden) { close(); return; }
        document.querySelectorAll('.kt-cpick.open').forEach(w => { w.classList.remove('open'); w.lastChild.hidden = true; });
        q.value = ''; fill(); pop.hidden = false; wrap.classList.add('open'); q.focus();
        const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'center' });
      });
      q.addEventListener('input', fill);
      q.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); }
        if (e.key === 'Enter') { e.preventDefault(); const o = list.querySelector('.kt-cpick-opt'); if (o) pick(o.dataset.v); }
      });
      list.addEventListener('click', e => { const o = e.target.closest('.kt-cpick-opt'); if (o) pick(o.dataset.v); });
    }
    const o = sel.selectedOptions[0];
    wrap.firstChild.innerHTML = `${optPic(o)}<span>${esc(o ? o.textContent : 'Pick a color')}</span><i>▾</i>`;
  }
  // Color choices for the selected item, filtered by a search text.
  function selColorOptions(it, d, q) {
    const selC = colorOfItem(it, d), cur = d.matLabels ? famOf(it, d) : null;
    return d.matLabels
      ? (selC ? '' : `<option value="" selected>${esc(famLabel(cur))}, pick a color</option>`) + colorOptions(selC && selC.k, famsFor(d).map(f => f.id), q)
      : `<option value="" ${hasOwn(it) ? '' : 'selected'}>Same as overall${state.color ? ` (${esc(colorName(colorBy(state.color)))})` : ''}</option>`
        + (hasOwn(it) && !selC ? `<option value="#" selected>Price List ${it.level}, color not picked</option>` : '')
        + colorOptions(hasOwn(it) && selC ? selC.k : null, FCOLORS().filter(c => { const f = famById(c.f); return f && f.pl !== null && f.pl <= 10; }).map(c => c.f), q);
  }
  // Thick shelf: area, minimum and the largest board for its finish.
  function thickNote(it, d) {
    const T = catalog.thickShelves, i = priceIndex(it, d), m2 = d.widthCm * d.depthCustomCm / 10000;
    const lim = mm => `${r1(mm / 25.4)}" (${r1(mm / 10)} cm)`;
    const long = Math.max(d.widthCm, d.depthCustomCm) * 10, short = Math.min(d.widthCm, d.depthCustomCm) * 10, maxS = T.maxShortMm[i];
    let out = `<p class="kt-hint">${esc(catalog.materialSets.thick[i])}: ${px(T.rates[i])}/m² × ${Math.max(T.minM2, m2).toFixed(2)} m² (${(Math.max(T.minM2, m2) * 10.7639).toFixed(1)} sq ft)${m2 < T.minM2 ? ' (list minimum)' : ''}, plus Triade brackets. Depth ${cmIn(d.depthCustomCm)}.</p>`;
    if (long > T.maxLongMm + 0.5 || short > maxS + 0.5) out += `<p class="kt-hint kt-bad">Too big for one board: the largest is ${lim(T.maxLongMm)} × ${lim(maxS)}.</p>`;
    if (d.depthCustomCm < 17) out += '<p class="kt-hint kt-bad">Triade brackets need a shelf at least 17 cm (6.7") deep.</p>';
    return out;
  }
  // Which panel table prices this panel, and why.
  function panelNote(it, d) {
    if (d.category !== 'panel') return '';
    const S = catalog.smartPanels, sm = S ? smartInfo(d, it) : null, m = multipliers(), f = discountFactor();
    const tab = needsSmart(d) ? null : itemEuro(d, it.wall, priceIndex(it, d));
    if (!usesSmart(d, it)) return `<p class="kt-hint">Priced as a 22 mm front/side panel (list pp. 408–409) by height and width${sm ? `, the dearer option here (Smart panel would be ${money(sm.eur * m.cab * f, m.sym)})` : ''}.</p>`;
    if (!sm) return '<p class="kt-hint kt-bad">Pick a color: this finish has no Smart panel price.</p>';
    return `<p class="kt-hint">${tab === null ? 'Larger than the front/side panel table' : `Dearer than the front/side panel table (${money(tab * m.cab * f, m.sym)})`}, so priced as a Smart panel (ZPL, ${S.thickMm} mm, list p. ${S.page}): ${esc(sm.fam.name)} ${money(sm.rate * m.cab * f, m.sym)}/m² × ${sm.m2.toFixed(2)} m²${sm.m2 <= S.minM2 + 1e-9 ? ' (list minimum)' : ''} = <b>${money(sm.eur * m.cab * f, m.sym)}</b>.</p>`
      + (sm.tooBig ? smartLimitNote(d, sm) : '');
  }
  // Size limit of one Smart panel in this finish, said as the width (and height) the panel can have.
  function smartLimitNote(d, sm) {
    const cm = mm => r1(mm / 10), inc = mm => r1(mm / 25.4);
    const lim = mm => `${inc(mm)}" (${cm(mm)} cm)`;
    // The panel can be turned: the longer side may be up to maxLong, the shorter up to maxShort.
    const wide = d.widthCm >= d.heightCm;
    const maxW = wide ? sm.maxLong : sm.maxShort, maxH = wide ? sm.maxShort : sm.maxLong;
    const over = [d.widthCm * 10 > maxW + 0.5 ? `width ${inch(d.widthIn)} is over the ${lim(maxW)} limit` : '', d.heightCm * 10 > maxH + 0.5 ? `height ${inch(d.heightIn)} is over the ${lim(maxH)} limit` : ''].filter(Boolean);
    return `<p class="kt-hint kt-bad">Too big for one panel in this finish (${esc(sm.fam.name)}): the largest is ${lim(sm.maxLong)} × ${lim(sm.maxShort)}. ${over.length ? over.join(' and ').replace(/^./, c => c.toUpperCase()) + '.' : ''} Split it into two panels.</p>`;
  }
  // Per-cabinet handle: same as the whole kitchen, its own model (and finish), or none.
  // Elia: Push-pull is listed first among the handle options.
  const pushFirst = models => [...models].sort((a, b) => (b.shape === 'push') - (a.shape === 'push'));
  function handlePicker(it, d) {
    const HG = catalog && catalog.handles;
    if (!HG || !d.prices || !frontsOf(d).length) return '';
    const grooveK = state.style !== 'handles';
    const ov = HG.models.find(m => m.id === state.handle);
    const own = ownHandle(it) ? it.handle : '';
    const M = ownHandle(it) && it.handle !== '-' ? HG.models.find(m => m.id === it.handle) : null;
    const opts = `<option value="" ${own && !(grooveK && own === '-') ? '' : 'selected'}>Same as kitchen${grooveK ? ` (${state.grooveType === 'flat' ? 'flat' : 'classic'} groove)` : ov ? ` (${esc(ov.id)})` : ''}</option>${grooveK ? '' : `<option value="-" ${own === '-' ? 'selected' : ''}>No handle</option>`}`
      + pushFirst(HG.models).map(m => `<option value="${esc(m.id)}" data-img="${esc(m.img)}" data-q="${esc(fold(`${m.id} ${m.name} ${m.shape || ''}`))}" ${own === m.id ? 'selected' : ''}>${esc(m.id)}: ${esc(m.name)}</option>`).join('');
    const fin = M && M.finishes.length > 1 ? `<label>Handle finish <select id="kt-sel-hfin">${M.finishes.map((f, i) => `<option value="${i}" ${i === handleFinOf(it) ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>` : '';
    const H = handleModel(it), fw = frontsOf(d);
    let cost = '';
    if (H) { const m = multipliers(), f = discountFactor(); let sum = 0, np = 0; fw.forEach(w => { const p = handlePrice(w, d, it); if (p === null) np++; else sum += p; });
      cost = `<p class="kt-hint">${fw.length - np} × ${esc(H.id)} on this cabinet: ${money(sum * m.cab * f, m.sym)}${np ? ` (${np} front${np > 1 ? 's' : ''} not priced: tall doors only)` : ''}</p>`; }
    return `<label class="kt-sel-colorrow">Handle on this cabinet <span class="kt-color-pick"><select id="kt-sel-handle" data-ph="Search handle, e.g. M550, edge, bar">${opts}</select></span></label>${fin}${cost}`;
  }

  function renderAll() {
    // cm next to the room and backsplash inputs
    const cmv = { 'room-w': state.room.w, 'room-d': state.room.d, 'room-h': state.room.h, island: state.island && state.island.len, splash: +state.splashH || 0 };
    document.querySelectorAll('[data-cm-of]').forEach(el => { const v = cmv[el.dataset.cmOf]; el.textContent = v ? `= ${cmOf(v)} cm` : ''; });
    syncBaseHeights();
    const rs = $('kt-room-sum'), lay = LAYOUTS.find(l => l.id === state.layout);
    if (rs) rs.textContent = `${ftinRaw(state.room.w)} × ${ftinRaw(state.room.d)}, ${ftinRaw(state.room.h)} ceiling · ${lay ? lay.label : ''}${state.island && state.island.on ? ' + island' : ''}`;
    if (catalog && catalog.handles && state.style === 'handles') fillHandleUI();
    if (WT().length) showWorktopInfo();
    renderCatalog();
    renderFloorPlan();
    renderElevations();
    renderSelection();
    renderSummary();
    save();
  }

  // ---------------------------------------------------------------- actions
  // ---------------------------------------------------------------- printable quote
  // Builds a print-only page (#kt-print) from the current plan, then opens the browser's print dialog,
  // where "Save as PDF" gives the PDF.
  function buildPrint() {
    let host = document.getElementById('kt-print');
    if (!host) { host = document.createElement('div'); host.id = 'kt-print'; document.body.appendChild(host); }
    const txt = id => { const el = $(id); return el && el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].textContent.trim() : ''; };
    const clone = id => { const el = $(id); if (!el) return ''; const c = el.cloneNode(true); c.removeAttribute('id'); c.querySelectorAll('button, input, select').forEach(x => x.remove()); return c.outerHTML; };
    const name = ($('kt-quote-name') && $('kt-quote-name').value.trim()) || '';
    const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const HG = catalog && catalog.handles, H = HG && HG.models.find(m => m.id === state.handle);
    const opts = [
      ['Door color / material', txt('kt-level') ? `${txt('kt-level')}` : ''],
      ['Handles or groove', state.style === 'handles' ? (H ? `${H.id}: ${H.name}${H.finishes.length > 1 ? ', ' + (H.finishes[Math.min(+state.handleFin, H.finishes.length - 1)] || '') : ''}` : 'Handles (not selected)') : `${state.grooveType === 'flat' ? 'Flat groove' : 'Classic groove'}, ${txt('kt-groove-fin')}`],
      ['Plinth', catalog && catalog.plinth ? `${cmIn(10)}, ${txt('kt-plinth-fin')}` : ''],
      ['Countertop', txt('kt-counter')],
      ['Countertop edge', wtColor(state.counter) ? txt('kt-counter-edge') : ''],
      ['Backsplash', txt('kt-splash') + (wtColor(state.splash) ? `, ${state.splashH}" high` : '')],
      ['Sale group', txt('kt-dealer-type') + (+state.discount ? `, extra ${state.discount}% off` : '')],
    ].filter(r => r[1]);
    const hasItems = w => state.items.some(it => it.wall === w && itemDef(it) && itemDef(it).category !== 'room');
    const walls = [...$('kt-elevations').querySelectorAll('.kt-wall')].filter(card => hasItems(card.dataset.wall)).map(card => {
      const c = card.cloneNode(true);
      c.querySelectorAll('button, .kt-badge').forEach(x => x.remove());
      c.className = 'ktp-wall';
      const svg = c.querySelector('svg'); if (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); }
      return c.outerHTML;
    }).join('');
    const fp = $('kt-floorplan').querySelector('svg');
    let fpHtml = '';
    if (fp) { const c = fp.cloneNode(true); c.removeAttribute('width'); c.removeAttribute('height'); fpHtml = c.outerHTML; }
    host.innerHTML = `
      <header class="ktp-head"><div><h1>Kitchen estimate</h1>${name ? `<p class="ktp-name">${esc(name)}</p>` : ''}</div>
        <div class="ktp-meta"><b>Thelia Group</b><br>${esc(date)}<br>Novacucina 2026 price list</div></header>
      <section class="ktp-top">
        <div class="ktp-total"><span>Total</span><b>${esc($('kt-total').textContent)}</b>${clone('kt-breakdown')}</div>
        <div class="ktp-opts"><h2>Selections</h2><table>${opts.map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join('')}</table>${clone('kt-size')}</div>
      </section>
      ${fpHtml ? `<section class="ktp-fp"><h2>Floor plan</h2>${fpHtml}</section>` : ''}
      <section class="ktp-walls"><h2>Wall elevations</h2>${walls ? clone('kt-legend') : ''}${walls}</section>
      <section class="ktp-items">${clone('kt-items')}</section>
      <p class="ktp-disc">This is a high-level estimate based on the Novacucina 2026 list. For a precise quote, contact Thelia Group with your project details.</p>`;
  }
  // The selected-item box floats in the top-right corner whenever its own place in the right column is scrolled out of view.
  let floatSync = () => {};
  // Finished side panel buttons in the Selected box, one per side (like Add lighting).
  function sidePanelRow(it, d) {
    if (!catalog || !catalog.panels || !d.prices || NO_SIDE_PANEL.includes(d.category) || d.matLabels) return '';
    const have = exposedSides([it.wall]).filter(x => x.it === it);
    const btn = (side, label) => {
      const on = have.find(x => x.side === side);
      return `<button type="button" class="kt-sel-sp${on ? ' kt-led-on' : ''}" data-sp="${side}">${on ? `✕ Remove ${label} panel` : `＋ ${label} side panel`}</button>`;
    };
    const desc = have.map(x => `${x.side === 'L' ? 'Left' : 'Right'}: ${x.manual ? 'added by hand' : x.filler ? 'filler at the wall' : x.atWall ? 'against the wall' : 'exposed side'}`).join(' · ');
    return `<div class="kt-led-row"><span class="kt-dim-label" style="margin:4px 0 0">Finished side panels</span><div class="kt-sp-btns">${btn('L', 'left')}${btn('R', 'right')}</div><span class="kt-muted">${desc || 'None on this cabinet. Exposed ends get one automatically.'}</span></div>`;
  }
  // Appliance gap (washer/dryer niche): add or remove its left, right and top Smart panels.
  function nichePanelRow(it, d) {
    if (d.kind !== 'applspace' || !catalog || !catalog.specialWorks || !catalog.specialWorks.nicheDepthCm || !catalog.smartPanels) return '';
    const have = nichePanels([it.wall]).filter(x => x.it === it);
    const on = k => have.some(x => (k === 'T' ? x.kind === 'top' : x.side === k));
    const btn = (k, label) => `<button type="button" class="kt-sel-sp${on(k) ? ' kt-led-on' : ''}" data-np="${k}">${on(k) ? `✕ ${label}` : `＋ ${label}`}</button>`;
    return `<div class="kt-led-row"><span class="kt-dim-label" style="margin:4px 0 0">Panels around this gap</span><div class="kt-sp-btns">${btn('L', 'Left')}${btn('T', 'Top')}${btn('R', 'Right')}</div><span class="kt-muted">22 mm Smart panels, ${catalog.specialWorks.nicheDepthCm} cm deep. ${have.length ? `${have.length} on this gap.` : 'None on this gap.'}</span></div>`;
  }
  // Fridge front panel height, in inches (cm shown beside it), with the whole unit's height and what it changes.
  function fridgeRow(it, d) {
    const fIn = fridgeFrontCm(d) / 2.54, std = fridgeFrontCm(byId[it.id]);
    return `<label>Fridge front panel height <span class="kt-ftin"><input type="number" id="kt-sel-fh" step="0.25" min="${r1(FRIDGE_FRONT.min / 2.54)}" max="${r1(FRIDGE_FRONT.max / 2.54)}" value="${Math.round(fIn * 8) / 8}"><em>in</em><small class="kt-cm">${r1(fridgeFrontCm(d))} cm</small></span></label>
      <p class="kt-hint">Match the fridge's panel height from its spec sheet. The ${cmIn(d.fridge.stackCm)} stack box and its panel sit on top, so the unit is ${cmIn(d.heightCm)} high (${inch(d.heightIn)} with the plinth). The price follows the list's panel size bands.${it.fh != null ? ` <button type="button" class="kt-link" id="kt-sel-fh-reset">Back to ${cmIn(std)}</button>` : ''}</p>`;
  }
  function initFloatingSelection() {
    const anchor = $('kt-sel-anchor'), box = $('kt-selection');
    if (!anchor || !box || !('IntersectionObserver' in window)) return;
    let out = false;
    const spacer = document.createElement('div');
    anchor.after(spacer);
    floatSync = () => {
      // Elia: the box must never cover the wall drawings or the estimate summary. On wide screens the right column is
      // sticky and stops at the bottom of the wall drawings; on narrow screens the box sits below the plan. So it never floats.
      const on = false && out;
      // Keep the box's space while it floats, so the page layout (and the anchor) doesn't move.
      if (on && !box.classList.contains('kt-sel-float')) spacer.style.height = box.offsetHeight + 'px';
      if (!on) spacer.style.height = '';
      box.classList.toggle('kt-sel-float', on);
    };
    new IntersectionObserver(es => { out = !es[0].isIntersecting; floatSync(); }, { threshold: 0 }).observe(anchor);
    window.addEventListener('resize', () => floatSync());
  }
  function printQuote() {
    if (!catalog) return;
    const sel = state.selected;
    if (sel != null) { state.selected = null; renderAll(); }   // no selection outline in the printout
    buildPrint();
    if (sel != null) { state.selected = sel; renderAll(); }
    document.body.classList.add('kt-printing');
    const done = () => { document.body.classList.remove('kt-printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-kt-print]')) printQuote(); });

  function toast(msg) {
    const t = $('kt-toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function addItem(catId, wall, x) {
    const d = byId[catId]; if (!d) return;
    if (!allowedOn(d, wall)) { toast('Only base cabinets and appliances go on the island.'); return; }
    let pos = x === undefined ? appendPosition(wall, d) : placeOnWall(wall, d, x, null, state.snap);
    if (!pos) { toast('There is no room for that cabinet on this wall.'); return; }
    pushHistory();
    const it = { uid: uidCounter++, id: catId, wall, x: pos.x };
    state.items.push(it);
    state.selected = it.uid;
    state.activeWall = wall;
    if (!pos.fits) toast(`${WALLS[wall].name} is full: this cabinet runs past the end of the wall.`);
    renderAll();
  }
  function removeSelected() {
    if (state.selected == null) return;
    pushHistory();
    state.items = state.items.filter(i => i.uid !== state.selected);
    state.selected = null;
    renderAll();
  }
  function undo() {
    if (!history.length) {
      let before = null; try { before = sessionStorage.getItem(CLEAR_KEY); } catch (e) { /* blocked */ }
      if (before) {
        try { localStorage.setItem(STORAGE_KEY, before); sessionStorage.removeItem(CLEAR_KEY); sessionStorage.setItem(REOPEN_KEY, 'restored'); } catch (e) { /* blocked */ }
        location.reload(); return;
      }
      toast('Nothing to undo.'); return;
    }
    state.items = JSON.parse(history.pop());
    if (!state.items.some(i => i.uid === state.selected)) state.selected = null;
    renderAll();
  }
  function nudge(dx) {
    const it = state.items.find(i => i.uid === state.selected); if (!it) return;
    const d = itemDef(it);
    const nx = Math.max(0, r1(it.x + dx));
    if (collides(nx, d.widthIn, blockers(it.wall, d, it.uid))) { toast('Blocked by the next cabinet.'); return; }
    pushHistory(); it.x = nx; renderAll();
  }

  // ---------------------------------------------------------------- drag and drop (pointer events)
  let drag = null;
  function svgPoint(svg, cx, cy) {
    const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy;
    const m = svg.getScreenCTM(); if (!m) return null;
    return pt.matrixTransform(m.inverse());
  }
  function wallAt(cx, cy) {
    for (const w of Object.keys(elevSVG)) {
      const svg = elevSVG[w]; if (!svg || !svg.isConnected) continue;
      const r = svg.getBoundingClientRect();
      if (cx >= r.left && cx <= r.right && cy >= r.top - 10 && cy <= r.bottom + 10) return w;
    }
    return null;
  }
  function startDrag(e, kind, payload) {
    if (e.button !== undefined && e.button !== 0) return;
    drag = Object.assign({ kind, sx: e.clientX, sy: e.clientY, moved: false }, payload);
    if (window.getSelection) window.getSelection().removeAllRanges();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }
  function onMove(e) {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      document.body.classList.add('kt-dragging');
      if (drag.kind === 'new') {
        const g = document.createElement('div');
        g.className = 'kt-ghost';
        g.innerHTML = `${thumbSVG(drag.d)}<span>${esc(codeOf(drag.d))}</span>`;
        document.body.appendChild(g); drag.ghost = g;
      }
    }
    e.preventDefault();
    if (drag.ghost) { drag.ghost.style.left = `${e.clientX + 12}px`; drag.ghost.style.top = `${e.clientY + 12}px`; }
    let w, raw;
    if (drag.kind === 'fp') {
      const svg = $('kt-floorplan').querySelector('svg');
      const p = svg && svgPoint(svg, e.clientX, e.clientY);
      const hit = p && fpWallAt(p.x, p.y);
      w = hit ? hit.wall : null;
      if (hit) raw = hit.t - Math.min(Math.max(drag.offset, 0), drag.d.widthIn);
    } else w = wallAt(e.clientX, e.clientY);
    if (!w) { dragPreview = drag.kind === 'move' ? { uid: drag.uid } : null; if (drag.ghost) drag.ghost.classList.remove('over'); renderPreview(); return; }
    let d = drag.d, bottom = null;
    if (raw === undefined) {
      const p = svgPoint(elevSVG[w], e.clientX, e.clientY); if (!p) return; raw = p.x - drag.offset;
      if (drag.kind === 'move' && isLiftable(d) && drag.offY != null) {
        // vertical move: keep the grab point under the pointer, snap the top to the wall-unit line or back to the default height
        const H = state.room.h, base = byId[d.id];
        bottom = Math.max(0, Math.min(H - d.heightIn, (H - p.y) - drag.offY));
        const wallTop = catalog.dimensions.wallTopCm / 2.54;
        if (!e.altKey) {
          if (Math.abs(bottom + d.heightIn - wallTop) < 2) bottom = wallTop - d.heightIn;
          else if (Math.abs(bottom - base.bottomIn) < 2) bottom = base.bottomIn;
        }
        bottom = r1(bottom);
        d = withOverrides(base, drag.it.w, drag.it.h, bottom);
      }
    }
    const ok = allowedOn(d, w);
    const pos = ok ? placeOnWall(w, d, raw, drag.uid, state.snap && !e.altKey) : null;
    dragPreview = { wall: w, d, uid: drag.uid, x: pos ? pos.x : Math.max(0, raw), ok: !!pos && pos.fits, valid: !!pos, bottom };
    if (drag.ghost) drag.ghost.classList.toggle('over', true);
    renderPreview();
  }
  function endDrag() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    document.body.classList.remove('kt-dragging');
    if (drag && drag.ghost) drag.ghost.remove();
    drag = null;
  }
  function onCancel() { dragPreview = null; endDrag(); renderAll(); }
  function onUp() {
    if (!drag) return;
    const dr = drag, pv = dragPreview;
    dragPreview = null;
    endDrag();
    if (!dr.moved) {
      if (dr.kind === 'new') addItem(dr.d.id, state.activeWall);
      else { state.selected = dr.uid; const it = state.items.find(i => i.uid === dr.uid); if (it) state.activeWall = it.wall; renderAll(); }
      return;
    }
    if (!pv || !pv.wall) { renderAll(); return; }
    if (!pv.valid) { toast(allowedOn(dr.d, pv.wall) ? 'No room there.' : 'Only base cabinets and appliances go on the island.'); renderAll(); return; }
    if (dr.kind === 'new') { addItem(dr.d.id, pv.wall, pv.x); return; }
    const it = state.items.find(i => i.uid === dr.uid);
    if (it) {
      pushHistory();
      it.wall = pv.wall; it.x = pv.x; state.selected = it.uid; state.activeWall = pv.wall;
      if (pv.bottom != null) it.y = Math.abs(pv.bottom - byId[it.id].bottomIn) < 0.05 ? undefined : pv.bottom;
      if (!pv.ok) toast('This cabinet runs past the end of the wall.');
    }
    renderAll();
  }

  // ---------------------------------------------------------------- inputs
  function bindFtIn(prefix, get, set) {
    const ft = $(`${prefix}-ft`), inn = $(`${prefix}-in`);
    const show = () => { const v = get(); ft.value = Math.floor(v / 12); inn.value = r1(v - Math.floor(v / 12) * 12); };
    const read = () => {
      const v = (parseFloat(ft.value) || 0) * 12 + (parseFloat(inn.value) || 0);
      if (v >= 24) { set(v); renderAll(); }
    };
    ft.addEventListener('input', read); inn.addEventListener('input', read);
    ft.addEventListener('change', show); inn.addEventListener('change', show);
    show();
  }

  // Overall door color (needs the catalog): fill the grouped list and show its family and price list level.
  function fillColorSelect() {
    if (!colorBy(state.color)) {
      const c = FCOLORS().find(c => { const f = famById(c.f); return f && f.pl === +state.level; }) || FCOLORS()[0];
      state.color = c ? c.k : undefined;
    }
    $('kt-level').innerHTML = colorOptions(state.color, FCOLORS().filter(c => { const f = famById(c.f); return f && f.pl !== null; }).map(c => c.f));
    colorPicker($('kt-level'));
    showLevelColor();
  }
  function showLevelColor() {
    const c = colorBy(state.color), f = c && famById(c.f);
    $('kt-level-pl').textContent = f ? `${f.name} · Price List ${f.pl}` : '';
  }
  function initControls() {
    bindFtIn('kt-room-w', () => state.room.w, v => { state.room.w = Math.min(v, 720); });
    bindFtIn('kt-room-d', () => state.room.d, v => { state.room.d = Math.min(v, 720); });
    bindFtIn('kt-room-h', () => state.room.h, v => { state.room.h = Math.max(84, Math.min(v, 168)); });
    bindFtIn('kt-island', () => state.island.len, v => { state.island.len = Math.min(v, 480); });

    const lay = $('kt-layouts');
    const icon = id => {
      const p = { single: 'M4 4 H36', galley: 'M4 4 H36 M4 28 H36', L: 'M4 28 V4 H36', U: 'M4 28 V4 H36 V28' }[id];
      return `<svg width="40" height="32" viewBox="0 0 40 32"><rect x="2" y="2" width="36" height="28" fill="#fff" stroke="#d6cfc6"/><path d="${p}" fill="none" stroke="#463930" stroke-width="4"/></svg>`;
    };
    lay.innerHTML = LAYOUTS.map(l => `<button type="button" class="kt-layout-btn" data-layout="${l.id}">${icon(l.id)}<span>${l.label}</span></button>`).join('');
    const markLayout = () => lay.querySelectorAll('.kt-layout-btn').forEach(b => b.classList.toggle('on', b.dataset.layout === state.layout));
    lay.addEventListener('click', e => {
      const b = e.target.closest('[data-layout]'); if (!b) return;
      state.layout = b.dataset.layout;
      if (!activeWalls().includes(state.activeWall)) state.activeWall = 'w1';
      markLayout(); renderAll();
    });
    markLayout();

    const isl = $('kt-island-on');
    const showIsl = () => { $('kt-island-len-row').style.display = state.island.on ? '' : 'none'; };
    isl.checked = state.island.on; showIsl();
    isl.addEventListener('change', () => {
      state.island.on = isl.checked; showIsl();
      if (!state.island.on && state.activeWall === 'island') state.activeWall = 'w1';
      renderAll();
    });

    const lvl = $('kt-level');
    lvl.addEventListener('change', () => {
      const c = colorBy(lvl.value), f = c && famById(c.f); if (!f) return;
      state.color = c.k; state.level = f.pl; fillColorSelect(); renderAll();
    });
    $('kt-counter').addEventListener('change', e => { state.counter = e.target.value || 'none'; fillWorktopUI(); renderAll(); });
    $('kt-splash').addEventListener('change', e => { state.splash = e.target.value || 'none'; fillWorktopUI(); renderAll(); });
    $('kt-counter-edge').addEventListener('change', e => { state.counterEdge = e.target.value; showWorktopInfo(); renderAll(); });
    const simple = [['kt-dealer-type', 'dealer']];
    simple.forEach(([id, key]) => { const el = $(id); el.value = state[key]; el.addEventListener('change', () => { state[key] = el.value; renderAll(); }); });
    // One dropdown: Handles, Classic groove or Flat groove (state.style + state.grooveType underneath).
    const st = $('kt-style');
    st.value = state.style === 'handles' ? 'handles' : (state.grooveType === 'flat' ? 'flat' : 'classic');
    st.addEventListener('change', () => {
      if (st.value === 'handles') state.style = 'handles'; else { state.style = 'profiles'; state.grooveType = st.value; }
      fillHandleUI(); renderAll();
    });
    const hm = $('kt-handle-grid'), hf = $('kt-handle-fin'), gf = $('kt-groove-fin');
    hm.addEventListener('click', e => { const b = e.target.closest('[data-handle]'); if (!b) return; state.handle = b.dataset.handle; state.handlePicked = true; state.handleFin = 0; fillHandleUI(); renderAll(); });
    hf.addEventListener('change', () => { state.handleFin = +hf.value; renderAll(); });
    gf.addEventListener('change', () => { state.grooveFin = +gf.value; renderAll(); });
    const pf = $('kt-plinth-fin');
    pf.addEventListener('change', () => { state.plinthFin = +pf.value; renderAll(); });
    const sh = $('kt-splash-h'); sh.value = state.splashH;
    sh.addEventListener('input', () => { state.splashH = Math.max(0, parseFloat(sh.value) || 0); showWorktopInfo(); renderAll(); });
    const disc = $('kt-discount'); disc.value = state.discount || '';
    disc.addEventListener('input', () => { state.discount = Math.max(0, Math.min(100, parseFloat(disc.value) || 0)); renderAll(); });

    const snap = $('kt-snap'); snap.checked = state.snap;
    snap.addEventListener('change', () => { state.snap = snap.checked; save(); });
    $('kt-undo').addEventListener('click', undo);
    // Clear plan resets the whole page: room, finish and every other input, the drawing, notes and questions.
    // The plan before it is kept for this browser tab so Undo can bring it back. Connection settings stay.
    $('kt-clear').addEventListener('click', () => {
      try {
        sessionStorage.setItem(CLEAR_KEY, JSON.stringify(Object.assign({}, state, { selected: null })));
        sessionStorage.setItem(REOPEN_KEY, 'cleared');
        localStorage.removeItem(STORAGE_KEY);
      } catch (e) { /* storage blocked: the reload still resets the page */ }
      location.reload();
    });

    ['kt-width:widthFilter', 'kt-height:heightFilter'].forEach(pair => {
      const [id, key] = pair.split(':');
      $(id).addEventListener('change', e => { state[key] = e.target.value; renderCatalog(); save(); });
    });
    const depthSel = $('kt-depth'); depthSel.value = state.depthFilter;
    depthSel.addEventListener('change', () => { state.depthFilter = depthSel.value; renderCatalog(); save(); });
    const search = $('kt-search'); search.value = state.filter.q;
    search.addEventListener('input', () => { state.filter.q = search.value; renderCatalog(); });
    $('kt-chips').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]'); if (!b) return;
      state.filter.cat = b.dataset.cat; renderCatalog();
    });

    // catalog: drag or click
    $('kt-catalog').addEventListener('pointerdown', e => {
      const card = e.target.closest('[data-cat-id]'); if (!card) return;
      const d = byId[card.dataset.catId]; if (!d) return;
      e.preventDefault();
      startDrag(e, 'new', { d, offset: d.widthIn / 2 });
    });

    // elevations: drag existing items, choose wall
    $('kt-elevations').addEventListener('pointerdown', e => {
      const act = e.target.closest('[data-activate]');
      if (act) return;
      const g = e.target.closest('.kt-item');
      if (g) {
        const it = state.items.find(i => i.uid === +g.dataset.uid); if (!it) return;
        const svg = g.ownerSVGElement; const p = svgPoint(svg, e.clientX, e.clientY);
        e.preventDefault();
        const dd = itemDef(it);
        startDrag(e, 'move', { uid: it.uid, it, d: dd, offset: p ? p.x - it.x : dd.widthIn / 2, offY: p ? (state.room.h - p.y) - dd.bottomIn : null });
        return;
      }
      const card = e.target.closest('.kt-wall');
      if (card && card.dataset.wall !== state.activeWall) { state.activeWall = card.dataset.wall; state.selected = null; renderAll(); }
      else if (state.selected != null && e.target.closest('svg')) { state.selected = null; renderAll(); }
    });
    const activate = e => {
      const a = e.target.closest('[data-activate]'); if (!a) return;
      state.activeWall = a.dataset.activate; renderAll();
    };
    $('kt-elevations').addEventListener('click', activate);
    $('kt-floorplan').addEventListener('click', e => {
      if (e.target.closest('.kt-fp-item')) return; // handled by the drag code (click = select)
      activate(e);
    });
    // floor plan: drag cabinets along a wall or onto another wall
    $('kt-floorplan').addEventListener('pointerdown', e => {
      const fi = e.target.closest('.kt-fp-item'); if (!fi) return;
      const it = state.items.find(i => i.uid === +fi.dataset.uid); if (!it) return;
      const svg = fi.ownerSVGElement; const p = svgPoint(svg, e.clientX, e.clientY);
      const hit = p && fpWallAt(p.x, p.y);
      e.preventDefault();
      startDrag(e, 'fp', { uid: it.uid, d: itemDef(it), offset: hit && hit.wall === it.wall ? hit.t - it.x : itemDef(it).widthIn / 2 });
    });
    $('kt-items').addEventListener('click', e => {
      const l = e.target.closest('[data-uid]'); if (!l) return;
      const it = state.items.find(i => i.uid === +l.dataset.uid); if (!it) return;
      state.selected = it.uid; state.activeWall = it.wall; renderAll();
      const el = $('kt-elevations').querySelector(`.kt-wall[data-wall="${it.wall}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    // selection panel
    const selHost = $('kt-selection');
    selHost.addEventListener('click', e => {
      if (e.target.closest('#kt-sel-close')) { state.selected = null; renderAll(); return; }
      const npb = e.target.closest('[data-np]');
      if (npb) { const it = state.items.find(i => i.uid === state.selected); if (!it) return; const k = npb.dataset.np;
        const on = nichePanels([it.wall]).some(x => x.it === it && (k === 'T' ? x.kind === 'top' : x.side === k));
        pushHistory(); it.np = Object.assign({}, it.np, { [k]: !on }); renderAll(); return; }
      const spb = e.target.closest('.kt-sel-sp[data-sp]');
      if (spb) { const it = state.items.find(i => i.uid === state.selected); if (!it) return; const side = spb.dataset.sp;
        const on = exposedSides([it.wall]).some(x => x.it === it && x.side === side);
        pushHistory(); it.sp = Object.assign({}, it.sp, { [side]: !on }); renderAll(); return; }
      if (e.target.closest('#kt-sel-led')) { const it = state.items.find(i => i.uid === state.selected); if (!it) return; const d = itemDef(it); pushHistory(); const auto = ledAuto(it, d); it.led = ledOn(it, d) ? (auto ? false : undefined) : (auto ? undefined : true); renderAll(); return; }
      if (e.target.id === 'kt-sel-fh-reset') { const it = state.items.find(i => i.uid === state.selected); if (!it) return; pushHistory(); it.fh = undefined; renderAll(); return; }
      if (e.target.id === 'kt-sel-del') removeSelected();
      if (e.target.id === 'kt-sel-dup') {
        const it = state.items.find(i => i.uid === state.selected); if (!it) return;
        const d = itemDef(it);
        const pos = placeOnWall(it.wall, d, it.x + d.widthIn, null, false);
        if (!pos) { toast('No room for a copy on this wall.'); return; }
        pushHistory();
        const n = { uid: uidCounter++, id: it.id, wall: it.wall, x: pos.x, level: it.level, finish: it.finish, color: it.color, handle: it.handle, handleFin: it.handleFin, led: it.led, sp: it.sp ? { ...it.sp } : undefined, np: it.np ? { ...it.np } : undefined, tr: it.tr, dp: it.dp, w: it.w, h: it.h, y: it.y, fh: it.fh, rw: it.rw, hoodPrep: it.hoodPrep };
        state.items.push(n); state.selected = n.uid; renderAll();
      }
    });
    selHost.addEventListener('click', e => {
      const td = e.target.closest('[data-set-level],[data-set-finish]'); if (!td) return;
      const it = state.items.find(i => i.uid === state.selected); if (!it) return;
      pushHistory();
      if (td.dataset.setFinish) { it.finish = td.dataset.setFinish; const oc = colorBy(it.color); if (!oc || oc.f !== it.finish) it.color = undefined; }
      else { it.level = +td.dataset.setLevel; const oc = colorBy(it.color), of = oc && famById(oc.f); if (!of || of.pl !== it.level) it.color = undefined; }
      renderAll();
    });
    $('kt-breakdown').addEventListener('click', e => {
      if (!e.target.closest('[data-goto-handles]')) return;
      const g = $('kt-handle-grid'); if (g) g.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    selHost.addEventListener('change', e => {
      const it = state.items.find(i => i.uid === state.selected); if (!it) return;
      if (['kt-sel-w', 'kt-sel-h', 'kt-sel-y'].includes(e.target.id)) {
        const v = parseFloat(e.target.value); if (!(v >= 0)) { renderSelection(); return; }
        const key = { 'kt-sel-w': 'w', 'kt-sel-h': 'h', 'kt-sel-y': 'y' }[e.target.id];
        const old = it[key];
        it[key] = key === 'y' ? v : Math.max(6, v);
        const d = itemDef(it);
        const bl = blockers(it.wall, d, it.uid), L = wallLength(it.wall);
        const tooWideForWall = key === 'w' && it.x + d.widthIn > L + 0.05;
        if (tooWideForWall || collides(it.x, d.widthIn, bl) || top(d) > state.room.h + 0.05) {
          let msg = 'That size or height overlaps another item or the ceiling.';
          if (key === 'w') {
            const maxW = Math.max(0, Math.min(L, ...bl.filter(b => b.a >= it.x - 0.05).map(b => b.a)) - it.x);
            msg = `Too wide: the maximum width here is ${inch(maxW)}, up to ${bl.some(b => b.a >= it.x - 0.05 && b.a < L) && Math.min(...bl.filter(b => b.a >= it.x - 0.05).map(b => b.a)) < L ? 'the next item' : 'the end of the wall'}.`;
          } else if (top(d) > state.room.h + 0.05) {
            const maxH = state.room.h - (key === 'y' ? d.heightIn : d.bottomIn) ;
            msg = key === 'y' ? `Too high: the bottom can be at most ${inch(Math.max(0, state.room.h - d.heightIn))} above the floor.` : `Too tall: the most that fits under the ceiling is ${inch(Math.max(0, maxH))}.`;
          }
          it[key] = old; toast(msg); renderSelection(); return;
        }
        it[key] = old; pushHistory(); it[key] = key === 'y' ? v : Math.max(6, v); renderAll(); return;
      }
      if (e.target.id === 'kt-sel-fh') {
        const v = parseFloat(e.target.value), full = byId[it.id];
        if (!(v > 0) || !full.fridge) { renderSelection(); return; }
        let cm = r1(v * 2.54);
        if (cm < FRIDGE_FRONT.min || cm > FRIDGE_FRONT.max) { toast(`The fridge front panel can be ${cmIn(FRIDGE_FRONT.min)} to ${cmIn(FRIDGE_FRONT.max)} high.`); cm = Math.min(FRIDGE_FRONT.max, Math.max(FRIDGE_FRONT.min, cm)); }
        const fh = Math.abs(cm - fridgeFrontCm(full)) < 0.05 ? undefined : cm;
        const old = it.fh; it.fh = fh;
        const d = itemDef(it);
        if (top(d) > state.room.h + 0.05) {
          it.fh = old;
          toast(`Too tall for the ceiling: the front panel can be at most ${cmIn(Math.max(0, (state.room.h - d.toeIn) * 2.54 - full.fridge.stackCm))} here.`);
          renderSelection(); return;
        }
        it.fh = old; pushHistory(); it.fh = fh; renderAll(); return;
      }
      if (e.target.id === 'kt-sel-hood') { pushHistory(); it.hoodPrep = e.target.checked || undefined; renderAll(); return; }
      if (e.target.id === 'kt-sel-rw') {
        const full = byId[it.id], v = parseFloat(e.target.value);
        if (!(v > 0)) { renderSelection(); return; }
        if (v > full.widthIn + 0.05) toast(`A cabinet can only be reduced, never made wider: the most is its list width, ${cmIn(full.widthCm)}. For more, choose the next size up and reduce it.`);
        const rw = v >= full.widthIn - 0.05 ? undefined : Math.max(r1(full.widthIn / 2), v);
        const old = it.rw; it.rw = rw;
        const d = itemDef(it);
        if (it.x + d.widthIn > wallLength(it.wall) + 0.05 || collides(it.x, d.widthIn, blockers(it.wall, d, it.uid))) { it.rw = old; toast('That width overlaps another item or the end of the wall.'); renderSelection(); return; }
        it.rw = old; pushHistory(); it.rw = rw; renderAll(); return;
      }
      if (e.target.id === 'kt-sel-tr') { const v = parseInt(e.target.value, 10); pushHistory(); it.tr = v >= 0 ? Math.min(12, v) : undefined; renderAll(); return; }
      if (e.target.id === 'kt-sel-dp') { const v = parseFloat(e.target.value); if (!(v > 0)) { renderSelection(); return; } pushHistory(); it.dp = r1(Math.max(10, Math.min(120, v * 2.54))); renderAll(); return; }
      if (e.target.id === 'kt-sel-handle') { pushHistory(); it.handle = e.target.value || undefined; it.handleFin = 0; renderAll(); return; }
      if (e.target.id === 'kt-sel-hfin') { pushHistory(); it.handleFin = +e.target.value; renderAll(); return; }
      if (e.target.id === 'kt-sel-finish') { const c = colorBy(e.target.value); if (!c) return; pushHistory(); it.finish = c.f; it.color = c.k; renderAll(); }
      if (e.target.id === 'kt-sel-level') {
        const v = e.target.value; if (v === '#') return;
        pushHistory();
        if (v === '') { it.level = undefined; it.color = undefined; }
        else { const c = colorBy(v), f = c && famById(c.f); if (!f) return; it.color = c.k; it.level = f.pl; }
        renderAll();
      }
      if (e.target.id === 'kt-sel-x') {
        const d = itemDef(it);
        const nx = Math.max(0, parseFloat(e.target.value) || 0);
        if (collides(nx, d.widthIn, blockers(it.wall, d, it.uid))) { toast('That spot overlaps another cabinet.'); renderSelection(); return; }
        pushHistory(); it.x = r1(nx); renderAll();
      }
    });

    // keyboard: delete, nudge, undo (only while this tab is visible and not typing)
    document.addEventListener('keydown', e => {
      if (root.style.display === 'none') return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if (state.selected == null) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(e.shiftKey ? -6 : -0.5); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(e.shiftKey ? 6 : 0.5); }
      else if (e.key === 'Escape') { state.selected = null; renderAll(); }
    });

    // re-render when the tab becomes visible or the window resizes (elevations scale to the width)
    if (window.ResizeObserver) {
      let lastW = 0;
      new ResizeObserver(entries => {
        const w = Math.round(entries[0].contentRect.width);
        if (w && w !== lastW) { lastW = w; if (!drag) { renderFloorPlan(); renderElevations(); } }
      }).observe($('kt-elevations'));
    }
  }

  function fillHandleUI() {
    const HG = catalog && catalog.handles;
    const hr = $('kt-handle-row'), gr = $('kt-groove-row');
    if (!HG) { hr.style.display = gr.style.display = 'none'; return; }
    const hm = $('kt-handle-grid'), hf = $('kt-handle-fin'), gf = $('kt-groove-fin');
    const M = HG.models.find(m => m.id === state.handle) || null;
    const mul = multipliers(), fac = discountFactor();
    hm.innerHTML = pushFirst(HG.models).map(m => {
      const fi = m.id === state.handle ? Math.min(+state.handleFin, m.finishes.length - 1) : 0;
      const row = m.tallOnly ? m.table[0] : (m.table.find(r => r[0] >= 599) || m.table[m.table.length - 1]);
      const p = row[1][Math.min(fi, row[1].length - 1)];
      return `<button type="button" class="kt-hcard${m.id === state.handle ? ' on' : ''}" data-handle="${esc(m.id)}" title="${esc(m.name)}${m.note ? ' · ' + esc(m.note) : ''}">
        <span class="kt-himg"><img src="${esc(m.img)}" alt="${esc(m.name)}" loading="lazy"></span><b>${esc(m.id)}</b><em>${esc(m.tallOnly ? 'Tall doors only' : m.shape === 'edge' || m.shape === 'edge30' ? 'Edge profile' : m.shape === 'inset' ? 'Inset' : m.shape === 'recess' ? 'Milled into door' : m.shape === 'push' ? 'No handle' : 'Bar handle')}</em><span>${money(p * mul.cab * fac, mul.sym)}${m.tallOnly ? ' / tall door' : m.pushPull ? ' / door' : ''}</span></button>`;
    }).join('');
    $('kt-handle-info').innerHTML = M ? `<b>${esc(M.name)}</b>${M.note ? ` · ${esc(M.note)}` : ''} · list p. ${M.page}`
      : '<b class="kt-bad">Select a handle below.</b> The price is not complete until a handle is chosen.';
    $('kt-handle-info').classList.toggle('kt-need', !M);
    hm.classList.toggle('kt-need', !M);
    if (M) {
      hf.innerHTML = M.finishes.map((f, i) => `<option value="${i}">${esc(f)}</option>`).join('');
      hf.value = Math.min(+state.handleFin, M.finishes.length - 1);
    }
    hf.style.display = M && M.finishes.length > 1 ? '' : 'none';
    if (gf.options.length !== HG.grooveFinishes.length) gf.innerHTML = HG.grooveFinishes.map((f, i) => `<option value="${i}">${esc(f)}</option>`).join('');
    gf.value = state.grooveFin;
    const isH = state.style === 'handles';
    hr.style.display = isH ? '' : 'none'; gr.style.display = isH ? 'none' : '';
  }

  // ---------------------------------------------------------------- start from a drawing
  // Reads an elevation with Claude (kitchen-elevation.js) and replaces the plan with a matching one.
  const READER_URL = '';        // the Thelia drawing reader, once it is set up (see worker/README.md)
  const IMPORT_KEY = 'thelia-kitchen-import';
  let importUndo = null;

  function importCfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(IMPORT_KEY) || '{}') || {}; } catch (e) { /* ignore */ }
    return { mode: c.mode || 'proxy', url: c.url || READER_URL, passcode: c.passcode || '', key: c.key || '' };
  }
  function refreshRoomInputs() {
    ['kt-room-w', 'kt-room-d', 'kt-room-h', 'kt-island'].forEach(p => $(`${p}-ft`).dispatchEvent(new Event('change')));
    $('kt-layouts').querySelectorAll('.kt-layout-btn').forEach(b => b.classList.toggle('on', b.dataset.layout === state.layout));
    $('kt-island-on').checked = !!state.island.on;
    $('kt-island-len-row').style.display = state.island.on ? '' : 'none';
  }
  function applyImport(plan) {
    if (!plan.redo || !importUndo) importUndo = JSON.stringify(state); // a redo after answering questions keeps the first undo point
    pushHistory();
    state.layout = plan.layout;
    state.room.w = Math.min(720, Math.ceil(plan.room.w * 2 - 0.01) / 2);
    state.room.d = Math.min(720, Math.ceil(plan.room.d * 2 - 0.01) / 2);
    if (plan.room.h) state.room.h = Math.max(84, Math.min(168, Math.ceil(plan.room.h * 2 - 0.01) / 2));
    state.island = plan.island.on ? { on: true, len: Math.min(480, Math.round(plan.island.len * 2) / 2) } : { on: false, len: state.island.len };
    state.items = []; state.selected = null;
    const notes = plan.notes.slice();
    let placed = 0;
    const rowEnd = {}, groups = new Map(), topUids = new Set(), asks = [];
    plan.asks = asks;
    // Tall and base units first (then the run is filled), then wall units lined up with what is below them.
    const order = p => { const d = byId[p.id]; return d.bottomIn > 0 ? 1 : 0; };
    const list = plan.place.filter(p => byId[p.id]).sort((a, b) => order(a) - order(b) || a.xIn - b.xIn);
    // Drawn position -> placed position on a wall, from the floor units' drawn and placed edges.
    const mapX = (w, v) => {
      const pts = (rowEnd[w + 'floor'] || []).flatMap(q => [[q.a, q.pa], [q.de, q.b]]).sort((m, n) => m[0] - n[0]);
      if (!pts.length) return v;
      const hit = pts.find(([dx]) => Math.abs(dx - v) < 0.3); if (hit) return hit[1];
      if (v <= pts[0][0]) return v + pts[0][1] - pts[0][0];
      const lastP = pts[pts.length - 1]; if (v >= lastP[0]) return v + lastP[1] - lastP[0];
      const i = pts.findIndex(([dx]) => dx > v), [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return x1 - x0 < 0.05 ? y0 : y0 + (v - x0) * (y1 - y0) / (x1 - x0);
    };
    const tallTop = w => Math.max(0, ...state.items.filter(o => o.wall === w && itemDef(o).bottomIn === 0 && top(itemDef(o)) > 60).map(o => top(itemDef(o))));
    // Cabinets drawn as a matching set get one width: a list width all of them come in, close to the drawn one,
    // or else the drawn width with each one reduced to it (special work). A fixed-size appliance in the set sets it.
    const family = d => catalog.items.filter(x => x.category === d.category && x.kind === d.kind && x.depth === d.depth && x.mount === d.mount && Math.abs(x.heightCm - d.heightCm) < 0.6 && x.prices);
    const groupW = new Map();
    [...new Set(list.map(p => p.group).filter(Boolean))].forEach(g => {
      const ms = list.filter(p => p.group === g), ds = ms.map(p => byId[p.id]);
      const mean = ms.reduce((t, p) => t + p.drawnW, 0) / ms.length / 2.54;
      const fixed = ds.find(d => !canReduce(d) && !isResizable(d));
      if (fixed) { groupW.set(g, fixed.widthIn); notes.push(`${ms[0].wallName}: ${ms.length} units drawn the same width kept at the ${cmIn(fixed.widthCm)} of ${codeOf(fixed)}.`); return; }
      const sets = ds.filter(canReduce).map(d => family(d).map(x => Math.round(x.widthIn * 10) / 10));
      if (!sets.length) return;
      const common = sets[0].filter(v => sets.every(st => st.includes(v)));
      const tol = (ms.some(p => p.est) ? 4 : 0.5) / 2.54;
      const near = common.filter(v => Math.abs(v - mean) <= tol).sort((a, b) => Math.abs(a - mean) - Math.abs(b - mean))[0];
      const maxW = Math.min(...sets.map(st => Math.max(...st)));
      groupW.set(g, near != null ? near : Math.min(r1(mean), maxW));
      notes.push(mean > maxW + 0.05
        ? `${ms[0].wallName}: ${ms.length} units drawn the same width, ${cmIn(mean * 2.54)}, more than the largest list size; placed at ${cmIn(maxW * 2.54)} for now.`
        : `${ms[0].wallName}: ${ms.length} units drawn the same width kept equal at ${cmIn(groupW.get(g) * 2.54)}${near != null ? '' : ' (reduced to size, special work)'}.`);
    });
    const placeOne = p => {
      let d = byId[p.id];
      const it = { uid: uidCounter++, id: d.id, wall: p.wall, x: 0 };
      const gw = p.group && groupW.get(p.group);
      if (gw && canReduce(d)) {
        const exact = family(d).find(x => Math.abs(x.widthIn - gw) < 0.06);
        const c = exact || widerItem(d, gw);
        if (c) { it.id = c.id; if (!exact) it.rw = r1(gw); d = c; }
      }
      // Windows, doors, open spaces and shelves take the drawn size.
      if (isResizable(d)) {
        if (p.drawnW) it.w = r1(p.drawnW / 2.54);
        if (p.drawnH && (!isPanel(d) || d.category === 'panel')) it.h = r1(p.drawnH / 2.54);
      }
      // A cabinet wider than drawn is reduced to the drawn width (special work), as Novacucina does.
      if (!gw && p.reduce && canReduce(d) && p.drawnW / 2.54 < d.widthIn - 0.05) it.rw = r1(p.drawnW / 2.54);
      if (p.hoodPrep && canHood(d)) it.hoodPrep = true;
      const rows = isPanel(d) || d.category === 'room' ? [] : p.row === 'tall' ? ['floor', 'up'] : p.row === 'base' ? ['floor'] : p.row ? ['up'] : d.bottomIn > 0 ? ['up'] : top(d) > 60 ? ['floor', 'up'] : ['floor'];
      // Wall units: line them up with the floor units below (same edges as drawn), using the list size that covers the width, reduced to match (a box is never made wider).
      let mapped = null;
      if (p.aligned && rows.length === 1 && rows[0] === 'up' && d.mount === 'wall' && (rowEnd[p.wall + 'floor'] || []).length && p.drawnW) {
        const L = r1(mapX(p.wall, p.xIn)), R = r1(mapX(p.wall, p.xIn + p.drawnW / 2.54)), target = r1(R - L);
        if (target > 4) {
          mapped = L;
          if (Math.abs(target - itemDef(it).widthIn) > 0.2 && canReduce(byId[it.id])) {
            const c = widerItem(byId[it.id], target);
            if (c) { it.id = c.id; if (c.widthIn > target + 0.05) it.rw = target; else delete it.rw; }
          }
          d = byId[it.id];
        }
      }
      // Wall units, windows and panels hang at the drawn height. Wall units keep the drawn top (so tops stay level),
      // and those drawn level with a tall unit take its top.
      if (p.bottom != null && p.bottom > 0 && isLiftable(d)) {
        const dd = itemDef(it);
        let y = d.category !== 'panel' && d.mount === 'wall' && p.drawnH ? (p.bottom + p.drawnH) / 2.54 - dd.heightIn : p.bottom / 2.54;
        const tt = p.topTall && tallTop(p.wall); if (tt) y = tt - dd.heightIn;
        // never down onto what stands below it (a washer/dryer space, a base unit)
        if (d.mount === 'wall') {
          const xa = mapped != null ? mapped : p.xIn, xb = xa + dd.widthIn;
          const below = state.items.filter(o => o.wall === p.wall && itemDef(o).bottomIn === 0 && top(itemDef(o)) < 72 && o.x < xb - 0.05 && o.x + itemDef(o).widthIn > xa + 0.05);
          const floorTop = Math.max(0, ...below.map(o => top(itemDef(o))));
          if (y < floorTop) y = floorTop;
        }
        if (Math.abs(y - d.bottomIn) > 0.5) it.y = r1(y);
      }
      d = itemDef(it);
      if (!allowedOn(d, p.wall)) { notes.push(`${p.wallName}: ${codeOf(d)} can't go on the island, left out.`); return; }
      // Keep the drawn order: a unit starts no earlier than the end of the one before it in its row.
      const prev = rows.flatMap(r => rowEnd[p.wall + r] || []);
      const touching = mapped != null ? [] : prev.filter(q => Math.abs(q.de - p.xIn) < 1); // drawn right against the unit before it: keep it that way
      let after = mapped != null ? Math.max(mapped, ...prev.filter(q => q.a < p.xIn - 0.05).map(q => q.b)) : touching.length ? Math.max(...touching.map(q => q.b)) : Math.max(0, p.xIn, ...prev.filter(q => q.a < p.xIn - 0.05).map(q => q.b));
      let pos = placeOnWall(p.wall, d, after, null, false);
      // A unit of a matching set that runs out of room: take the space from a unit before it that is not in a set.
      if (pos && (Math.abs(pos.x - after) > 2 || !pos.fits) && p.group && rows.length) {
        const next = Math.min(wallLength(p.wall), ...blockers(p.wall, d, null).filter(k => k.a >= after - 0.05).map(k => k.a));
        const over = r1(after + d.widthIn - next);
        const rowIts = (rowEnd[p.wall + rows[0]] || []).map(q => state.items.find(x => x.uid === q.uid)).filter(Boolean).sort((m, n) => n.x - m.x);
        const u = over > 0 && rowIts.find(o => !groups.get(o.uid) && canReduce(byId[o.id]) && itemDef(o).widthIn - over >= byId[o.id].widthIn * 0.5);
        if (u) {
          const du = itemDef(u), oldEnd = u.x + du.widthIn;
          u.rw = r1(du.widthIn - over);
          state.items.forEach(o => { if (o.wall === p.wall && o.uid !== u.uid && o.x >= oldEnd - 0.05) o.x = r1(o.x - over); });
          Object.keys(rowEnd).filter(k => k.startsWith(p.wall)).forEach(k => rowEnd[k].forEach(q => { const o = state.items.find(x => x.uid === q.uid); if (o) { q.pa = o.x; q.b = o.x + itemDef(o).widthIn; } }));
          notes.push(`${p.wallName}: ${codeOf(du)} reduced to ${cmIn(itemDef(u).widthCm)} so the matching units after it stay equal (special work).`);
          after = r1(after - over);
          pos = placeOnWall(p.wall, d, after, null, false);
        }
      }
      // No room at the drawn spot: make it narrower to fit (width reduction), as Thelia does, if it keeps at least half its width.
      if (pos && (Math.abs(pos.x - after) > 2 || !pos.fits) && canReduce(byId[d.id] || d)) {
        const next = Math.min(wallLength(p.wall), ...blockers(p.wall, d, null).filter(k => k.a >= after - 0.05).map(k => k.a));
        const room = r1(next - after);
        if (room < d.widthIn - 0.05 && room >= byId[d.id].widthIn * 0.5) {
          const keep = it.rw; it.rw = room; d = itemDef(it);
          const p2 = placeOnWall(p.wall, d, after, null, false);
          if (p2 && Math.abs(p2.x - after) < 0.1) { pos = p2; notes.push(`${p.wallName}: ${codeOf(d)} reduced to ${cmIn(d.widthCm)} to fit the drawn space (special work).`); }
          else { if (keep != null) it.rw = keep; else delete it.rw; d = itemDef(it); }
        }
      }
      if (!pos) { notes.push(`${p.wallName}: no room left for ${codeOf(d)}, left out.`); return; }
      if (!pos.fits) notes.push(`${p.wallName}: ${codeOf(d)} does not fit and runs past the end of the wall. Move or remove it.`);
      else if (mapped == null && !touching.length && Math.abs(pos.x - p.xIn) > 2) notes.push(`${p.wallName}: ${codeOf(d)} moved ${inch(Math.abs(pos.x - p.xIn))} to fit next to its neighbours.`);
      it.x = pos.x; state.items.push(it);
      if (p.group) groups.set(it.uid, p.group);
      if (p.topTall && d.mount === 'wall') topUids.add(it.uid);
      rows.forEach(r => { (rowEnd[p.wall + r] = rowEnd[p.wall + r] || []).push({ a: p.xIn, pa: pos.x, b: pos.x + d.widthIn, de: p.xIn + (p.drawnW || d.widthCm) / 2.54, wall: p.wall, uid: it.uid, wn: p.wallName }); });
      placed++;
    };
    list.filter(p => order(p) === 0).forEach(placeOne);
    fillDrawnRuns(rowEnd, notes, 'floor', groups, plan.choices || {}, asks);
    list.filter(p => order(p) === 1).forEach(placeOne);
    fillDrawnRuns(rowEnd, notes, 'up', groups, plan.choices || {}, asks);
    const ceil = plan.ceilIn || null;
    if (ceil) capToCeiling(ceil, notes);
    alignTops(topUids, notes, ceil);
    if (ceil) fillToCeiling(plan, ceil, notes);
    state.activeWall = activeWalls()[0] === 'w2' && activeWalls().includes('w1') ? 'w1' : activeWalls()[0];
    refreshRoomInputs();
    renderAll();
    const wallsUsed = activeWalls().map(w => `${WALLS[w].name}${plan.names[w] ? ' = ' + plan.names[w] : ''}`).join(', ');
    notes.unshift(`${placed} item${placed === 1 ? '' : 's'} placed. Walls: ${wallsUsed}.`);
    $('kt-import-notes').innerHTML = notes.map(n => `<li>${esc(n)}</li>`).join('');
    $('kt-import-result').style.display = '';
  }
  // Wall and tall units share one top height (Elia): the tall units' top, raised to the next list height if a wall unit
  // can't come down that far (it would sit on a washer/dryer space or a base unit), else the top they need.
  // Nothing taller than the ceiling (Elia): tall units go down to the tallest list height that fits with the plinth,
  // wall units come down so their top is at the ceiling.
  function capToCeiling(ceil, notes) {
    state.items.forEach(o => {
      const d = itemDef(o);
      if (!d.prices || top(d) <= ceil + 0.05) return;
      if (d.bottomIn === 0) {
        const b = byId[o.id];
        const c = catalog.items.filter(x => x.category === b.category && x.kind === b.kind && x.depth === b.depth && Math.abs(x.widthCm - b.widthCm) < 0.1 && x.prices && x.heightIn <= ceil + 0.05 && /^SBM/.test(x.id) === /^SBM/.test(b.id)).sort((m, n) => n.heightIn - m.heightIn)[0];
        if (c) { o.id = c.id; notes.push(`${WALLS[o.wall].name}: ${codeOf(b)} is taller than the ${inch(ceil)} ceiling with the plinth, so ${codeOf(c)} (H${c.heightCm}) is used.`); }
        else notes.push(`${WALLS[o.wall].name}: ${codeOf(b)} is taller than the ceiling and no lower list height exists. Check it.`);
      } else if (isLiftable(byId[o.id])) o.y = r1(ceil - d.heightIn);
    });
  }
  // A wall drawn with cabinets up to the ceiling: close the space above the wall and tall units with a filler panel
  // (the drawn top panels are stretched to it, or new panels are added over each run, at most 270 cm each).
  function fillToCeiling(plan, ceil, notes) {
    Object.keys(plan.toCeiling || {}).filter(w => plan.toCeiling[w]).forEach(w => {
      const cabs = state.items.filter(o => o.wall === w && itemDef(o).prices && itemDef(o).category !== 'panel' && (itemDef(o).bottomIn > 0 ? itemDef(o).mount === 'wall' : top(itemDef(o)) > 60));
      if (!cabs.length) return;
      const T = Math.max(...cabs.map(o => top(itemDef(o))));
      const gap = r1(ceil - T);
      if (gap < 0.4) return;
      const panels = state.items.filter(o => o.wall === w && o.id === 'PANEL' && itemDef(o).bottomIn >= T - 8);
      if (panels.length) { panels.forEach(o => { o.y = T; o.h = gap; }); notes.push(`${WALLS[w].name}: top panels set to ${cmIn(gap * 2.54)} high to close the space up to the ceiling.`); return; }
      const spans = [];
      cabs.map(o => [o.x, o.x + itemDef(o).widthIn]).sort((m, n) => m[0] - n[0]).forEach(([a, b]) => {
        const l = spans[spans.length - 1];
        if (l && a <= l[1] + 0.5) l[1] = Math.max(l[1], b); else spans.push([a, b]);
      });
      let n = 0;
      spans.forEach(([a, b]) => {
        const k = Math.ceil((b - a) / (270 / 2.54)), pw = r1((b - a) / k);
        for (let i = 0; i < k; i++) { state.items.push({ uid: uidCounter++, id: 'PANEL', wall: w, x: r1(a + i * pw), w: pw, h: gap, y: T }); n++; }
      });
      notes.push(`${WALLS[w].name}: ${n} filler panel${n > 1 ? 's' : ''} ${cmIn(gap * 2.54)} high added above the cabinets up to the ceiling.`);
    });
  }
  function alignTops(uids, notes, ceil) {
    const floorTopUnder = o => {
      const d = itemDef(o), a = o.x, b = o.x + d.widthIn;
      return Math.max(0, ...state.items.filter(f => f.wall === o.wall && itemDef(f).bottomIn === 0 && top(itemDef(f)) < 72 && f.x < b - 0.05 && f.x + itemDef(f).widthIn > a + 0.05).map(f => top(itemDef(f))));
    };
    [...new Set(state.items.filter(o => uids.has(o.uid)).map(o => o.wall))].forEach(w => {
      const ups = state.items.filter(o => o.wall === w && uids.has(o.uid));
      const talls = state.items.filter(o => o.wall === w && itemDef(o).bottomIn === 0 && top(itemDef(o)) > 60 && itemDef(o).prices);
      const need = Math.max(...ups.map(o => floorTopUnder(o) + itemDef(o).heightIn));
      let T = talls.length ? Math.max(...talls.map(o => top(itemDef(o)))) : Math.max(...ups.map(o => top(itemDef(o))));
      if (talls.length && need > T + 0.3) {
        const swaps = talls.map(o => {
          const d = byId[o.id];
          const c = catalog.items.filter(x => x.category === d.category && x.kind === d.kind && x.depth === d.depth && Math.abs(x.widthCm - d.widthCm) < 0.1 && x.prices && x.heightIn > d.heightIn + 0.3 && (!ceil || x.heightIn <= ceil + 0.05) && /^SBM/.test(x.id) === /^SBM/.test(d.id)).sort((m, n) => m.heightIn - n.heightIn);
          return [o, c.find(x => x.heightIn >= need - 0.3) || c[c.length - 1]];
        });
        if (swaps.every(([, c]) => c)) {
          swaps.forEach(([o, c]) => { o.id = c.id; delete o.h; });
          T = Math.max(...talls.map(o => top(itemDef(o))));
          notes.push(`${WALLS[w].name}: tall units raised to ${cmIn(itemDef(talls[0]).heightCm)} so the wall units can line up with them.`);
        }
      }
      T = Math.max(T, need);
      if (ceil) T = Math.min(T, ceil);
      ups.forEach(o => { const d = byId[o.id]; if (isLiftable(d)) o.y = r1(T - itemDef(o).heightIn); });
      if (state.room.h < T) state.room.h = Math.min(168, Math.ceil(T * 2) / 2);
      const tT = talls.length ? Math.max(...talls.map(o => top(itemDef(o)))) : T;
      notes.push(T > tT + 0.3
        ? `${WALLS[w].name}: wall units set at ${cmIn(T * 2.54)}, higher than the tall units (${cmIn(tT * 2.54)}): they can't come lower over what stands below them, and a taller list unit would not fit under the ceiling. Check this.`
        : `${WALLS[w].name}: wall and tall units aligned at one top height, ${cmIn(T * 2.54)} from the floor.`);
    });
  }
  // Smallest list unit like `base` (same type, depth and height) at least `target` inches wide.
  function widerItem(base, target) {
    if (!canReduce(base)) return null;
    return catalog.items.filter(x => x.category === base.category && x.kind === base.kind && x.depth === base.depth && x.mount === base.mount && Math.abs(x.heightCm - base.heightCm) < 0.6 && canReduce(x) && x.widthIn >= target - 0.05)
      .sort((p, q) => p.widthIn - q.widthIn)[0] || null;
  }
  // The cabinets must fill the whole run the drawing gives. A shortfall of up to 15 cm gets a filler after the end unit.
  // A bigger one is a design choice, so the person is asked (Elia) and the recommended answer is applied meanwhile:
  //   add  - one more unit, custom-sized to the space left (the drawn units stay standard)
  //   equal - one more unit, and every unit in the run made the same width (all customized)
  //   widen - the end unit (or a matching set, equally) swapped for the next list size up, reduced to fit (customized);
  //           a box is never made wider than its list size, only reduced (Elia)
  //   leave - left open, to be filled by hand
  function fillDrawnRuns(rowEnd, notes, which, groups, choices, asks) {
    const run = k => {
      const list = rowEnd[k]; if (!list.length) return;
      const w = list[0].wall, wn = list[0].wn;
      let end = Math.min(wallLength(w), Math.max(...list.map(q => q.de)));
      const last = list.reduce((m, q) => (q.b > m.b ? q : m));
      const lastIt = state.items.find(x => x.uid === last.uid);
      if (!lastIt) return;
      const d = itemDef(lastIt);
      // The wall-unit row ending on a tall unit is the floor row's question, not a second one.
      if (which === 'up' && d.bottomIn === 0) return;
      // Up to 60 cm of free wall after the drawn run (nothing drawn there): the room allows more, so offer to fill it.
      const next = Math.min(wallLength(w), ...blockers(w, d, lastIt.uid).filter(z => z.a >= last.b - 0.05).map(z => z.a));
      const drawnEnd = end;
      // (floor row only: free wall after the wall units is usually meant to be open, e.g. a window or a hood)
      if (which === 'floor' && w !== 'island' && next - end > 15 / 2.54 && next - end <= 60 / 2.54) end = next; // smaller gaps at the wall get the automatic filler
      // The wall units over the same space follow the answer for the bases below, so the two rows stay aligned (one question per wall):
      // they run to where the bases now end.
      const below = which === 'up' && w !== 'island' && drawnEnd - last.b > 15 / 2.54 + 0.05 && asks.find(a => a.wall === w && a.row === 'floor' && a.to > last.b + 0.4);
      if (below) {
        const floorEnd = Math.max(...(rowEnd[w + 'floor'] || []).map(q => q.b), 0);
        if (below.value !== 'leave' && floorEnd > last.b + 0.4) end = Math.min(next, floorEnd);
      }
      const gap = r1(end - last.b);
      if (gap < 0.4) return;
      const fits = (dd, x, uid) => { const pos = placeOnWall(w, dd, x, uid, false); return !!pos && pos.fits && Math.abs(pos.x - x) < 0.1; };
      const sync = () => list.forEach(q => { const it = state.items.find(x => x.uid === q.uid); if (it) { q.pa = it.x; q.b = it.x + itemDef(it).widthIn; } });
      if (gap <= 15 / 2.54 + 0.05) {
        const f = wallFiller(d);
        if (f) {
          const fi = { uid: uidCounter++, id: f.id, wall: w, x: r1(last.b), w: Math.max(2 / 2.54, gap) };
          if (d.mount === 'wall' && isLiftable(f)) fi.y = d.bottomIn;
          if (fits(itemDef(fi), fi.x, null)) { state.items.push(fi); notes.push(`${wn}: ${cmIn(Math.round(gap * 2.54))} filler ${codeOf(f)} added after ${codeOf(d)} so the cabinets fill the drawn run.`); return; }
        }
      }
      const inRow = list.map(q => state.items.find(x => x.uid === q.uid)).filter(Boolean).sort((a, b) => a.x - b.x);
      const reducible = inRow.filter(o => canReduce(byId[o.id]) && (which === 'up' ? itemDef(o).bottomIn > 0 : true));
      const base = byId[lastIt.id];
      const addUnit = (width, at = last.b) => {
        const c = canReduce(base) && (catalog.items.find(x => x.category === base.category && x.kind === base.kind && x.depth === base.depth && x.mount === base.mount && Math.abs(x.heightCm - base.heightCm) < 0.6 && x.prices && Math.abs(x.widthIn - width) < 0.06) || widerItem(base, width));
        if (!c || width < c.widthIn * 0.5) return null;
        const ni = { uid: uidCounter++, id: c.id, wall: w, x: r1(at) };
        if (c.widthIn > width + 0.05) ni.rw = r1(width);
        if (lastIt.y != null) ni.y = lastIt.y;
        if (!fits(itemDef(ni), ni.x, null)) return null;
        state.items.push(ni);
        list.push({ a: last.de, pa: ni.x, b: ni.x + itemDef(ni).widthIn, de: last.de, wall: w, uid: ni.uid, wn });
        return ni;
      };
      const n = reducible.length, total = reducible.reduce((t, o) => t + itemDef(o).widthIn, 0) + gap;
      const down = v => Math.floor(v * 10 + 1e-6) / 10; // round down so the units never run past the wall
      const each = n ? down(total / (n + 1)) : 0, half = n ? down(total / (2 * n)) : 0;
      // Units drawn wider than the largest list size: they were placed at that size and the run came up short.
      const capped = list.filter(q => { const o = state.items.find(x => x.uid === q.uid); return o && !o.rw && (q.de - q.a) - (q.b - q.pa) > 2 / 2.54 && canReduce(byId[o.id]); });
      const opts = [
        capped.length && n >= 2 && canReduce(base) && half >= 30 / 2.54 ? { v: 'split', label: `Use ${2 * n} units instead of ${n}, ${cmIn(half * 2.54)} each (each list size reduced to fit, customized)` } : null,
        canReduce(base) ? { v: 'add', label: `Add 1 more unit, custom-sized to the ${cmIn(gap * 2.54)} left` } : null,
        n && canReduce(base) ? { v: 'equal', label: `Use ${n + 1} units instead of ${n}, all the same width, ${cmIn(each * 2.54)} each (customized)` } : null,
        { v: 'widen', label: 'Use the next list size up for the end unit, reduced to fit (customized)' },
        { v: 'leave', label: 'Leave the space open (I will fill it myself)' },
      ].filter(Boolean);
      let choice = choices[k] && opts.some(o => o.v === choices[k]) ? choices[k] : opts[0].v;
      if (below) {
        choice = below.value === 'leave' ? 'leave' : 'add';
        below.text = below.text.replace('How should that space be filled?', 'The wall units above have the same space and will follow your choice. How should it be filled?');
      }
      const rowLabel = which === 'up' ? 'wall units' : 'base and tall units';
      const why = capped.length ? `${capped.length === 1 ? 'one unit is' : capped.length + ' units are'} drawn about ${cmIn((capped[0].de - capped[0].a) * 2.54)} wide, more than the largest list size, ${cmIn((capped[0].b - capped[0].pa) * 2.54)}. At that size they end ${cmIn(gap * 2.54)} short of the drawn run, which goes to ${inch(end)}` : end > drawnEnd + 0.05 ? `there is ${cmIn(gap * 2.54)} of free wall after them, up to ${inch(end)}` : `the drawing has them running to ${inch(end)}, ${cmIn(gap * 2.54)} further`;
      if (!below) asks.push({ key: k, wall: w, row: which, from: last.b, to: end, text: capped.length ? `${wn}, ${rowLabel}: ${why}. How should the run be made up?` : `${wn}, ${rowLabel}: the cabinets end ${inch(last.b)} from the left, but ${why}. How should that space be filled?`, options: opts, value: choice });
      if (below && choice !== 'leave') {
        // Follow the bases below: one wall unit over each base unit in the space, same position and width.
        const snap = state.items.map(o => ({ ...o }));
        const under = state.items.filter(o => o.wall === w && itemDef(o).bottomIn === 0 && o.x >= last.b - 0.05 && o.x < end - 0.4 && canReduce(byId[o.id])).sort((m, o) => m.x - o.x);
        const stop = state.items.filter(o => o.wall === w && itemDef(o).bottomIn === 0 && o.x >= last.b - 0.05 && itemDef(o).heightIn > 60).map(o => o.x);
        const over = under.filter(o => !stop.some(x => x <= o.x + 0.05));
        const added = [];
        if (over.length && over.every(o => { const ni = addUnit(itemDef(o).widthIn, o.x); if (ni) added.push(ni); return !!ni; })) {
          sync(); notes.push(`${wn}: ${added.length} wall unit${added.length > 1 ? 's' : ''} added over the base units so the two rows stay aligned.`); return;
        }
        state.items.length = snap.length; snap.forEach((o, i) => { const cur = state.items[i]; Object.keys(cur).forEach(z => delete cur[z]); Object.assign(cur, o); });
        list.splice(0, list.length, ...list.filter(q => state.items.some(x => x.uid === q.uid)));
      }
      if (choice === 'add') {
        const ni = addUnit(gap);
        if (ni) { notes.push(`${wn}: ${codeOf(itemDef(ni))} at ${cmIn(itemDef(ni).widthCm)} added after ${codeOf(d)} so the cabinets fill the drawn run.`); return; }
        choice = 'widen';
      }
      if (choice === 'equal' || choice === 'split') {
        const count = choice === 'split' ? 2 * n : n + 1, size = choice === 'split' ? half : each;
        const snap = state.items.map(o => ({ ...o }));
        // Resize the units already there to the common width (list size reduced to fit), then add the rest at the end of the run.
        let ok = true, delta = 0, at = 0;
        inRow.forEach(o => {
          o.x = r1(o.x + delta);
          if (reducible.includes(o)) {
            const old = itemDef(o).widthIn, c = widerItem(byId[o.id], size);
            if (!c) { ok = false; return; }
            o.id = c.id; if (c.widthIn > size + 0.05) o.rw = size; else delete o.rw;
            delta += itemDef(o).widthIn - old;
          }
          at = Math.max(at, o.x + itemDef(o).widthIn);
        });
        for (let i = n; ok && i < count; i++) { const ni = addUnit(size, at); if (!ni) ok = false; else at = ni.x + itemDef(ni).widthIn; }
        ok = ok && state.items.filter(o => o.wall === w).every(o => o.x + itemDef(o).widthIn <= wallLength(w) + 0.05);
        if (ok) { sync(); notes.push(`${wn}: the run made up of ${count} units of ${cmIn(size * 2.54)} each (list sizes reduced to fit) so the cabinets fill the drawn run.`); return; }
        state.items.length = snap.length; snap.forEach((o, i) => { const cur = state.items[i]; Object.keys(cur).forEach(z => delete cur[z]); Object.assign(cur, o); });
        list.splice(0, list.length, ...list.filter(q => state.items.some(x => x.uid === q.uid)));
        choice = 'widen';
      }
      if (choice === 'widen') {
        const desc = inRow.slice().reverse();
        const single = desc.find(it => !groups.get(it.uid) && widerItem(byId[it.id], itemDef(it).widthIn + gap));
        const g = groups.get(lastIt.uid);
        const set = single ? [single] : g ? desc.filter(it => groups.get(it.uid) === g) : [];
        const before = set.map(it => codeOf(itemDef(it)));
        if (set.length && widenAll(w, set, gap / set.length, which)) {
          sync();
          notes.push(set.length === 1
            ? `${wn}: ${before[0]} replaced by the next list size up, ${codeOf(itemDef(set[0]))}, reduced to ${cmIn(itemDef(set[0]).widthCm)} so the cabinets fill the drawn run.`
            : `${wn}: the ${set.length} matching ${before[0]} units each replaced by the next list size up, reduced to ${cmIn(itemDef(set[0]).widthCm)}, so the cabinets fill the drawn run and stay equal.`);
          return;
        }
      }
      notes.push(`${wn}: the cabinets end ${inch(gap)} short of the drawn run.`);
    };
    Object.keys(rowEnd).filter(k => k.endsWith(which)).forEach(k => run(k));
  }
  function widenAll(w, set, each, which) {
    const snap = state.items.map(o => ({ ...o }));
    const inRow = o => (which === 'floor' ? itemDef(o).bottomIn === 0 : itemDef(o).bottomIn > 0) && itemDef(o).category !== 'room';
    let ok = true;
    set.slice().sort((a, b) => a.x - b.x).forEach(it => {
      if (!ok) return;
      const d0 = itemDef(it), target = r1(d0.widthIn + each), c = widerItem(byId[it.id], target);
      if (!c) { ok = false; return; }
      const oldEnd = it.x + d0.widthIn;
      it.id = c.id; if (c.widthIn > target + 0.05) it.rw = target; else delete it.rw;
      const delta = itemDef(it).widthIn - d0.widthIn;
      state.items.forEach(o => { if (o.wall === w && o.uid !== it.uid && o.x >= oldEnd - 0.05 && inRow(o)) o.x = r1(o.x + delta); });
    });
    if (ok) ok = state.items.filter(o => o.wall === w && inRow(o)).every(o => o.x + itemDef(o).widthIn <= wallLength(w) + 0.05);
    if (!ok) { state.items.forEach((o, i) => { Object.keys(o).forEach(k => delete o[k]); Object.assign(o, snap[i]); }); }
    return ok;
  }
  function runImport(layoutJson, redo) {
    if (!catalog) throw new Error('The cabinet list is still loading. Try again in a moment.');
    const plan = KTElevation.buildPlan(layoutJson, catalog.items);
    if (!plan.place.length && !layoutJson.walls.length && !plan.questions.length) throw new Error(layoutJson.notes || 'No kitchen walls were found in the drawing.');
    plan.redo = !!redo;
    plan.choices = importChoices = {};
    lastPlan = plan;
    applyImport(plan);
    showQuestions(plan.questions, plan.asks);
    return plan;
  }
  let lastPlan = null, importChoices = {};
  // Claude's questions about the drawing: the person answers and the drawing is read again with the answers.
  // The planner's own choices (how to fill a run) are answered on the spot; Claude's questions are multiple choice and need a new reading.
  let importFile = null, importHistory = [], importQs = [];
  function showQuestions(qs, asks) {
    const box = $('kt-import-qs'); if (!box) return;
    importQs = qs || []; asks = asks || [];
    box.style.display = importQs.length || asks.length ? '' : 'none';
    $('kt-import-choices').innerHTML = asks.map(a => `<li><span>${esc(a.text)}</span>${a.options.map((o, i) => `<label class="kt-check"><input type="radio" name="kt-ch-${esc(a.key)}" data-choice="${esc(a.key)}" value="${esc(o.v)}"${o.v === a.value ? ' checked' : ''}> ${esc(o.label)}${i === 0 ? ' <em>(recommended)</em>' : ''}</label>`).join('')}</li>`).join('');
    $('kt-import-qlist').start = asks.length + 1;
    $('kt-import-qlist').innerHTML = importQs.map((q, i) => `<li><span>${esc(q.question)}</span>${q.options.map((o, j) => `<label class="kt-check"><input type="radio" name="kt-q-${i}" data-q="${i}" value="${esc(o)}"${j === 0 ? ' checked' : ''}> ${esc(o)}${j === 0 ? ' <em>(used in this plan)</em>' : ''}</label>`).join('')}</li>`).join('');
    // Claude's questions need a new reading; the planner's own choices are already applied, so the button just confirms them.
    const ab = $('kt-import-answer');
    ab.style.display = (importQs.length && importFile) || asks.length ? '' : 'none';
    ab.textContent = importQs.length && importFile ? 'Redo the plan with these answers' : 'Done, use these choices';
  }
  // Re-plan from the same reading with the person's choices (no new request to Claude).
  function reapplyChoices() {
    if (!lastPlan) return;
    root.querySelectorAll('#kt-import-choices input[data-choice]:checked').forEach(r => { importChoices[r.dataset.choice] = r.value; });
    lastPlan.choices = importChoices; lastPlan.redo = true;
    applyImport(lastPlan);
    showQuestions(importQs, lastPlan.asks);
  }
  // Elia: once a drawing has been read, fold the section away (the plan is what matters now). The header says what
  // was built and whether there are choices to review; clicking it opens the section again.
  let importSrc = 'the drawing';
  const pendingChoices = () => (lastPlan && lastPlan.asks ? lastPlan.asks.length : 0) + (importQs ? importQs.length : 0);
  // Elia: fold only once there is nothing left to answer (force = the person just answered).
  function collapseImport(src, force) {
    const box = $('kt-import'); if (!box) return;
    if (!force && pendingChoices()) return;
    const n = state.items.filter(it => activeWalls().includes(it.wall)).length;
    $('kt-import-sum').innerHTML = `Plan built from ${esc(src)}: ${n} item${n === 1 ? '' : 's'}. <u>Open</u>`;
    box.open = false;
  }
  function initImport() {
    if (typeof KTElevation === 'undefined' || !$('kt-import')) return;
    const file = $('kt-import-file'), go = $('kt-import-go'), status = $('kt-import-status'), prev = $('kt-import-preview');
    const setStatus = (msg, busy, bad) => { status.textContent = msg; status.classList.toggle('busy', !!busy); status.classList.toggle('kt-bad', !!bad); };
    const cfg = importCfg();
    $('kt-import-url').value = cfg.url; $('kt-import-pass').value = cfg.passcode; $('kt-import-key').value = cfg.key;
    root.querySelectorAll('input[name="kt-import-mode"]').forEach(r => { r.checked = r.value === cfg.mode; });
    const saveCfg = () => {
      const mode = (root.querySelector('input[name="kt-import-mode"]:checked') || {}).value || 'proxy';
      const c = { mode, url: $('kt-import-url').value.trim(), passcode: $('kt-import-pass').value, key: $('kt-import-key').value.trim() };
      if (c.url === READER_URL) c.url = '';
      try { localStorage.setItem(IMPORT_KEY, JSON.stringify(c)); } catch (e) { /* ignore */ }
    };
    ['kt-import-url', 'kt-import-pass', 'kt-import-key'].forEach(id => $(id).addEventListener('change', saveCfg));
    root.querySelectorAll('input[name="kt-import-mode"]').forEach(r => r.addEventListener('change', saveCfg));

    file.addEventListener('change', () => {
      const f = file.files[0];
      go.disabled = !f;
      if (prev.src) URL.revokeObjectURL(prev.src);
      if (f && /^image\//.test(f.type)) { prev.src = URL.createObjectURL(f); prev.style.display = ''; }
      else { prev.removeAttribute('src'); prev.style.display = 'none'; }
      setStatus(f ? `${f.name} ready.` : '');
    });
    go.addEventListener('click', async () => {
      const f = file.files[0]; if (!f) return;
      go.disabled = true;
      setStatus('Reading the drawing. This usually takes 30 to 90 seconds…', true);
      try {
        importFile = f; importHistory = [];
        const layout = await KTElevation.callClaude(f, importCfg(), ($('kt-import-context') || {}).value || '');
        const plan = runImport(layout);
        setStatus(plan.questions.length ? 'Done. Claude has a few questions below: pick the answers to redo the plan, or adjust it yourself.' : 'Done. Check the plan below and adjust anything that is off.');
        importSrc = f.name; collapseImport(f.name);
      } catch (e) { setStatus(e.message || String(e), false, true); }
      go.disabled = false;
    });
    const chs = $('kt-import-choices');
    if (chs) chs.addEventListener('change', e => { if (e.target.matches('input[data-choice]')) reapplyChoices(); });
    const ans = $('kt-import-answer');
    if (ans) ans.addEventListener('click', async () => {
      if (!importQs.length || !importFile) {  // only the planner's choices: they are applied already
        root.querySelectorAll('#kt-import-choices input[data-choice]:checked').forEach(r => { importChoices[r.dataset.choice] = r.value; });
        setStatus('Choices applied. Check the plan below.');
        collapseImport(importSrc, true); return;
      }
      const answers = importQs.map((q, i) => ({ q: q.question, a: (root.querySelector(`#kt-import-qlist [data-q="${i}"]:checked`) || {}).value || q.options[0] }));
      importHistory = importHistory.concat(answers);
      ans.disabled = go.disabled = true;
      setStatus('Redoing the plan with your answers. This usually takes 30 to 90 seconds…', true);
      try {
        const layout = await KTElevation.callClaude(importFile, importCfg(), ($('kt-import-context') || {}).value || '', importHistory);
        const plan = runImport(layout, true);
        setStatus(plan.questions.length ? 'Redone with your answers. Claude has more questions below.' : 'Redone with your answers. Check the plan below.');
        collapseImport(importFile.name, !importQs.length);
      } catch (e) { setStatus(e.message || String(e), false, true); }
      ans.disabled = go.disabled = false;
    });
    $('kt-import-json-go').addEventListener('click', () => {
      try { runImport(JSON.parse($('kt-import-json').value)); setStatus('Built from the pasted layout.'); importSrc = 'the pasted layout'; collapseImport(importSrc); }
      catch (e) { setStatus(e instanceof SyntaxError ? 'That text is not valid JSON.' : (e.message || String(e)), false, true); }
    });
    $('kt-import-undo').addEventListener('click', () => {
      if (!importUndo) return;
      state = Object.assign(defaults(), JSON.parse(importUndo), { selected: null });
      importUndo = null;
      refreshRoomInputs(); renderAll();
      $('kt-import-result').style.display = 'none';
      $('kt-import-sum').textContent = ''; $('kt-import').open = true;
      setStatus('Import undone.');
    });
  }

  // ---------------------------------------------------------------- data loading
  function onData() {
    if (!catalog) return;
    byId = {};
    const dm = catalog.dimensions;
    const plinth = (catalog.plinth ? +state.plinthH : dm.plinthCm) / 2.54;
    catalog.items.forEach(d => {
      d.widthIn = d.widthCm / 2.54;
      d.depthIn = (dm.depthCm[d.depth] || 60) / 2.54;
      d.rate = d.prices ? 'list' : 'none';
      d.matLabels = d.materials && catalog.materialSets ? catalog.materialSets[d.materials] : null;
      const box = d.heightCm / 2.54;
      if (d.mount === 'wall') { d.heightIn = box; d.bottomIn = r1(dm.wallTopCm / 2.54 - box); }
      else if (d.mount === 'window') { d.heightIn = box; d.bottomIn = dm.windowSillCm / 2.54; }
      else if (d.mount === 'stack') { d.heightIn = box; d.bottomIn = r1(dm.wallTopCm / 2.54); }
      else if (d.mount === 'hung') { d.heightIn = box; d.bottomIn = r1((dm.hungBottomCm || 40) / 2.54); }
      else if (d.mount === 'feet') { const f = (d.feetCm || dm.feetCm || 2.2) / 2.54; d.heightIn = box + f; d.bottomIn = 0; d.toeIn = f; d.noPlinth = true; }
      else if (d.prices) { d.heightIn = box + plinth; d.bottomIn = 0; d.toeIn = plinth; }
      else { d.heightIn = box; d.bottomIn = 0; }
      if (d.kind === 'lcorner') d.depthIn = d.widthIn;
      d.countertop = !!d.prices && d.mount === 'floor' && d.heightCm < 100;
      byId[d.id] = d;
    });
    baseStyle = null;
    state.items = state.items.filter(it => byId[it.id]);
    fillColorSelect();
    fillHandleUI();
    fillWorktopUI();
    const pf = $('kt-plinth-fin'), prow = $('kt-plinth-row');
    if (catalog.plinth) {
      const pm = catalog.plinth.perMetre[String(state.plinthH)] || [], base = Math.min(...pm.filter(x => x > 0));
      pf.innerHTML = catalog.plinth.finishes.map((n, i) => `<option value="${i}">${esc(n)} · ${px(pm[i])}/m${pm[i] > base ? ' (upgrade)' : ''}</option>`).join('');
      pf.value = state.plinthFin; prow.style.display = '';
    } else prow.style.display = 'none';
    $('kt-placeholder-note').style.display = catalog.placeholder ? '' : 'none';
    $('kt-source-note').style.display = catalog.placeholder ? 'none' : '';
    renderAll();
  }
  function kitchenLoaded() {
    kitchenReady = typeof pricingHandles !== 'undefined' && !!pricingHandles;
    if (catalog) renderAll();
  }

  initControls();
  initFloatingSelection();
  initImport();
  // After Clear plan (or undoing it) the page reloads: open this tab again, with empty drawing inputs.
  let reopen = null; try { reopen = sessionStorage.getItem(REOPEN_KEY); sessionStorage.removeItem(REOPEN_KEY); } catch (e) { /* blocked */ }
  if (reopen) {
    ['kt-import-file', 'kt-import-context', 'kt-import-json'].forEach(id => { const el = $(id); if (el) el.value = ''; });
    window.addEventListener('load', () => {
      ['kt-import-file', 'kt-import-context', 'kt-import-json'].forEach(id => { const el = $(id); if (el) el.value = ''; });
      const go = $('kt-import-go'); if (go) go.disabled = true;
      const btn = document.querySelector('.nav-button[onclick*="kitchen-test"]'); if (btn) btn.click();
      window.scrollTo(0, 0);
      toast(reopen === 'cleared' ? 'Plan cleared and the page reset. Use Undo to bring the plan back.' : 'Plan brought back.');
    });
  }
  if (typeof PriceData !== 'undefined') {
    // Opening the tab calls PriceData.load('kitchen-test'); this applier receives the catalog.
    PriceData.register('kitchen-test', d => { catalog = d; onData(); });
    const loadPrices = () => { if (PriceData.ready('kitchen', loadPrices)) kitchenLoaded(); };
    // Load the shared kitchen price list the first time this tab is opened.
    document.querySelectorAll('.nav-button[onclick*="kitchen-test"]').forEach(btn =>
      btn.addEventListener('click', () => { loadPrices(); }));
  }
})();
