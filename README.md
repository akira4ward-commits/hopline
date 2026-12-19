# Hopline

A quiet, ad-free transit web app for the Bay Area: trips, nearby departures, lines and favorites.
Plain HTML, CSS and JavaScript. No build step, no account, no tracking.

Run it locally: `python3 -m http.server 8765`, then open http://localhost:8765.

- `app.js`: screens, routing and live data. `app.css`: styling. `sw.js`: offline shell (HTTPS only).
- `data/lines.json`: line names, colors and the stops each line serves. Agencies change service a few times a year; rebuild it with `tools/build_lines.py`.
- Transit data: [Transitous](https://transitous.org/sources/). Its [usage policy](https://transitous.org/api/) requires apps to be open source, non-commercial and light on requests, with contact details on the site.
- Maps: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- License: MIT for the code in this repo. Transit and map data keep their own licenses.
