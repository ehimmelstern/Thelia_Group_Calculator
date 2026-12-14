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
    'tall_pantry', 'tall_broom', 'tall_oven', 'tall_oven_micro', 'wall', 'wall_lift', 'hood', 'corner_base', 'tall_corner',
    'filler', 'end_panel', 'top_panel', 'appliance_space', 'open_shelf', 'window', 'door', 'gap'];
  const ROWS = ['base', 'wall', 'tall', 'top'];

  const num = { type: 'number' };
  const numOrNull = { anyOf: [{ type: 'number' }, { type: 'null' }] };
  const strOrNull = { anyOf: [{ type: 'string' }, { type: 'null' }] };
  const intOrNull = { anyOf: [{ type: 'integer' }, { type: 'null' }] };
  const obj = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });

  // What Claude must return (structured output).
  const SCHEMA = obj({
    units: { type: 'string', enum: ['mm', 'cm', 'in'] },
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
            callout: strOrNull,
            row: { type: 'string', enum: ROWS },
            type: { type: 'string', enum: TYPES },
            doors: intOrNull,
            sized: { type: 'string', enum: ['written', 'estimated'] },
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
    questions: { type: 'array', items: obj({ question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } }) },
  });

  const SYSTEM = [
    'You read kitchen elevation drawings for a kitchen planner and report the layout as JSON.',
    'Accuracy matters more than completeness: a unit you report that is not in the drawing is worse than a unit you miss.',
    '',
    'HOW TO READ THE DRAWING',
    '1. Units: most drawings are in mm (e.g. 450, 389, 762, 2450). Report units "mm", "cm" or "in" as the drawing uses, and every number in those units. Convert feet-and-inches to inches.',
    '2. Dimension chains: the chain along the top usually gives the widths of the upper row (wall units / top panels); the chain along the bottom gives the base row. Each segment is one unit or one gap. Widths and x positions come from adding up the chain segments from the left end. Use these numbers, not your own estimate. Small segments (2-25 mm) are panels or fillers, not cabinets.',
    '3. Height marks on the side (e.g. 100, 890, 1520, 2450, 2797) give where each row starts and ends: plinth top, counter, underside of the wall units, top of the wall units, ceiling. Use them for height and bottom.',
    '4. Unit callouts: some drawings put a number on every unit and panel (circled numbers, 1, 2, 3...). Then report exactly one item per numbered callout, put the number in callout, and do not report any unit that has no number of its own. Material or finish tags (codes such as WD-4, APP-1, PS-1, LAM-1, PL-2) are NOT unit callouts: there, find the units from the door and drawer outlines and the dimensions, and use callout null.',
    '4b. Architect drawings may show several elevations, a floor plan and a legend on one sheet, often in feet-and-inches. Read only the kitchen elevations; use the plan only to tell which walls meet at corners. A panelled appliance (fridge, freezer, dishwasher with a cabinet-style front) is still an appliance: tags like APP, REF, FRZ or DW mark them.',
    '5. Count doors from the vertical split lines inside the unit outline: one leaf = 1 door, a centre split = 2 doors. Put the count in doors (null for drawers, appliances, panels).',
    '6. Empty wall areas, splashbacks and countertops produce no item. But a space marked EMPTY, W/D, washer, dryer or similar under or between cabinets is an appliance_space.',
    '7. Sketches with only an overall dimension: measure each unit against that overall dimension (proportionally) and set sized "estimated". Set sized "written" only when the unit\'s own width is written on the drawing.',
    '',
    'FOR EACH WALL ELEVATION (and the island, if one is drawn), report:',
    '- label: the wall name used in the drawing, or "Elevation 1", "Elevation 2"...',
    '- isIsland: true only for an island or peninsula elevation.',
    '- length: the overall wall length = the sum of a full dimension chain.',
    '- cornerLeft / cornerRight: true when that end of the wall meets another wall that also has cabinets in this drawing (an inside corner).',
    '- items: every unit, appliance, panel, window and door on that wall, as seen standing in the room facing the wall.',
    '',
    'FOR EACH ITEM:',
    '- row: base (stands on the floor, up to the counter), tall (floor to the top of the wall units), wall (hangs above the counter), top (panels, fillers or boxes above the wall units or tall units, up to the ceiling).',
    '- x: distance from the LEFT end of the wall to the item\'s left edge. width: its width.',
    '- height: overall height (floor units include the plinth / toe kick, not the countertop). bottom: height of its underside above the floor (0 for floor units). null only if truly unknown.',
    '- type, one of:',
    '  base (door base; a thin base about 1 ft / 30 cm wide or less is still a base, not a filler), drawers (drawer base), sink (base under the sink: taps or a sink drawn above it), cooktop (base under a hob), oven_under (built-in oven in a base, hob above),',
    '  range (freestanding range or cooker), dishwasher (integrated dishwasher: a base-row front that is one plain panel with no drawer or door split, usually next to the sink, often 450 or 600/610 mm wide, often with a dishwasher symbol or the letters DW),',
    '  fridge, appliance_space (washer, dryer, stacked washer-dryer or a freestanding appliance: an open space with no cabinet), tall_pantry, tall_broom (tall broom / utility cupboard, one full-height door, empty inside), tall_oven, tall_oven_micro, corner_base, tall_corner,',
    '  wall (wall cabinet with doors), wall_lift (flap / lift-up wall cabinet), hood (a wall cabinet above the cooktop, oven or range: it has the hood built in),',
    '  top_panel (any panel, filler or bulkhead in the top row above the wall units or tall units; report each one with its own width, height and bottom),',
    '  filler (narrow filler strip in the base or wall row), end_panel (side panel at the end of a run or beside a tall unit),',
    '  open_shelf, window, door (room door opening), gap.',
    '- label: any code or note written on the item, else null.',
    '',
    'OTHER RULES:',
    '- layout: single (one wall), galley (two facing walls), L (two walls meeting at a corner), U (three walls). An island does not change the layout.',
    '- ceilingHeight: the highest height mark if it is the ceiling or the top of the kitchen; else null. roomDepth: the length of the side walls for single or galley kitchens, if shown; else null.',
    '- In a corner, list the corner cabinet only on the wall where its door faces; on the other wall leave that part out.',
    '- If the drawing is not a kitchen elevation, return no walls and say why in notes.',
    '- notes: one or two short sentences on anything unclear or estimated.',
    '- questions: if a design decision is unclear and would change the layout (for example the ceiling height is not given, or a unit type is ambiguous), ask up to 3 short, specific multiple-choice questions. Each has a question and 2 to 4 options: short, distinct answers the person can pick, with the one you used in your layout first. Never ask an open question. Still return your best layout. Leave the list empty when nothing needs asking, and do not ask again what earlier answers already settled.',
    '- Do not ask whether to add fillers or panels for the height when cabinets reach it on their own (the planner closes any space above cabinets drawn to the ceiling automatically). Ask about height only when a real gap remains that the drawing does not explain. Never ask about widths, how many units make up a run, how to split or fill a run, fillers or panels: the planner checks the sizes against the price list and asks the person about those itself. List each unit at the width drawn, even if it seems too wide for one cabinet. Only ask what the planner cannot work out from sizes, such as a unit type, an appliance, or a missing ceiling height. Fewer questions are better: ask only when the answer would change the plan.',
    '- Cabinets must fit the room: with the 10 cm plinth, tall units are never taller than the ceiling, and the cabinets plus fillers fill the whole width that is drawn with cabinets.',
    '',
    'NOTES FROM THE PERSON UPLOADING:',
    '- The message may include notes from the person who uploaded the drawing (for example "the two tall units are one 60 cm broom cabinet" or "wall units over the washer are 67 deep"). Follow them: where they differ from what you read in the drawing, the notes win. Change the items to match (merge, split, resize or retype them), keep the rest as drawn, and say in notes how you applied them.',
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

  // history: earlier questions and the person's answers, sent back so Claude can finish the layout.
  function requestBody(block, notes, history) {
    const ask = 'Read this kitchen elevation and report its layout.' + (notes && notes.trim() ? '\n\nNotes from the person uploading it (follow these):\n' + notes.trim().slice(0, 2000) : '')
      + (history && history.length ? '\n\nYou asked these questions about this drawing; here are the answers (follow them):\n' + history.map(h => `Q: ${h.q}\nA: ${h.a || '(no answer)'}`).join('\n').slice(0, 4000) : '');
    return {
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [block, { type: 'text', text: ask }] }],
    };
  }

  // cfg: { mode: 'proxy', url, passcode } or { mode: 'key', key }
  async function callClaude(file, cfg, notes, history) {
    const body = requestBody(await fileBlock(file), notes, history);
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
  const PULLOUT_MAX_CM = 36;
  function spec(type, wCm, doors, deep) {
    const narrow = doors ? doors === 1 : wCm <= 50;
    switch (type) {
      // Elia: a very thin base (about 1 ft, up to 36 cm / 14") is a pull-out (basket) unit, at the nearest list width.
      case 'base': return wCm <= PULLOUT_MAX_CM ? { cat: 'base', kinds: ['pullout'], depth: '57/61', avoid: /^D[KR]/, snap: true }
        : { cat: 'base', kinds: narrow ? ['door1', 'door2'] : ['door2', 'door1'], depth: '57/61' };
      case 'drawers': return { cat: 'drawers', kinds: ['drawers3', 'drawers2', 'drawers2b', 'drawers4'], depth: '57/61' };
      case 'sink': return { cat: 'sink', kinds: narrow ? ['door1', 'door2'] : ['door2', 'door1', 'drawers2'], depth: '57/61' };
      case 'cooktop': return { cat: 'hob', kinds: ['drawers2', 'drawers3', 'door2', 'door1'], depth: '57/61' };
      case 'oven_under': return { cat: 'hob', kinds: ['ovenbase'], depth: '57/61' };
      case 'range': return { cat: 'space', kinds: ['range'], depth: '57/61' };
      // The dishwasher front is the panel that covers an integrated dishwasher; prefer the plain door (SX) over door + filler (SY).
      case 'dishwasher': return { cat: ['appliance', 'usa'], kinds: ['dishwasher', 'dishwasher2'], depth: '57/61', avoid: /^SY/ };
      case 'fridge': return { cat: 'tallapp', kinds: ['fridgepanel'], depth: '57/61' };
      case 'tall_broom': return { cat: 'tall', kinds: ['tall1'], depth: '57/61', prefer: /^SBM/ };
      case 'tall_pantry': return { cat: 'tall', kinds: wCm <= 60 ? ['tall1', 'tall2', 'pantry'] : ['tall2w', 'tall1'], depth: '57/61', avoid: /^SBM/ }; // SBM = broom unit, chosen by hand
      case 'tall_oven': return { cat: 'tallapp', kinds: ['ovencol', 'ovencol1'], depth: '57/61' };
      case 'tall_oven_micro': return { cat: 'tallapp', kinds: ['ovenmicro1', 'ovencol'], depth: '57/61' };
      case 'wall': return { cat: 'wall', kinds: narrow ? ['wdoor1', 'wdoor2'] : ['wdoor2', 'wdoor1'], depth: deep ? '67' : '34' };
      case 'wall_lift': return { cat: 'wall', kinds: ['wlift', 'wlift2', 'wdoor2'], depth: deep ? '67' : '34' };
      case 'appliance_space': return { cat: 'space', kinds: ['applspace'], depth: null, only: 'SPACE-APPL', free: true };
      case 'hood': return { cat: 'wallhood', kinds: doors === 1 ? ['hood', 'hood2', 'hoodlift'] : doors === 2 ? ['hood2', 'hood', 'hoodlift'] : ['hood', 'hood2', 'hoodlift'], depth: '34' };
      case 'top_panel': return { cat: 'panel', kinds: ['panel'], depth: null, only: 'PANEL', free: true };
      case 'corner_base': return { cat: 'corner', kinds: ['corner', 'lcorner'], depth: '57/61' };
      case 'tall_corner': return { cat: 'tallcorner', kinds: ['corner', 'lcorner'], depth: '57/61' };
      case 'filler': return { cat: 'filler', kinds: ['filler'], depth: null };
      case 'open_shelf': return { cat: 'shelf', kinds: ['shelf'], depth: null, only: 'SHELF-S', free: true };
      case 'window': return { cat: 'room', kinds: ['window'], depth: null, free: true };
      case 'door': return { cat: 'room', kinds: ['door'], depth: null, free: true };
      default: return null;
    }
  }
  // Reduce to the drawn width only when that width is written on the drawing; a width measured from a
  // sketch snaps to the nearest list width instead (the leftover becomes a filler at the wall).
  const isReducible = (el, s) => !!s && !s.free && el.sized !== 'estimated' && !['fridge', 'filler', 'dishwasher', 'range', 'end_panel', 'appliance_space'].includes(el.type);
  const PLINTH_CM = 10;
  // Overall height of a catalog unit as it would be drawn (floor units stand on the plinth).
  const drawnH = d => d.heightCm + (d.mount === 'floor' && d.prices ? PLINTH_CM : 0);
  const DEFAULT_H = { base: 89, drawers: 89, sink: 89, cooktop: 89, oven_under: 89, dishwasher: 89, corner_base: 89, tall_pantry: 228, tall_broom: 228, tall_oven: 228, tall_oven_micro: 228, fridge: 228, tall_corner: 228, wall: 79, wall_lift: 60, hood: 60 };

  function pickItem(items, el, wCm, hCm, bottomCm) {
    const s = spec(el.type, wCm, el.doors, el.deep);
    if (!s) return null;
    s.reducible = isReducible(el, s) && !s.snap;
    const cats = [].concat(s.cat);
    let pool = items.filter(d => cats.includes(d.category) && s.kinds.includes(d.kind) && (!s.only || d.id === s.only));
    if (el.type === 'filler') {
      const mount = el.row === 'wall' || el.row === 'top' || (bottomCm != null && bottomCm > 100) ? 'wall' : 'floor';
      const m = pool.filter(d => d.mount === mount); if (m.length) pool = m;
    }
    if (!pool.length) return null;
    // Never taller than the ceiling (with the plinth).
    if (el.ceilCm) { const fit = pool.filter(d => d.mount !== 'floor' || drawnH(d) <= el.ceilCm + 0.5); if (fit.length) pool = fit; }
    const hWant = hCm != null ? hCm : DEFAULT_H[el.type];
    let best = null;
    pool.forEach(d => {
      // Novacucina makes a cabinet narrower to order (width reduction), never wider: take the next list width up
      // and reduce it. A narrower unit would leave a gap, so it is a last resort.
      const diff = d.widthCm - wCm;
      // A width measured from a sketch: nearest list width, leaning narrower so the run still fits (a filler closes the gap).
      let score = s.reducible ? (diff >= -0.5 ? diff * 0.8 : 60 - diff * 3) : el.sized === 'estimated' && !s.free ? (diff > 0 ? diff * 2.5 : -diff * 1.5) : Math.abs(diff) * 2;
      score += s.kinds.indexOf(d.kind) * (el.doors ? 15 : 6);
      if (s.avoid && s.avoid.test(d.id)) score += 3;
      if (s.prefer && !s.prefer.test(d.id)) score += 40;
      if (s.depth && d.depth !== s.depth) score += 20;
      if (hWant != null && !s.free) score += Math.abs(drawnH(d) - hWant) * 0.6;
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

  // A wall cabinet over a cooktop, oven or range is the hood unit.
  function hoodRule(walls, notes, fmt, toCm) {
    walls.forEach(w => {
      const its = w.items || [];
      its.forEach(el => { if (el.type === 'hood') { el.type = 'wall'; } });
      // Wall units over a washer/dryer or fridge are the 67 cm deep ones (as on Thelia's laundry and fridge orders).
      const tallApp = its.filter(el => ['appliance_space', 'fridge'].includes(el.type));
      its.forEach(el => {
        if (!['wall', 'wall_lift'].includes(el.type)) return;
        if (tallApp.some(c => Math.min(el.x + el.width, c.x + c.width) - Math.max(el.x, c.x) >= 0.5 * Math.min(el.width, c.width))) el.deep = true;
      });
      const cook = its.filter(el => ['cooktop', 'range', 'oven_under'].includes(el.type));
      its.forEach(el => {
        if (!['wall', 'wall_lift'].includes(el.type)) return;
        const over = cook.some(c => Math.min(el.x + el.width, c.x + c.width) - Math.max(el.x, c.x) >= 0.5 * Math.min(el.width, c.width));
        if (over) {
          el.hoodPrep = true;
          notes.push(`${w.label || 'Wall'}: the wall unit over the cooktop at ${fmt(toCm(el.x))} is prepared for the client's hood.`);
        }
      });
    });
  }

  // Keep the drawing's symmetry (Elia): cabinets drawn the same width stay the same width, wall-unit edges that line up
  // with the floor units below stay lined up, and tops that line up (wall units with each other or with tall units)
  // stay lined up. Works in drawing units; tolerances are wider for sketches measured by eye.
  const CABS = ['base', 'drawers', 'sink', 'cooktop', 'oven_under', 'range', 'dishwasher', 'fridge', 'tall_pantry', 'tall_broom', 'tall_oven',
    'tall_oven_micro', 'wall', 'wall_lift', 'corner_base', 'tall_corner', 'appliance_space'];
  const isUpper = el => ['wall', 'wall_lift'].includes(el.type) || el.row === 'wall';
  function clusters(list, val, tol) {
    const out = []; let cur = [];
    list.slice().sort((a, b) => val(a) - val(b)).forEach(el => {
      if (cur.length && val(el) - val(cur[0]) > tol(el)) { out.push(cur); cur = []; }
      cur.push(el);
    });
    if (cur.length) out.push(cur);
    return out.filter(c => c.length > 1);
  }
  function symmetryRule(walls, toCm) {
    const perCm = 1 / toCm(1);
    let gid = 0;
    walls.forEach(w => {
      const its = (w.items || []).filter(el => CABS.includes(el.type) && el.width > 0);
      if (!its.length) return;
      const est = its.some(el => el.sized === 'estimated');
      const tolW = el => (est ? Math.max(2.5, toCm(el.width) * 0.05) : 1) * perCm;
      // 1. Equal widths: one width per set (base/tall row and wall row separately).
      [its.filter(el => !isUpper(el)), its.filter(isUpper)].forEach(row => clusters(row, el => +el.width, tolW).forEach(c => {
        const m = c.reduce((t, el) => t + +el.width, 0) / c.length, g = ++gid;
        c.forEach(el => { el.width = m; el.group = g; });
      }));
      // 2. Wall units line up with the edges of the floor units below.
      const floor = its.filter(el => !isUpper(el));
      const edges = floor.flatMap(el => [+el.x, +el.x + +el.width]);
      its.filter(isUpper).forEach(el => {
        const tol = (est ? Math.max(4, toCm(el.width) * 0.08) : 0.3) * perCm;
        const near = v => edges.reduce((b, e) => (Math.abs(e - v) <= tol && (b == null || Math.abs(e - v) < Math.abs(b - v)) ? e : b), null);
        const L = near(+el.x), R = near(+el.x + +el.width);
        if (L != null && R != null && R > L) { el.x = L; el.width = R - L; el.aligned = true; }
        else if (L != null) { el.width = +el.width + (+el.x - L); el.x = L; el.aligned = true; }
        else if (R != null) { el.width = R - +el.x; el.aligned = true; }
      });
      // 3. Tops: wall units level with a tall unit's top, or with each other, share one top.
      const topOf = el => (el.bottom != null && el.height != null) ? +el.bottom + +el.height : null;
      const tolT = (est ? 5 : 2) * perCm;
      const tallTop = Math.max(-1, ...floor.filter(el => el.row === 'tall' || /^tall|fridge/.test(el.type)).map(topOf).filter(v => v != null));
      const ups = its.filter(el => isUpper(el) && topOf(el) != null);
      // All wall and tall units share one top unless a dimensioned drawing clearly gives a different one (Elia).
      ups.forEach(el => { if (est || (tallTop > 0 && Math.abs(topOf(el) - tallTop) <= tolT)) { if (tallTop > 0) el.bottom = tallTop - el.height; el.topTall = true; } });
      clusters(ups.filter(el => !el.topTall), topOf, () => tolT).forEach(c => {
        const t = Math.max(...c.map(topOf));
        c.forEach(el => { el.bottom = t - el.height; });
      });
    });
  }

  // layout: the JSON from callClaude (or pasted). items: catalog items from data/kitchen-test.json.
  // Returns { layout, room: {w, d, h} (inches, h may be null), island: {on, len}, walls: {w1: [...]},
  //           place: [{ id, wall, xIn, label, drawnW, usedW }], notes: [] }
  function buildPlan(layout, items) {
    if (!layout || !Array.isArray(layout.walls)) throw new Error('The layout has no walls.');
    const toCm = layout.units === 'in' ? v => v * 2.54 : layout.units === 'mm' ? v => v / 10 : v => v;
    const toIn = v => toCm(v) / 2.54;
    const fmt = cm => layout.units === 'in' ? `${Math.round(cm / 2.54 * 10) / 10}"` : layout.units === 'mm' ? `${Math.round(cm * 10)} mm` : `${Math.round(cm * 10) / 10} cm`;
    // Wall length is at least as long as what is drawn on it.
    layout.walls.forEach(w => {
      const ext = (w.items || []).reduce((m, el) => Math.max(m, (+el.x || 0) + (+el.width || 0)), 0);
      w.length = Math.max(+w.length || 0, ext);
    });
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
    hoodRule(layout.walls, notes, fmt, toCm);
    symmetryRule(layout.walls, toCm);
    const lenOf = id => { for (const [w, v] of map) if (v === id) return toIn(w.length); return 0; };

    const room = { w: Math.max(lenOf('w1'), lenOf('w4'), 24), d: 0, h: null };
    room.d = Math.max(lenOf('w2'), lenOf('w3'));
    if (!room.d) room.d = layout.roomDepth ? toIn(layout.roomDepth) : (lay === 'galley' ? 120 : Math.max(120, room.w * 0.8));
    room.d = Math.max(room.d, 24);
    if (layout.ceilingHeight) room.h = toIn(layout.ceilingHeight);
    const topOf = el => (el.bottom != null && el.height != null) ? toIn(el.bottom + el.height) : 0;
    const highest = layout.walls.reduce((m, w) => (w.items || []).reduce((mm, el) => Math.max(mm, topOf(el)), m), 0);
    if (highest && (!room.h || room.h < highest)) room.h = highest;
    const islandWall = [...map].find(([, v]) => v === 'island');
    const island = islandWall ? { on: true, len: Math.max(24, toIn(islandWall[0].length)) } : { on: false };

    const place = [], skipped = {};
    for (const [w, wallId] of map) {
      const name = w.label || wallId;
      (w.items || []).slice().sort((a, b) => a.x - b.x).forEach(el => {
        if (el.type === 'gap') return;
        if (el.type === 'end_panel') { skipped.end = (skipped.end || 0) + 1; return; }
        if (el.type === 'top_panel') skipped.top = (skipped.top || 0) + 1;
        const wCm = toCm(el.width), hCm = el.height != null ? toCm(el.height) : null, bCm = el.bottom != null ? toCm(el.bottom) : null;
        if (layout.ceilingHeight) el.ceilCm = toCm(layout.ceilingHeight);
        const d = pickItem(items, el, wCm, hCm, bCm);
        if (!d) { notes.push(`${name}: no catalog match for the ${el.type.replace(/_/g, ' ')} at ${fmt(toCm(el.x))}, left out.`); return; }
        const sp = spec(el.type, wCm, el.doors, el.deep), reducible = isReducible(el, sp) && !sp.snap;
        if (d.kind === 'pullout' && el.type === 'base') notes.push(`${name}: the ${fmt(wCm)} base is a thin unit, so it is planned as a pull-out (${d.code}).`);
        if (el.group || el.aligned) { /* sized in the planner to keep the drawing's symmetry */ }
        else if (reducible && d.widthCm > wCm + 0.5) notes.push(`${name}: ${d.code} (${fmt(d.widthCm)}) reduced to the drawn ${fmt(wCm)} (special work).`);
        else if (Math.abs(d.widthCm - wCm) > 1.5 && !['shelf', 'room', 'space', 'panel'].includes(d.category))
          notes.push(`${name}: ${fmt(wCm)} ${el.type.replace(/_/g, ' ')} drawn, closest list size is ${fmt(d.widthCm)} (${d.code}).`);
        if (wallId === 'island' && (d.mount !== 'floor' || drawnH(d) > 102 || d.category === 'corner' || d.category === 'space')) {
          notes.push(`${name}: ${d.code} can't go on the island in the planner, left out.`); return;
        }
        place.push({ id: d.id, wall: wallId, xIn: toIn(el.x), label: el.label || null, drawnW: wCm, drawnH: hCm, bottom: bCm, usedW: d.widthCm, wallName: name, row: el.row || null, reduce: reducible, hoodPrep: !!el.hoodPrep, group: el.group || null, aligned: !!el.aligned, topTall: !!el.topTall, est: el.sized === 'estimated' });
      });
    }
    if (skipped.top) notes.push(`${skipped.top} top panel${skipped.top === 1 ? '' : 's'} above the wall units placed as custom panels at the drawn size.`);
    if (skipped.end) notes.push(`End panels drawn (${skipped.end}) were left out: the planner adds side panels to exposed cabinet sides by itself.`);
    if (layout.notes) notes.push(`From the drawing: ${layout.notes}`);
    const names = {}; for (const [w, v] of map) names[v] = w.label || '';
    // Walls drawn with cabinets (or top panels) up to the ceiling: the planner closes any gap left above with a filler panel.
    const ceilIn = layout.ceilingHeight ? toIn(layout.ceilingHeight) : null;
    const toCeiling = {};
    if (ceilIn) for (const [w, wallId] of map) toCeiling[wallId] = (w.items || []).some(el => el.type !== 'window' && el.type !== 'door' && topOf(el) >= ceilIn - 1);
    return { layout: lay, room, island, place, notes, names, ceilIn, toCeiling, questions: Array.isArray(layout.questions) ? layout.questions.map(q => (typeof q === 'string' ? { question: q, options: [] } : q)).filter(q => q && q.question && Array.isArray(q.options) && q.options.filter(o => typeof o === 'string' && o.trim()).length >= 2).map(q => ({ question: q.question, options: q.options.filter(o => typeof o === 'string' && o.trim()).slice(0, 4) })) : [] };
  }

  global.KTElevation = { MODEL, SCHEMA, SYSTEM, TYPES, requestBody, callClaude, buildPlan, pickItem, assignWalls };
})(typeof window !== 'undefined' ? window : globalThis);
