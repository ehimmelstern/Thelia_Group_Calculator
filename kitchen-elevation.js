// ==================================================================================================
// KITCHEN (TEST): START FROM A DRAWING
// Reads a kitchen elevation (image or PDF) with Claude and turns it into a plan for the planner.
//   1. callClaude(file, cfg)    -> layout JSON (walls, cabinets, x positions and sizes as drawn)
//   2. buildPlan(layout, items) -> room, wall layout and catalog cabinets for kitchen-test.js
// The two steps are separate so a layout JSON can also be pasted by hand to test step 2.
// Exposed as window.KTElevation. Has no other side effects.
// ==================================================================================================
(function (global) {
  'use strict';

  const MODEL = 'claude-opus-5-5';
  const API_URL = 'https://api.anthropic.com/v1/messages';
  const API_VERSION = '2026-10-21';

  const TYPES = ['base', 'drawers', 'sink', 'cooktop', 'oven_under', 'range', 'dishwasher', 'fridge',
    'tall_pantry', 'tall_oven', 'tall_oven_micro', 'wall', 'wall_lift', 'hood', 'corner_base', 'tall_corner',
    'filler', 'end_panel', 'open_shelf', 'window', 'door', 'gap'];

  const num = { type: 'number' };
  const numOrNull = { anyOf: [{ type: 'number' }, { type: 'null' }] };
  const strOrNull = { anyOf: [{ type: 'string' }, { type: 'null' }] };
  const obj = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });

  // What Claude must return (structured output).
  const SCHEMA = obj({
    units: { type: 'string', enum: ['cm', 'in'] },
    layout: { type: 'string', enum: ['single', 'galley', 'L', 'U'] },
    ceilingHeight: numOrNull,
    roomDepth: numOrNull,
    walls: {
      type: 'array',
      items: obj({
        label: { type: 'string' },
        isIsland: { type: 'boolean' },
        length: num,
        cornerLeft: { type: 'boolean' },
        cornerRight: { type: 'boolean' },
        items: {
          type: 'array',
          items: obj({
            type: { type: 'string', enum: TYPES },
            x: num,
            width: num,
            height: numOrNull,
            bottom: numOrNull,
            label: strOrNull,
          }),
        },
      }),
    },
    notes: { type: 'string' },
  });

  const SYSTEM = [
    'You read kitchen elevation drawings for a kitchen planner and report the layout as JSON.',
    '',
    'For each wall elevation in the drawing (and the island, if one is drawn), report:',
    '- label: the wall name used in the drawing, or "Elevation 1", "Elevation 2"...',
    '- isIsland: true only for an island or peninsula elevation.',
    '- length: the overall wall length. Use the written overall dimension when there is one; otherwise the sum of the cabinet widths and gaps.',
    '- cornerLeft / cornerRight: true when that end of the wall meets another wall that also has cabinets in this drawing (an inside corner).',
    '- items: every cabinet, appliance, window and door on that wall, as seen standing in the room facing the wall.',
    '',
    'For each item:',
    '- x: distance from the LEFT end of the wall to the item\'s left edge.',
    '- width: the written width when there is one. Otherwise measure it against the written dimensions.',
    '- height: overall height of the unit (for floor units include the toe kick, not the countertop). null if you cannot tell.',
    '- bottom: height of the unit\'s underside above the floor (0 for floor units; for wall cabinets, the gap below them). null if you cannot tell.',
    '- type: base (door base), drawers (drawer base), sink, cooktop (hob base), oven_under (oven under a hob), range (freestanding range or cooker), dishwasher, fridge, tall_pantry, tall_oven, tall_oven_micro, wall (wall cabinet with doors), wall_lift (flap or lift-up wall cabinet), hood (wall cabinet with a hood, or a hood space), corner_base (blind or L corner base), tall_corner, filler, end_panel, open_shelf, window, door (room door opening), gap (empty space you can see is meant to stay open).',
    '- label: any code or note written on the item, else null.',
    '',
    'Rules:',
    '- units: "cm" or "in", whichever the drawing uses. Report every number in those units. Convert feet-and-inches to inches.',
    '- Read written dimensions first. Only estimate from the drawing scale when a size is not written, and say which sizes you estimated in notes.',
    '- layout: single (one wall), galley (two facing walls), L (two walls meeting at a corner), U (three walls). An island does not change the layout.',
    '- roomDepth: the length of the side walls for single or galley kitchens, if shown; else null. ceilingHeight if shown; else null.',
    '- In a corner, list the corner cabinet only on the wall where its door faces; on the other wall leave that part out.',
    '- Do not invent cabinets that are not drawn. If the drawing is not a kitchen elevation, return no walls and say why in notes.',
    '- notes: one or two short sentences on anything unclear.',
  ].join('\n');

  // ---------------------------------------------------------------- reading the file
  function readAsDataURL(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  }
  // Large photos are scaled down so the request stays under the image size limit.
  async function imageBlock(file) {
    const MAX = 2400;
    const url = await readAsDataURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This image could not be opened.')); i.src = url; });
    let w = img.naturalWidth, h = img.naturalHeight;
    const scale = Math.min(1, MAX / Math.max(w, h));
    let data = url, type = file.type;
    if (scale < 1 || file.size > 3.5e6 || !/^image\/(png|jpeg|gif|webp)$/.test(type)) {
      w = Math.round(w * scale); h = Math.round(h * scale);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      data = c.toDataURL('image/jpeg', 0.9); type = 'image/jpeg';
    }
    return { type: 'image', source: { type: 'base64', media_type: type, data: data.split(',')[1] } };
  }
  async function fileBlock(file) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      if (file.size > 30e6) throw new Error('This PDF is over 30 MB. Send only the elevation pages.');
      const url = await readAsDataURL(file);
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: url.split(',')[1] } };
    }
    if (/^image\//.test(file.type)) return imageBlock(file);
    throw new Error('Upload an image (JPG, PNG) or a PDF.');
  }

  function requestBody(block) {
    return {
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [block, { type: 'text', text: 'Read this kitchen elevation and report its layout.' }] }],
    };
  }

  // cfg: { mode: 'proxy', url, passcode } or { mode: 'key', key }
  async function callClaude(file, cfg) {
    const body = requestBody(await fileBlock(file));
    let url, headers = { 'content-type': 'application/json' };
    if (cfg.mode === 'key') {
      if (!cfg.key) throw new Error('Add an API key in the connection settings first.');
      url = API_URL;
      headers['x-api-key'] = cfg.key;
      headers['anthropic-version'] = API_VERSION;
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else {
      if (!cfg.url) throw new Error('The drawing reader is not set up yet (no server address in the connection settings).');
      url = cfg.url;
      if (cfg.passcode) headers['x-thelia-passcode'] = cfg.passcode;
    }
    let res;
    try { res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) }); }
    catch (e) { throw new Error('Could not reach the drawing reader. Check the connection settings.'); }
    const out = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = out && out.error && (out.error.message || out.error);
      throw new Error(res.status === 401 || res.status === 403 ? 'The key or passcode was refused.' : `The drawing reader returned an error (${res.status})${msg ? ': ' + msg : ''}.`);
    }
    if (!out) throw new Error('The drawing reader sent an empty reply.');
    if (out.stop_reason === 'refusal') throw new Error('Claude declined to read this file.');
    if (out.stop_reason === 'max_tokens') throw new Error('The drawing had too much in it to read in one go. Try sending one elevation at a time.');
    const text = (out.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    try { return JSON.parse(text); } catch (e) { throw new Error('The reply could not be read as a layout.'); }
  }

  // ---------------------------------------------------------------- layout -> catalog cabinets
  // For each drawn type: catalog category, preferred kinds (best first), standard depth.
  function spec(type, wCm) {
    const narrow = wCm <= 50;
    switch (type) {
      case 'base': return { cat: 'base', kinds: narrow ? ['door1', 'door2'] : ['door2', 'door1'], depth: '57/61' };
      case 'drawers': return { cat: 'drawers', kinds: ['drawers3', 'drawers2', 'drawers2b', 'drawers4'], depth: '57/61' };
      case 'sink': return { cat: 'sink', kinds: narrow ? ['door1', 'door2'] : ['door2', 'door1', 'drawers2'], depth: '57/61' };
      case 'cooktop': return { cat: 'hob', kinds: ['drawers2', 'drawers3', 'door2', 'door1'], depth: '57/61' };
      case 'oven_under': return { cat: 'hob', kinds: ['ovenbase'], depth: '57/61' };
      case 'range': return { cat: 'space', kinds: ['range'], depth: '57/61' };
      case 'dishwasher': return { cat: 'appliance', kinds: ['dishwasher', 'dishwasher2'], depth: '57/61' };
      case 'fridge': return { cat: 'tallapp', kinds: ['fridgepanel'], depth: '57/61' };
      case 'tall_pantry': return { cat: 'tall', kinds: wCm <= 60 ? ['tall1', 'tall2', 'pantry'] : ['tall2w', 'tall1'], depth: '57/61' };
      case 'tall_oven': return { cat: 'tallapp', kinds: ['ovencol', 'ovencol1'], depth: '57/61' };
      case 'tall_oven_micro': return { cat: 'tallapp', kinds: ['ovenmicro1', 'ovencol'], depth: '57/61' };
      case 'wall': return { cat: 'wall', kinds: narrow ? ['wdoor1', 'wdoor2'] : ['wdoor2', 'wdoor1'], depth: '34' };
      case 'wall_lift': return { cat: 'wall', kinds: ['wlift', 'wlift2', 'wdoor2'], depth: '34' };
      case 'hood': return { cat: 'wallhood', kinds: ['hood', 'hood2', 'hoodlift'], depth: '34' };
      case 'corner_base': return { cat: 'corner', kinds: ['corner', 'lcorner'], depth: '57/61' };
      case 'tall_corner': return { cat: 'tallcorner', kinds: ['corner', 'lcorner'], depth: '57/61' };
      case 'filler': return { cat: 'filler', kinds: ['filler'], depth: null };
      case 'open_shelf': return { cat: 'shelf', kinds: ['shelf'], depth: null, only: 'SHELF-S' };
      case 'window': return { cat: 'room', kinds: ['window'], depth: null };
      case 'door': return { cat: 'room', kinds: ['door'], depth: null };
      default: return null;
    }
  }
  const PLINTH_CM = 10;
  // Overall height of a catalog unit as it would be drawn (floor units stand on the plinth).
  const drawnH = d => d.heightCm + (d.mount === 'floor' && d.prices ? PLINTH_CM : 0);
  const DEFAULT_H = { base: 89, drawers: 89, sink: 89, cooktop: 89, oven_under: 89, dishwasher: 89, corner_base: 89, tall_pantry: 228, tall_oven: 228, tall_oven_micro: 228, fridge: 228, tall_corner: 228, wall: 79, wall_lift: 60, hood: 60 };

  function pickItem(items, el, wCm, hCm, bottomCm) {
    const s = spec(el.type, wCm);
    if (!s) return null;
    let pool = items.filter(d => d.category === s.cat && s.kinds.includes(d.kind) && (!s.only || d.id === s.only));
    if (el.type === 'filler') {
      const mount = bottomCm != null && bottomCm > 100 ? 'wall' : 'floor';
      const m = pool.filter(d => d.mount === mount); if (m.length) pool = m;
    }
    if (!pool.length) return null;
    const hWant = hCm != null ? hCm : DEFAULT_H[el.type];
    let best = null;
    pool.forEach(d => {
      let score = Math.abs(d.widthCm - wCm) * 2;
      score += s.kinds.indexOf(d.kind) * 6;
      if (s.depth && d.depth !== s.depth) score += 20;
      if (hWant != null && d.category !== 'room' && d.category !== 'shelf') score += Math.abs(drawnH(d) - hWant) * 0.6;
      if (!d.prices && !['room', 'space', 'shelf'].includes(d.category)) score += 40;
      if (!best || score < best.score) best = { d, score };
    });
    return best.d;
  }

  // Which planner wall each drawn elevation becomes (planner walls: w1 back, w2 left, w3 right, w4 front).
  // Elevations are drawn standing in the room: the left wall meets the back wall at its RIGHT end,
  // the right wall meets it at its LEFT end.
  function assignWalls(layout, walls) {
    const runs = walls.filter(w => !w.isIsland);
    const map = new Map();
    const take = (w, id) => { if (w && !map.has(w) && ![...map.values()].includes(id)) map.set(w, id); };
    if (layout === 'U' && runs.length >= 3) {
      take(runs.find(w => w.cornerLeft && w.cornerRight), 'w1');
      take(runs.find(w => !map.has(w) && w.cornerRight && !w.cornerLeft), 'w2');
      take(runs.find(w => !map.has(w) && w.cornerLeft && !w.cornerRight), 'w3');
      ['w2', 'w1', 'w3'].forEach(id => take(runs.find(w => !map.has(w)), id));
    } else if (layout === 'L' && runs.length >= 2) {
      take(runs.find(w => w.cornerLeft && !w.cornerRight), 'w1');
      take(runs.find(w => !map.has(w) && w.cornerRight && !w.cornerLeft), 'w2');
      ['w1', 'w2'].forEach(id => take(runs.find(w => !map.has(w)), id));
    } else if (layout === 'galley' && runs.length >= 2) {
      take(runs[0], 'w1'); take(runs[1], 'w4');
    } else take(runs[0], 'w1');
    const island = walls.find(w => w.isIsland);
    if (island) map.set(island, 'island');
    return map;
  }

  const LAYOUT_WALLS = { single: ['w1'], galley: ['w1', 'w4'], L: ['w1', 'w2'], U: ['w1', 'w2', 'w3'] };

  // layout: the JSON from callClaude (or pasted). items: catalog items from data/kitchen-test.json.
  // Returns { layout, room: {w, d, h} (inches, h may be null), island: {on, len}, walls: {w1: [...]},
  //           place: [{ id, wall, xIn, label, drawnW, usedW }], notes: [] }
  function buildPlan(layout, items) {
    if (!layout || !Array.isArray(layout.walls)) throw new Error('The layout has no walls.');
    const toCm = layout.units === 'in' ? v => v * 2.54 : v => v;
    const toIn = v => toCm(v) / 2.54;
    const fmt = cm => layout.units === 'in' ? `${Math.round(cm / 2.54 * 10) / 10}"` : `${Math.round(cm * 10) / 10} cm`;
    const notes = [];
    const runs = layout.walls.filter(w => !w.isIsland);
    let lay = LAYOUT_WALLS[layout.layout] ? layout.layout : 'single';
    const need = { single: 1, galley: 2, L: 2, U: 3 }[lay];
    if (runs.length < need) {
      lay = runs.length >= 3 ? 'U' : runs.length === 2 ? 'L' : 'single';
      notes.push(`The drawing has ${runs.length} wall elevation${runs.length === 1 ? '' : 's'}, so the plan uses the ${lay === 'single' ? 'single wall' : lay + '-shape'} layout.`);
    }
    if (runs.length > need && runs.length > 3) notes.push(`Only the first walls were used: the planner has room for ${LAYOUT_WALLS[lay].length}.`);
    const map = assignWalls(lay, layout.walls);
    const lenOf = id => { for (const [w, v] of map) if (v === id) return toIn(w.length); return 0; };

    const room = { w: Math.max(lenOf('w1'), lenOf('w4'), 24), d: 0, h: null };
    room.d = Math.max(lenOf('w2'), lenOf('w3'));
    if (!room.d) room.d = layout.roomDepth ? toIn(layout.roomDepth) : (lay === 'galley' ? 120 : Math.max(120, room.w * 0.8));
    room.d = Math.max(room.d, 24);
    if (layout.ceilingHeight) room.h = toIn(layout.ceilingHeight);
    const islandWall = [...map].find(([, v]) => v === 'island');
    const island = islandWall ? { on: true, len: Math.max(24, toIn(islandWall[0].length)) } : { on: false };

    const place = [], skipped = {};
    for (const [w, wallId] of map) {
      const name = w.label || wallId;
      (w.items || []).slice().sort((a, b) => a.x - b.x).forEach(el => {
        if (el.type === 'gap') return;
        if (el.type === 'end_panel') { skipped.end = (skipped.end || 0) + 1; return; }
        const wCm = toCm(el.width), hCm = el.height != null ? toCm(el.height) : null, bCm = el.bottom != null ? toCm(el.bottom) : null;
        const d = pickItem(items, el, wCm, hCm, bCm);
        if (!d) { notes.push(`${name}: no catalog match for the ${el.type.replace(/_/g, ' ')} at ${fmt(toCm(el.x))}, left out.`); return; }
        if (Math.abs(d.widthCm - wCm) > 1.5 && !['shelf', 'room', 'space'].includes(d.category))
          notes.push(`${name}: ${fmt(wCm)} ${el.type.replace(/_/g, ' ')} drawn, closest list size is ${fmt(d.widthCm)} (${d.code}).`);
        if (wallId === 'island' && (d.mount !== 'floor' || drawnH(d) > 102 || d.category === 'corner' || d.category === 'space')) {
          notes.push(`${name}: ${d.code} can't go on the island in the planner, left out.`); return;
        }
        place.push({ id: d.id, wall: wallId, xIn: toIn(el.x), label: el.label || null, drawnW: wCm, drawnH: hCm, bottom: bCm, usedW: d.widthCm, wallName: name });
      });
    }
    if (skipped.end) notes.push(`End panels drawn (${skipped.end}) were left out: the planner adds side panels to exposed cabinet sides by itself.`);
    if (layout.notes) notes.push(`From the drawing: ${layout.notes}`);
    const names = {}; for (const [w, v] of map) names[v] = w.label || '';
    return { layout: lay, room, island, place, notes, names };
  }

  global.KTElevation = { MODEL, SCHEMA, SYSTEM, TYPES, requestBody, callClaude, buildPlan, pickItem, assignWalls };
})(typeof window !== 'undefined' ? window : globalThis);
