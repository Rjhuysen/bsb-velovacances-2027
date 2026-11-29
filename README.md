# BSB velovacances 2027

Shortlist of holiday houses for 20–27 June 2027 (8 guests) on a map. Friends can vote 👍/👎 and add houses by pasting an Airbnb link.

- `index.html`, `app.js`, `style.css`: the page (Leaflet map, no build step)
- `config.js`: trip dates and the Firebase config that turns on shared votes and adding houses
- `data/houses.json`: the starting houses
- `scripts/enrich.py` + `.github/workflows/enrich.yml`: every ~15 min, fetches photos, location, rooms and nearby towns/drive times for newly added houses
- `database.rules.json`: rules to paste into Firebase Realtime Database → Rules
