const TRIP = window.TRIP;
const PIC = "https://a0.muscache.com/im/pictures/";
const FB_VER = "10.12.2";
const $ = (s) => document.querySelector(s);

// ---------- small helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nights = Math.round((new Date(TRIP.checkOut) - new Date(TRIP.checkIn)) / 864e5);
const eur = (n) => "€" + Math.round(n).toLocaleString("en-US");
const fmtMin = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`);
const img = (p, w) => (p.startsWith("http") ? p : PIC + p) + `?im_w=${w}`;
const listingId = (url) => (String(url).match(/airbnb\.[a-z.]+\/(?:[a-z-]+\/)?rooms\/(?:plus\/)?(\d+)/i) || [])[1];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 3200);
}

// ---------- state ----------
const voterId = store.get("voterId", null) || (() => { const id = "v" + Math.random().toString(36).slice(2, 12); store.set("voterId", id); return id; })();
const state = {
  seed: {}, remote: {}, votes: {}, selected: null, hover: null,
  sort: store.get("sort", "votes"), shared: false, db: null, fb: null,
};
const houses = () => {
  const all = { ...state.seed };
  for (const [k, v] of Object.entries(state.remote)) {
    if ((v.trip || "jun2027") !== TRIP.id) continue; // the database is shared with other trip pages
    all[k] = { ...(all[k] || {}), ...v, _remote: !state.seed[k] };
  }
  return all;
};
function tally(id) {
  const v = state.votes[id] || {};
  let up = 0, down = 0;
  for (const x of Object.values(v)) { if (x > 0) up++; else if (x < 0) down++; }
  return { up, down, score: up - down, mine: v[voterId] || 0 };
}

// ---------- header ----------
document.title = TRIP.title;
$("#title").textContent = TRIP.title;
{
  const f = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  $("#tripSub").textContent = `${f(TRIP.checkIn)} – ${f(TRIP.checkOut)} ${TRIP.checkIn.slice(0, 4)} · ${nights} nights · ${TRIP.guests} guests`;
}

// ---------- sidebar toggle ----------
const mobile = () => matchMedia("(max-width: 760px)").matches;
function setList(show) {
  document.body.classList.toggle("list-hidden", !show);
  $("#menuBtn").setAttribute("aria-expanded", String(show));
  setTimeout(() => map.invalidateSize(), 280);
}
$("#menuBtn").onclick = () => setList(document.body.classList.contains("list-hidden"));
if (mobile()) document.body.classList.add("list-hidden");

// ---------- map ----------
const map = L.map("map", { zoomControl: false, attributionControl: true }).setView([44.3, 3.2], 6);
L.control.zoom({ position: "bottomright" }).addTo(map);
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
L.tileLayer(ESRI + "World_Topo_Map/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 19,
  attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, FAO, NOAA, USGS, &copy; OpenStreetMap contributors',
}).addTo(map);
const markers = {};
let fitted = false;

function pinHtml(h, id) {
  const t = tally(id);
  const sc = t.score === 0 ? "" : `<span class="sc ${t.score > 0 ? "pos" : "neg"}">${t.score > 0 ? "+" : ""}${t.score}</span>`;
  return `<div class="pin">${h.price ? eur(h.price) : "🏠"}${sc}</div>`;
}
function renderMarkers() {
  const all = houses();
  for (const id of Object.keys(markers)) if (!all[id] || all[id].lat == null) { markers[id].remove(); delete markers[id]; }
  for (const [id, h] of Object.entries(all)) {
    if (h.lat == null) continue;
    const cls = "pin-wrap" + (state.selected === id ? " active" : "") + (state.hover === id ? " hover" : "");
    const icon = L.divIcon({ className: cls, html: pinHtml(h, id), iconSize: null });
    if (!markers[id]) {
      markers[id] = L.marker([h.lat, h.lng], { icon, riseOnHover: true, keyboard: true, title: h.title || "" })
        .addTo(map).on("click", () => select(id, false))
        .on("mouseover", () => setHover(id)).on("mouseout", () => setHover(null));
    } else { markers[id].setIcon(icon); markers[id].setLatLng([h.lat, h.lng]); }
    markers[id].setZIndexOffset(state.selected === id ? 1000 : 0);
  }
  const pts = Object.values(all).filter((h) => h.lat != null).map((h) => [h.lat, h.lng]);
  if (!fitted && pts.length) { map.fitBounds(pts, { padding: [60, 60], maxZoom: 11 }); fitted = true; }
}
function setHover(id) {
  if (state.hover === id) return;
  state.hover = id;
  document.querySelectorAll(".card").forEach((c) => c.classList.toggle("hover", c.dataset.id === id));
  renderMarkers();
}

// ---------- list ----------
function sorted() {
  const arr = Object.entries(houses());
  const s = state.sort;
  arr.sort(([a, x], [b, y]) => {
    if (s === "price") return (x.price || 1e9) - (y.price || 1e9);
    if (s === "rating") return (y.rating || 0) - (x.rating || 0);
    if (s === "newest") return (y.createdAt || 0) - (x.createdAt || 0);
    return tally(b).score - tally(a).score || tally(b).up - tally(a).up || (x.createdAt || 0) - (y.createdAt || 0);
  });
  return arr;
}
function voteHtml(id, big) {
  const t = tally(id);
  return `<div class="votes${big ? " big" : ""}" data-id="${id}">
    <button class="up${t.mine > 0 ? " on" : ""}" data-v="1" aria-label="Upvote" title="Upvote (${t.up})">
      <svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 4l8 10h-5v6H9v-6H4z" fill="currentColor"/></svg></button>
    <span class="score" title="${t.up} up · ${t.down} down">${t.score > 0 ? "+" : ""}${t.score}</span>
    <button class="down${t.mine < 0 ? " on" : ""}" data-v="-1" aria-label="Downvote" title="Downvote (${t.down})">
      <svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 20L4 10h5V4h6v6h5z" fill="currentColor"/></svg></button>
  </div>`;
}
function statusBadge(h) {
  if (h.status === "pending") return `<span class="badge pending">⏳ fetching details…</span>`;
  if (h.status === "failed") return `<span class="badge failed">details unavailable</span>`;
  return h.rating ? `<span class="badge"><span class="star">★ ${h.rating.toFixed(2).replace(/0$/, "")}</span>${h.reviews ? ` · ${h.reviews} reviews` : ""}</span>` : "";
}
function renderList() {
  const arr = sorted();
  $("#count").textContent = arr.length;
  $("#countLbl").textContent = arr.length === 1 ? "house" : "houses";
  $("#list").innerHTML = arr.length ? arr.map(([id, h]) => {
    const ph = h.photos && h.photos[0];
    const near = (TRIP.nearby === false ? [] : h.nearby || []).slice(0, 3).map((n) => `<b>${esc(n.name)}</b> ${fmtMin(n.min)}`).join(" · ");
    const facts = [h.bedrooms && `${h.bedrooms} bedrooms`, h.beds && `${h.beds} beds`, h.baths && `${h.baths} bath${h.baths == 1 ? "" : "s"}`].filter(Boolean).join(" · ");
    return `<li class="card${state.selected === id ? " active" : ""}" data-id="${id}" tabindex="0">
      ${ph ? `<img class="thumb" loading="lazy" src="${img(ph, 240)}" alt="">` : `<div class="thumb">🏠</div>`}
      <div class="card-body">
        <div class="card-title">${esc(h.title || "New house")}</div>
        <div class="card-loc">${esc(h.location || h.url || "")}</div>
        ${facts ? `<div class="facts">${facts}</div>` : ""}
        ${h.price ? `<div class="price-line"><span class="price">${eur(h.price)}</span><span class="pp">${eur(h.price / TRIP.guests / nights)} pp/night</span></div>` : `<div class="pp">price not set</div>`}
        ${near ? `<div class="near">🚗 ${near}</div>` : ""}
        ${h.terrain && TRIP.cycling !== false ? `<div class="near">🚴 <b>${esc(h.terrain.label)}</b> · ${h.terrain.min}–${h.terrain.max} m around</div>` : ""}
        <div class="card-foot">${statusBadge(h) || "<span></span>"}${voteHtml(id)}</div>
      </div>
    </li>`;
  }).join("") : `<li class="empty">No houses yet — add one with the button above.</li>`;
}
$("#list").addEventListener("click", (e) => {
  const vb = e.target.closest(".votes button");
  if (vb) { e.stopPropagation(); vote(vb.closest(".votes").dataset.id, +vb.dataset.v); return; }
  const c = e.target.closest(".card"); if (c) select(c.dataset.id, true);
});
$("#list").addEventListener("keydown", (e) => {
  const c = e.target.closest(".card"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(c.dataset.id, true); }
});
$("#list").addEventListener("mouseover", (e) => { const c = e.target.closest(".card"); setHover(c ? c.dataset.id : null); });
$("#list").addEventListener("mouseleave", () => setHover(null));
$("#sortSel").value = state.sort;
$("#sortSel").onchange = (e) => { state.sort = e.target.value; store.set("sort", state.sort); renderList(); };

// ---------- detail ----------
function select(id, fly) {
  state.selected = id;
  const h = houses()[id];
  if (mobile()) setList(false);
  if (h && h.lat != null && (fly || !mobile())) {
    // centre the house in the part of the map not covered by the detail panel
    const z = fly ? Math.max(map.getZoom(), 10) : map.getZoom();
    const shift = mobile() ? 0 : Math.min(452, map.getSize().x / 2) / 2;
    const target = map.unproject(map.project([h.lat, h.lng], z).add([shift, 0]), z);
    map.flyTo(target, z, { duration: .6 });
  }
  renderAll();
  $("#detail").scrollTop = 0;
}
function closeDetail() { state.selected = null; renderAll(); }
function renderDetail() {
  const el = $("#detail");
  const id = state.selected, h = id && houses()[id];
  if (!h) { el.classList.remove("open"); el.setAttribute("aria-hidden", "true"); return; }
  el.classList.add("open"); el.setAttribute("aria-hidden", "false");
  const photos = h.photos || [];
  const sameHouse = el.dataset.id === id;
  const keepScroll = sameHouse ? el.querySelector(".slides")?.scrollLeft || 0 : 0;
  const keepPanel = sameHouse ? el.scrollTop : 0;
  const link = h.url ? `${h.url.split("?")[0]}?check_in=${TRIP.checkIn}&check_out=${TRIP.checkOut}&adults=${TRIP.guests}` : null;
  const sec = (title, body) => (body ? `<div class="d-sec"><h3>${title}</h3>${body}</div>` : "");
  el.dataset.id = id;
  el.innerHTML = `
    <button class="d-close" aria-label="Close">×</button>
    ${photos.length ? `<div class="gallery">
        <div class="slides">${photos.map((p, i) => `<img src="${img(p, 960)}" alt="Photo ${i + 1}" loading="${i < 2 ? "eager" : "lazy"}">`).join("")}</div>
        ${photos.length > 1 ? `<button class="g-btn prev" aria-label="Previous photo">‹</button><button class="g-btn next" aria-label="Next photo">›</button>` : ""}
        <div class="g-count">1 / ${photos.length}</div>
      </div>` : `<div class="no-photos">${h.status === "pending" ? "Photos are being fetched from Airbnb…" : "No photos"}</div>`}
    <div class="d-body">
      <h2 class="d-title">${esc(h.title || "New house")}</h2>
      <div class="d-loc">${esc(h.location || "")}${h.host ? ` · hosted by ${esc(h.host)}` : ""}</div>
      <div class="d-top">
        <div class="d-price">${h.price ? `<span class="price">${eur(h.price)}</span> <span class="pp">total · ${eur(h.price / TRIP.guests / nights)} pp/night</span>` : `<span class="pp">Price not set</span>`}</div>
        ${voteHtml(id, true)}
      </div>
      ${h.bedrooms || h.beds ? `<div class="d-facts">
        <div class="fact"><b>${h.guests ?? "–"}</b><span>guests</span></div>
        <div class="fact"><b>${h.bedrooms ?? "–"}</b><span>bedrooms</span></div>
        <div class="fact"><b>${h.beds ?? "–"}</b><span>beds</span></div>
        <div class="fact"><b>${h.baths ?? "–"}</b><span>baths</span></div></div>` : ""}
      ${h.status === "pending" ? `<div class="d-sec"><div class="note-box">⏳ Details (photos, location, rooms, nearby towns) are being fetched from Airbnb. This usually takes a minute or two; the page updates by itself.</div></div>` : ""}
      ${h.status === "failed" ? `<div class="d-sec"><div class="note-box">Couldn't fetch the details from Airbnb automatically${h.error ? ` (${esc(h.error)})` : ""}. Open the listing for the full info.</div></div>` : ""}
      ${h.note ? sec(`Why ${esc(h.addedBy || "someone")} likes it`, `<div class="note-box">${esc(h.note)}</div>`) : (h.addedBy ? sec("Added by", `<p>${esc(h.addedBy)}</p>`) : "")}
      ${sec("Nearby · driving time", TRIP.nearby !== false && h.nearby && h.nearby.length ? `<div class="drive">${h.nearby.map((n) => `<span>${esc(n.name)}</span><span class="t">${fmtMin(n.min)}</span><span class="k">${n.km} km</span>`).join("")}</div>` : "")}
      ${sec("Cycling", TRIP.cycling !== false && (h.terrain || h.cycling) ? `
        ${h.terrain ? `<div class="terrain"><span class="t-label t-${esc(h.terrain.label.toLowerCase())}">${esc(h.terrain.label)}</span>
          <span class="muted">House at ${h.terrain.home} m · ${h.terrain.min}–${h.terrain.max} m within 15 km · highest point within 25 km: ${h.terrain.max25} m</span></div>` : ""}
        ${h.cycling ? `<p style="margin-top:8px">${esc(h.cycling)}</p>` : ""}` : "")}
      ${sec("Guests say", h.highlights && h.highlights.length ? `<div class="hl">${h.highlights.map((x) => `<div><b>${esc(x.title)}</b>${esc(x.text)}</div>`).join("")}</div>` : "")}
      ${sec("The house", h.description ? `<p>${esc(h.description)}</p>` : "")}
      ${sec("Good to know", h.notes ? `<p>${esc(h.notes)}</p>` : "")}
      ${sec("Where you'll sleep", h.sleeping && h.sleeping.length ? `<div class="rooms">${h.sleeping.map((r) => `<div class="room"><b>${esc(r.room)}</b>${esc(r.beds)}</div>`).join("")}</div>` : "")}
      ${sec(`Reviews${h.rating ? ` · ★ ${h.rating}` : ""}${h.reviews ? ` · ${h.reviews}` : ""}`,
        (h.categories ? `<div class="cats">${Object.entries(h.categories).map(([k, v]) => `<div><span>${esc(k)}</span><b>${v.toFixed(1)}</b></div>`).join("")}</div>` : "") +
        (h.mentions ? `<div class="chips" style="margin-top:12px">${h.mentions.map((m) => `<span class="chip">${esc(m.t)}<i>${m.n}</i></span>`).join("")}</div>` : "") +
        (h.reviewList ? `<div style="margin-top:12px">${h.reviewList.map((r) => `<div class="review"><div class="who">${esc(r.name)} <span>· ${esc(r.when)} · ${"★".repeat(r.stars)}</span></div>${esc(r.text)}</div>`).join("")}</div>` : ""))}
      <div class="d-actions">
        ${link ? `<a class="btn primary link-btn" href="${esc(link)}" target="_blank" rel="noopener">Open on Airbnb ↗</a>` : ""}
        ${h._remote && state.shared ? `<button class="btn" data-remove="${id}">Remove from list</button>` : ""}
      </div>
    </div>`;
  el.querySelector(".d-close").onclick = closeDetail;
  const slides = el.querySelector(".slides");
  if (slides) {
    const count = el.querySelector(".g-count");
    const upd = () => { count.textContent = `${Math.round(slides.scrollLeft / slides.clientWidth) + 1} / ${photos.length}`; };
    slides.addEventListener("scroll", upd, { passive: true });
    el.querySelector(".prev")?.addEventListener("click", () => slides.scrollBy({ left: -slides.clientWidth, behavior: "smooth" }));
    el.querySelector(".next")?.addEventListener("click", () => slides.scrollBy({ left: slides.clientWidth, behavior: "smooth" }));
    slides.scrollLeft = keepScroll; upd();
  }
  el.scrollTop = keepPanel;
  el.querySelectorAll(".votes button").forEach((b) => (b.onclick = () => vote(id, +b.dataset.v)));
  el.querySelector("[data-remove]")?.addEventListener("click", () => removeHouse(id));
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.selected && !$("#addDlg").open) closeDetail();
  if (state.selected && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
    const s = $("#detail .slides"); if (s) s.scrollBy({ left: (e.key === "ArrowRight" ? 1 : -1) * s.clientWidth, behavior: "smooth" });
  }
});
map.on("click", () => { if (state.selected) closeDetail(); });

function renderAll() { renderList(); renderMarkers(); renderDetail(); }

// ---------- votes ----------
async function vote(id, v) {
  const cur = tally(id).mine;
  const next = cur === v ? 0 : v;
  if (state.shared) {
    const { ref, set, remove } = state.fb;
    const r = ref(state.db, `votes/${id}/${voterId}`);
    try { next ? await set(r, next) : await remove(r); }
    catch (e) { toast("Couldn't save your vote — " + e.message); }
  } else {
    state.votes[id] = { ...(state.votes[id] || {}) };
    if (next) state.votes[id][voterId] = next; else delete state.votes[id][voterId];
    store.set("localVotes", state.votes);
    renderAll();
  }
}

// ---------- add / remove ----------
const dlg = $("#addDlg");
$("#addBtn").onclick = () => {
  if (!state.shared) { toast("Adding houses needs the shared database — not connected yet."); return; }
  $("#fMsg").textContent = ""; $("#addForm").reset(); $("#fName").value = store.get("name", "");
  dlg.showModal(); $("#fUrl").focus();
};
$("#addCancel").onclick = () => dlg.close();
$("#addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("#fUrl").value.trim(), lid = listingId(url);
  if (!lid) { $("#fMsg").textContent = "That doesn't look like an Airbnb listing link (it should contain /rooms/<number>)."; return; }
  const key = "a" + lid;
  if (houses()[key]) { dlg.close(); toast("That house is already on the list."); select(key, true); return; }
  if (state.remote[key]) { $("#fMsg").textContent = "That house is already on another trip page, so it can't be added here too."; return; }
  const name = $("#fName").value.trim(); store.set("name", name);
  const price = parseFloat($("#fPrice").value);
  const rec = {
    url: `https://www.airbnb.com/rooms/${lid}`, status: "pending", createdAt: Date.now(), trip: TRIP.id,
    ...(price > 0 ? { price: Math.round(price) } : {}),
    ...(name ? { addedBy: name } : {}),
    ...($("#fNote").value.trim() ? { note: $("#fNote").value.trim() } : {}),
  };
  $("#addSubmit").disabled = true;
  try {
    const { ref, set } = state.fb;
    await set(ref(state.db, `houses/${key}`), rec);
    dlg.close(); toast("Added! Details will appear in a minute or two."); select(key, false);
  } catch (err) { $("#fMsg").textContent = "Couldn't save: " + err.message; }
  finally { $("#addSubmit").disabled = false; }
});
async function removeHouse(id) {
  const h = houses()[id];
  if (!confirm(`Remove “${h.title || "this house"}” from the list for everyone?`)) return;
  const { ref, remove } = state.fb;
  try { await remove(ref(state.db, `houses/${id}`)); await remove(ref(state.db, `votes/${id}`)); closeDetail(); toast("Removed."); }
  catch (e) { toast("Couldn't remove — " + e.message); }
}

// ---------- boot ----------
async function boot() {
  try {
    state.seed = await (await fetch("data/houses.json", { cache: "no-cache" })).json();
  } catch { toast("Couldn't load the house list."); }
  const cfg = TRIP.firebaseConfig;
  if (cfg && cfg.databaseURL) {
    try {
      const app = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app.js`);
      const fb = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-database.js`);
      state.db = fb.getDatabase(app.initializeApp(cfg));
      state.fb = fb; state.shared = true;
      fb.onValue(fb.ref(state.db, "houses"), (s) => { state.remote = s.val() || {}; renderAll(); }, (e) => toast("Database error: " + e.message));
      fb.onValue(fb.ref(state.db, "votes"), (s) => { state.votes = s.val() || {}; renderAll(); });
    } catch (e) { console.error(e); toast("Couldn't connect to the shared database."); }
  }
  if (!state.shared) {
    state.votes = store.get("localVotes", {});
    const n = $("#modeNote"); n.hidden = false;
    n.textContent = "Preview mode: votes are only saved in this browser and adding houses is switched off until the shared database is connected.";
  }
  renderAll();
}
boot();
