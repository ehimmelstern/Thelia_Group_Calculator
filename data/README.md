# Price data

Each calculator reads its prices from one file here. The page fetches a file the first time its tab is opened.

| File | Calculator | What's in it |
|---|---|---|
| `discount.json` | Discount Calculator | Dealer discount matrix, retail/designer/builder multipliers, duty multipliers per brand |
| `kitchen.json` | Kitchen (Novacucina) | Handles/profiles price levels, shelves, fridge panels, countertops, lighting, dealer multipliers |
| `bathroom.json` | Bathroom (Puntotre) | Vanity, Gres and Ocritech price tables, handle and sink surcharges, dealer multipliers |
| `door.json` | Door (Barausse) | Door price rows, frame/filling/hinge surcharges, handles, locks, dealer multipliers |
| `floor.json` | Floor (Laguna Superfici) | Floor prices per width/grade/color, finishing add-ons, dealer multipliers |
| `kitchen-test.json` | Kitchen (test) planner | Cabinet catalog from the Novacucina 2026 price list: code, size, depth and the catalog price (EUR) for each finish level 0–10. Add-ons (toe kick, profiles, countertop) and multipliers still come from `kitchen.json`. |

To change a price, edit the number in the right file and keep it valid JSON (no trailing commas, no comments).
New options still need a matching `<option>` in `index.html`.

The page must be opened over http(s), e.g. GitHub Pages or `python3 -m http.server`. Opening `index.html` straight from disk blocks these files from loading.

These files are as public as the rest of the site: anyone with the site URL can open them directly.
