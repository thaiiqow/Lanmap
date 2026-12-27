(() => {
  const $ = s => document.querySelector(s);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const editing = () => $("#editMode").checked;

  // ---------- сахалинское время (UTC+11, без перехода на летнее) ----------
  const TZ = (typeof DATA.tzOffset === "number" ? DATA.tzOffset : 11) * 3600;
  const nowSakh = () => (Date.now() / 1000 + TZ) % 86400;
  const hm = s => {
    s = ((Math.floor(s) % 86400) + 86400) % 86400;
    return String(Math.floor(s / 3600)).padStart(2, "0") + ":" + String(Math.floor(s % 3600 / 60)).padStart(2, "0");
  };
  const plur = (n, a, b, c) => {
    const m10 = n % 10, m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? a : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? b : c;
  };
  const fmtDur = (sec, short) => {
    sec = Math.max(0, Math.round(sec));
    if (sec < 10) return "прибывает";
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    if (h > 0) return `${h} ч ${m} мин`;
    if (m >= 10 || (short && m > 0)) return `${m} ${plur(m, "минута", "минуты", "минут")}`;
    if (m > 0) return `${m} ${plur(m, "минута", "минуты", "минут")}` + (s ? ` ${s} ${plur(s, "секунда", "секунды", "секунд")}` : "");
    return `${s} ${plur(s, "секунда", "секунды", "секунд")}`;
  };
  const mix = (a, b, t) => {
    const ok = h => /^#[0-9a-f]{6}$/i.test(h);
    if (!ok(a) || !ok(b)) return b;
    const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return "#" + A.map((v, i) => Math.round(v * t + B[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
  };

  const map = L.map("map", { zoomControl: false, attributionControl: true })
    .setView(DATA.cities[0].center, DATA.cities[0].zoom);
  map.attributionControl.setPosition("bottomleft");

L.tileLayer("https://basemaps.cartocdn.com/rastertiles/dark_nolabels/{z}/{x}/{y}{r}.png?key=cb1_5s51_1_652537045c2924534227a215", {
  maxNativeZoom: 18,
  maxZoom: 20,
  attribution: "&copy; OpenStreetMap &copy; CARTO"
}).addTo(map);

  // порядок слоёв: районы < реки < парки < парковки < деревья < дороги < здания < остановки
  map.createPane("districtsPane").style.zIndex = 350;
  map.createPane("waterPane").style.zIndex = 360;
  map.createPane("parksPane").style.zIndex = 370;
  map.createPane("parkDetailPane").style.zIndex = 371;
  map.createPane("parkingsPane").style.zIndex = 372;
  map.createPane("treesPane").style.zIndex = 373;
  map.createPane("roadsPane").style.zIndex = 380;
  map.createPane("areasPane").style.zIndex = 395;
  map.createPane("stopsPane").style.zIndex = 590;

  const layers = {
    districts: L.layerGroup(), roads: L.layerGroup(), roadLabels: L.layerGroup(),
    objects: L.layerGroup(), stops: L.layerGroup(), routes: L.layerGroup(),
    markings: L.layerGroup(), construction: L.layerGroup(),
    water: L.layerGroup(), waterLabels: L.layerGroup(),
    parks: L.layerGroup(), parkItems: L.layerGroup(), parkTrees: L.layerGroup(),
    lights: L.layerGroup(), parkings: L.layerGroup(), barriers: L.layerGroup()
  };

  // ---------- Liquid Glass: световое пятно под пальцем ----------
  let glowEl = null;
  const glow = (el, e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty("--gx", (e.clientX - r.left) + "px");
    el.style.setProperty("--gy", (e.clientY - r.top) + "px");
  };
  document.addEventListener("pointerdown", e => {
    const g = e.target.closest && e.target.closest(".glass");
    if (!g) return;
    glowEl = g; g.classList.add("pressed"); glow(g, e);
  }, true);
  document.addEventListener("pointermove", e => { if (glowEl) glow(glowEl, e); });
  const releaseGlow = () => { if (glowEl) glowEl.classList.remove("pressed"); glowEl = null; };
  document.addEventListener("pointerup", releaseGlow, true);
  document.addEventListener("pointercancel", releaseGlow, true);

  // ---------- нижняя карточка ----------
  const sheet = $("#sheet"), body = $("#sheetBody");
  let selectedMarker = null, selectedPoly = null, liveTimer = 0;
  const sheetOpen = () => sheet.classList.contains("show");
  const openSheet = html => {
    clearInterval(liveTimer); liveTimer = 0;
    body.innerHTML = html; sheet.classList.add("show"); body.scrollTop = 0;
  };
  const startLive = fn => { fn(); liveTimer = setInterval(fn, 1000); };
  const clearSelection = () => {
    if (selectedMarker) selectedMarker.getElement()?.firstChild?.classList.remove("sel");
    selectedMarker = null;
    if (selectedPoly) selectedPoly.setStyle(selectedPoly._base);
    selectedPoly = null;
    clearRouteSelection();
  };
  const closeSheet = () => {
    sheet.classList.remove("show");
    clearInterval(liveTimer); liveTimer = 0;
    clearSelection();
  };
  $("#sheetClose").onclick = closeSheet;
  const fmt = n => n.toLocaleString("ru-RU");
  const photoTag = src => `<img class="photo" src="${src || ""}" alt="" onerror="this.removeAttribute('src')">`;

  // ---------- города (теперь в меню) ----------
  DATA.cities.forEach(c => {
    L.marker(c.center, {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: "", html: `<div class="cityname">${c.name}</div>`, iconSize: [0, 0] })
    }).addTo(map).setZIndexOffset(-1000);
  });
  const cityList = $("#cityList");
  cityList.innerHTML = DATA.cities.map((c, i) => `<button class="chip" data-i="${i}">${c.short || c.name}</button>`).join("");
  let cityIdx = 0;
  function setCity(i, fly = true) {
    cityIdx = i;
    const c = DATA.cities[i];
    $("#cityName").textContent = c.name;
    cityList.querySelectorAll(".chip").forEach((el, k) => el.classList.toggle("on", k === i));
    if (fly) map.flyTo(c.center, c.zoom, { duration: 1 });
  }
  setCity(0, false);
  cityList.querySelectorAll(".chip").forEach(el => el.onclick = () => { setCity(+el.dataset.i); closeMenu(); });

  // ---------- общие функции геометрии ----------
  const toRings = area => area && area.length ? (Array.isArray(area[0][0]) ? area : [area]) : null;
  const centroid = ring => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length; i++) {
      const [y0, x0] = ring[i], [y1, x1] = ring[(i + 1) % ring.length];
      const f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    if (Math.abs(a) < 1e-14)
      return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    a *= .5;
    return [cy / (6 * a), cx / (6 * a)];
  };
  const M_LAT = 110574, M_LNG = 111320;
  function projectOnPath(p, path) {
    const k = Math.cos(p[0] * Math.PI / 180);
    let best = null;
    for (let i = 0; i < path.length - 1; i++) {
      const ax = (path[i][1] - p[1]) * M_LNG * k, ay = (path[i][0] - p[0]) * M_LAT;
      const bx = (path[i + 1][1] - p[1]) * M_LNG * k, by = (path[i + 1][0] - p[0]) * M_LAT;
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 ? clamp(-(ax * dx + ay * dy) / l2, 0, 1) : 0;
      const cx = ax + dx * t, cy = ay + dy * t, d = Math.hypot(cx, cy);
      if (!best || d < best.d) {
        const len = Math.sqrt(l2) || 1;
        best = { d, i, t, pos: [p[0] + cy / M_LAT, p[1] + cx / (M_LNG * k)], dir: [dx / len, -dy / len] };
      }
    }
    return best;
  }
  const inRing = (p, ring) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i], [yj, xj] = ring[j];
      if ((xi > p[1]) !== (xj > p[1]) && p[0] < (yj - yi) * (p[1] - xi) / (xj - xi) + yi) c = !c;
    }
    return c;
  };
  const inRings = (p, rings) => inRing(p, rings[0]) && !rings.slice(1).some(r => inRing(p, r));
  const hashStr = s => { let h = 1779033703; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 3432918353); return h >>> 0; };
  const rng = seed => () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };

  // ---------- районы, села, пгт, ЖК ----------
  const districtRefs = {};
  (DATA.districts || []).forEach(d => {
    const rings = toRings(d.area);
    if (!rings) return;
    if (!d.pos) d.pos = centroid(rings[0]);
    const col = d.color || "#5aa9ff";
    const poly = L.polygon(rings, {
      pane: "districtsPane", color: col, weight: 1.6, opacity: .95,
      fillColor: mix(col, "#0f1a2b", .2), fillOpacity: .5, lineJoin: "round"
    }).addTo(layers.districts);
    const m = L.marker(d.pos, {
      zIndexOffset: -200,
      icon: L.divIcon({
        className: "",
        html: `<div class="dwrap" style="--dc:${col}"><div class="dpin"></div><div class="dname">${d.name}</div></div>`,
        iconSize: [0, 0]
      })
    }).addTo(layers.districts);
    poly.on("click", e => { if (editing()) return; L.DomEvent.stopPropagation(e); showDistrict(d); });
    m.on("click", () => showDistrict(d));
    districtRefs[d.id || d.name] = { d, poly, m };
  });
  function showDistrict(d) {
    clearSelection();
    const photos = (d.photos || []).map(p => `<img src="${p}" alt="" onerror="this.remove()">`).join("");
    openSheet(`
      ${photos ? `<div class="strip">${photos}</div>` : ""}
      <div class="title">${d.name}</div>
      <div class="sub">${d.type || "Район"}</div>
      ${d.rating ? `<div class="meta"><span><span class="star">★</span> ${d.rating}</span>
        ${d.reviews ? `<span style="color:var(--muted)">${fmt(d.reviews)} оценок</span>` : ""}</div>` : ""}
      ${d.address ? `<div class="addr">${d.address}</div>` : ""}
      ${d.description ? `<div class="card">${d.description}</div>` : ""}
      <div class="actions">
        <button class="btn green" id="dGo">Показать</button>
        <button class="btn" onclick="window.__copy('${d.pos[0].toFixed(6)}, ${d.pos[1].toFixed(6)}')">Координаты</button>
      </div>`);
    $("#dGo").onclick = () => map.flyToBounds(districtRefs[d.id || d.name].poly.getBounds(), { paddingBottomRight: [20, 320], padding: [20, 20] });
  }
  const updateDistricts = () => map.getContainer().classList.toggle("hide-district", map.getZoom() >= 17);

  // ---------- реки ----------
  DATA.water.forEach(w => {
    L.polyline(w.path, { pane: "waterPane", color: "#2c5d8f", weight: 9, opacity: .85, lineCap: "round" })
      .bindTooltip(w.name, { sticky: true }).addTo(layers.water);
  });

  // ---------- дороги ----------
  const roadTypes = {
    main:   { base: 12, fill: "#5b6190", casing: "#2b2e47", label: "Магистраль" },
    street: { base: 8,  fill: "#4d5279", casing: "#2b2e47", label: "Улица" },
    alley:  { base: 4,  fill: "#41465f", casing: "#262838", label: "Проезд" },
    path:   { base: 2,  fill: "#8d8f9e", casing: null,      label: "Пешеходная дорожка", dash: "4 5" }
  };
  const roadScale = z => Math.min(3, Math.max(.45, Math.pow(2, (z - 16) * .75)));
  const roadPx = t => Math.max(1.5, t.base * roadScale(map.getZoom()));
  const roadLines = [];
  const roadsByName = {};
  const normName = s => String(s || "").split("/")[0].toLowerCase()
    .replace(/улица|проспект|переулок|проезд|ул\.|пр\.|просп\.|пер\./g, "").replace(/\s+/g, " ").trim();
  const findRoad = name => roadsByName[name] || DATA.roads.find(rd => normName(rd.name) === normName(name));
  DATA.roads.forEach(rd => {
    const t = roadTypes[rd.type] || roadTypes.street;
    rd._t = t;
    roadsByName[rd.name] = rd;
    const casing = t.casing && L.polyline(rd.path, {
      pane: "roadsPane", color: t.casing, weight: t.base + 3, lineCap: "round", lineJoin: "round", interactive: false
    }).addTo(layers.roads);
    const line = L.polyline(rd.path, {
      pane: "roadsPane", color: t.fill, weight: t.base, lineCap: "round", lineJoin: "round",
      dashArray: t.dash || null
    }).addTo(layers.roads);
    line.bindTooltip(rd.name, { sticky: true });
    line.on("click", e => {
      if (editing()) return;
      L.DomEvent.stopPropagation(e);
      clearSelection();
      openSheet(`
        <div class="title">${rd.name}</div>
        <div class="sub">${t.label}${rd.oneway ? " · одностороннее движение" : ""}</div>
        <div class="card">
          ${rd.lanes ? `<div class="row">Полос: ${rd.lanes}</div>` : ""}
          ${rd.limit ? `<div class="row">Ограничение скорости: ${rd.limit} км/ч</div>` : ""}
          ${rd.note ? `<div class="row">${rd.note}</div>` : ""}
          <div class="row"><small>Точек в линии: ${rd.path.length}</small></div>
        </div>`);
    });
    roadLines.push({ t, casing, line });
  });
  const updateRoadWidth = () => {
    const k = roadScale(map.getZoom());
    roadLines.forEach(({ t, casing, line }) => {
      line.setStyle({ weight: Math.max(1.5, t.base * k) });
      casing && casing.setStyle({ weight: t.base * k + 3 });
    });
  };
  map.on("zoomend", updateRoadWidth);
  updateRoadWidth();

  // ---------- подписи вдоль линий (улицы, реки) ----------
  function labelsAlong(group, path, text, cls, fs) {
    const z = map.getZoom();
    const w = text.length * fs * .62 + 8;
    const pts = path.map(p => map.project(p, z));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = cum[cum.length - 1];
    if (total < w * 1.2) return;
    const at = s => {
      s = clamp(s, 0, total);
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s) i++;
      const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      return L.point(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t);
    };
    const n = Math.max(1, Math.floor(total / Math.max(w * 2.8, 260)));
    for (let k = 0; k < n; k++) {
      const s = total / n * (k + .5);
      if (s - w / 2 < 0 || s + w / 2 > total) continue;
      const a = at(s - w / 2), b = at(s + w / 2), c = at(s);
      let ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      L.marker(map.unproject(c, z), {
        interactive: false, keyboard: false, zIndexOffset: -300,
        icon: L.divIcon({
          className: "",
          html: `<div class="${cls}" style="font-size:${fs}px;transform:translate(-50%,-50%) rotate(${ang.toFixed(1)}deg)">${text}</div>`,
          iconSize: [0, 0]
        })
      }).addTo(group);
    }
  }
  const roadText = rd => rd.label || String(rd.name).split("/")[0]
    .replace(/^(Улица|Проспект|Переулок|ул\.|пр\.|просп\.|пер\.)\s+/i, "").replace(/\s+(Проспект|Улица|Переулок)$/i, "").trim();
  const riverText = w => w.label || String(w.name).replace(/^(Река|р\.)\s*/i, "").trim();
  const MIN_LABEL_Z = { main: 15, street: 16, alley: 17 };
  function drawLabels() {
    layers.roadLabels.clearLayers(); layers.waterLabels.clearLayers();
    const z = map.getZoom();
    const fs = clamp(11 * Math.pow(2, (z - 17) * .5), 10, 16);
    DATA.roads.forEach(rd => {
      const minZ = MIN_LABEL_Z[rd.type];
      if (!minZ || z < minZ) return;
      labelsAlong(layers.roadLabels, rd.path, roadText(rd), "rlbl", fs);
    });
    if (z >= 14) DATA.water.forEach(w => labelsAlong(layers.waterLabels, w.path, riverText(w), "wlbl", fs));
  }

  // ---------- объекты и здания ----------
  const objMarkers = {};
  const isNum = ic => /^[\p{L}\p{N}\/\-]{1,6}$/u.test(String(ic || ""));
  const BASE_FILL = "#383c48", BASE_EDGE = "#4b5060";

  function showObject(o, m) {
    clearSelection();
    selectedMarker = m;
    m.getElement()?.firstChild?.classList.add("sel");
    const ref = objMarkers[o.id];
    if (ref && ref.poly) { selectedPoly = ref.poly; ref.poly.setStyle({ weight: 2.5, color: ref.poly._acc }); }
    const phones = (o.phones || []).map(p => `<div class="row">📞 ${p}</div>`).join("");
    openSheet(`
      ${photoTag(o.photo)}
      <div class="title">${o.name}</div>
      <div class="sub">${o.type}</div>
      <div class="meta">
        <span><span class="star">★</span> ${o.rating}</span>
        ${o.verified ? '<span class="ok">✓ Подтверждён</span>' : ""}
        <span style="color:var(--muted)">${fmt(o.reviews)} оценок</span>
      </div>
      <div class="addr">${o.address}</div>
      <div class="card">
        ${o.floors ? `<div class="row">${o.floors} этажа</div>` : ""}
        <div class="row">🕒 ${o.hours}</div>
      </div>
      ${phones ? `<div class="card"><h4>Контакты</h4>${phones}</div>` : ""}
      ${o.description ? `<div class="card">${o.description}</div>` : ""}
      <div class="actions">
        <button class="btn green" onclick="window.__copy('${o.pos[0].toFixed(6)}, ${o.pos[1].toFixed(6)}')">Координаты</button>
      </div>`);
  }
  DATA.objects.forEach(o => {
    const rings = toRings(o.area);
    if (!o.pos && rings) o.pos = centroid(rings[0]);
    const houseNum = !!rings && isNum(o.icon);

    const m = L.marker(o.pos, {
      zIndexOffset: houseNum ? -100 : 0,
      icon: houseNum
        ? L.divIcon({ className: "", html: `<div class="hnum">${o.icon}</div>`, iconSize: [0, 0] })
        : L.divIcon({ className: "", html: `<div class="poi"><span>${o.icon || "📍"}</span></div>`, iconSize: [34, 34], iconAnchor: [8, 34] })
    }).addTo(layers.objects);
    m.on("click", () => showObject(o, m));

    let poly = null;
    if (rings) {
      const acc = o.color || "#4da3ff";
      poly = L.polygon(rings, {
        pane: "areasPane", color: BASE_EDGE, weight: 1, opacity: 1,
        fillColor: mix(acc, BASE_FILL, .16), fillOpacity: 1, lineJoin: "round"
      }).addTo(layers.objects);
      poly._base = { weight: 1, color: BASE_EDGE };
      poly._acc = acc;
      poly.on("click", e => {
        if (editing()) return;
        L.DomEvent.stopPropagation(e);
        showObject(o, m);
      });
    }
    objMarkers[o.id] = { o, m, poly };
  });
  const updateHouseLabels = () => {
    const z = map.getZoom(), c = map.getContainer();
    c.style.setProperty("--hnsz", clamp(12 * Math.pow(2, (z - 17) * .55), 10, 26) + "px");
    c.classList.toggle("hide-hn", z < 17);
  };

  // ---------- парки и скверы (конструктор) ----------
  const ITEM_TYPES = {
    fountain:   { i: "⛲", n: "Фонтан" },
    bench:      { i: "🪑", n: "Скамейка", small: true },
    playground: { i: "🛝", n: "Детская площадка" },
    sport:      { i: "🏀", n: "Спортплощадка" },
    workout:    { i: "🏋️", n: "Уличный тренажёр" },
    cafe:       { i: "☕", n: "Кафе" },
    monument:   { i: "🗿", n: "Памятник" },
    toilet:     { i: "🚻", n: "Туалет", small: true },
    carousel:   { i: "🎠", n: "Карусель" },
    ferris:     { i: "🎡", n: "Колесо обозрения" },
    flowers:    { i: "🌷", n: "Клумба", small: true },
    gazebo:     { i: "🛖", n: "Беседка" },
    skate:      { i: "🛼", n: "Роллердром" },
    scene:      { i: "🎤", n: "Сцена" },
    books:      { i: "📚", n: "Буккроссинг", small: true },
    parking:    { i: "🅿️", n: "Парковка" }
  };
  const TREE_COLORS = ["#2d6a62", "#2d6a62", "#35756b", "#2a5f58", "#8a3a48"];
  const parkRefs = {};
  (DATA.parks || []).forEach(pk => {
    const rings = toRings(pk.area);
    if (!rings) return;
    pk.id = pk.id || pk.name;
    if (!pk.pos) pk.pos = centroid(rings[0]);
    const col = pk.color || "#3e8a4f";
    const poly = L.polygon(rings, {
      pane: "parksPane", color: mix(col, "#10161c", .7), weight: 1.2, opacity: .9,
      fillColor: mix(col, "#10161c", .22), fillOpacity: .95, lineJoin: "round"
    }).addTo(layers.parks);
    poly.on("click", e => { if (editing()) return; L.DomEvent.stopPropagation(e); showPark(pk); });

    const ponds = (pk.ponds || []).map(p => toRings(p)[0]);
    ponds.forEach(r => L.polygon(r, {
      pane: "parkDetailPane", color: "#2c5d8f", weight: 1, fillColor: "#2a4e75", fillOpacity: .95, interactive: false
    }).addTo(layers.parks));
    const paths = pk.paths || [];
    paths.forEach(p => L.polyline(p, {
      pane: "parkDetailPane", color: mix(col, "#7bd88f", .45), weight: 1.6, opacity: .9,
      dashArray: "7 6", interactive: false
    }).addTo(layers.parks));

    // деревья: свои точки или автоматическая расстановка (число = сколько деревьев)
    const rnd = rng(hashStr(pk.id));
    let trees = Array.isArray(pk.trees) ? pk.trees : [];
    if (typeof pk.trees === "number") {
      const lats = rings[0].map(p => p[0]), lngs = rings[0].map(p => p[1]);
      const [a0, a1, b0, b1] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
      for (let tries = 0; trees.length < Math.min(pk.trees, 600) && tries < pk.trees * 30; tries++) {
        const p = [a0 + rnd() * (a1 - a0), b0 + rnd() * (b1 - b0)];
        if (!inRings(p, rings) || ponds.some(r => inRing(p, r))) continue;
        if (paths.some(pa => { const pr = projectOnPath(p, pa); return pr && pr.d < 4; })) continue;
        trees.push(p);
      }
    }
    trees.forEach(p => L.circle(p, {
      pane: "treesPane", radius: 2.4 + rnd() * 2.2, stroke: false,
      fillColor: TREE_COLORS[Math.floor(rnd() * TREE_COLORS.length)], fillOpacity: .9, interactive: false
    }).addTo(layers.parkTrees));

    // объекты внутри
    (pk.items || []).forEach(it => {
      const t = ITEM_TYPES[it.type] || { i: "📍", n: "" };
      const label = it.name || (t.small ? "" : t.n);
      const m = L.marker(it.pos, {
        zIndexOffset: -50,
        icon: L.divIcon({
          className: "",
          html: `<div class="pitem${t.small ? " sm" : ""}"><div class="pi">${it.icon || t.i}</div>${label ? `<span class="pt">${label}</span>` : ""}</div>`,
          iconSize: [0, 0]
        })
      }).addTo(layers.parkItems);
      m.on("click", () => {
        clearSelection();
        openSheet(`
          <div class="title">${it.name || t.n || "Объект"}</div>
          <div class="sub">${t.n || "Объект"} · ${pk.name}</div>
          ${it.note ? `<div class="card">${it.note}</div>` : ""}
          <div class="actions"><button class="btn green" onclick="window.__copy('${it.pos[0].toFixed(6)}, ${it.pos[1].toFixed(6)}')">Координаты</button></div>`);
      });
    });

    // название парка
    L.marker(pk.pos, {
      zIndexOffset: -150,
      icon: L.divIcon({ className: "", html: `<div class="pname"><div class="pni">🌳</div><span>${pk.name}</span></div>`, iconSize: [0, 0] })
    }).on("click", () => showPark(pk)).addTo(layers.parkItems);

    parkRefs[pk.id] = { pk, poly };
  });
  function showPark(pk) {
    clearSelection();
    const inside = (pk.items || []).filter(i => !(ITEM_TYPES[i.type] || {}).small)
      .map(i => `<div class="row">${i.icon || (ITEM_TYPES[i.type] || {}).i || "📍"} ${i.name || (ITEM_TYPES[i.type] || {}).n || ""}</div>`).join("");
    openSheet(`
      ${pk.photo ? photoTag(pk.photo) : ""}
      <div class="title">${pk.name}</div>
      <div class="sub">${pk.type || "Парк"}</div>
      ${pk.rating ? `<div class="meta"><span><span class="star">★</span> ${pk.rating}</span>
        ${pk.reviews ? `<span style="color:var(--muted)">${fmt(pk.reviews)} оценок</span>` : ""}</div>` : ""}
      ${pk.address ? `<div class="addr">${pk.address}</div>` : ""}
      ${pk.hours ? `<div class="card"><div class="row">🕒 ${pk.hours}</div></div>` : ""}
      ${pk.description ? `<div class="card">${pk.description}</div>` : ""}
      ${inside ? `<div class="card"><h4>На территории</h4>${inside}</div>` : ""}
      <div class="actions">
        <button class="btn green" id="pkGo">Показать</button>
        <button class="btn" onclick="window.__copy('${pk.pos[0].toFixed(6)}, ${pk.pos[1].toFixed(6)}')">Координаты</button>
      </div>`);
    $("#pkGo").onclick = () => map.flyToBounds(parkRefs[pk.id].poly.getBounds(), { paddingBottomRight: [20, 320], padding: [20, 20] });
  }
  const updateParks = () => {
    const z = map.getZoom(), c = map.getContainer();
    c.classList.toggle("hide-pi", z < 16);
    c.classList.toggle("hide-pl", z < 17);
    c.classList.toggle("hide-sm", z < 18);
  };

  // ---------- парковки (с территорией) ----------
  const parkingRefs = {};
  const PK_EDGE = "#3a4058", PK_FILL = "#2d3348";
  (DATA.parkings || []).forEach(pg => {
    const rings = toRings(pg.area);
    if (!rings) return;
    pg.id = pg.id || pg.name || ("pg" + Object.keys(parkingRefs).length);
    if (!pg.pos) pg.pos = centroid(rings[0]);
    const acc = pg.color || "#5a9bf0";
    const poly = L.polygon(rings, {
      pane: "parkingsPane", color: PK_EDGE, weight: 1, opacity: 1,
      fillColor: mix(acc, PK_FILL, .08), fillOpacity: 1, lineJoin: "round"
    }).addTo(layers.parkings);
    poly._base = { weight: 1, color: PK_EDGE };
    poly._acc = acc;
    poly.on("click", e => { if (editing()) return; L.DomEvent.stopPropagation(e); showParking(pg); });

    const m = L.marker(pg.pos, {
      zIndexOffset: -120,
      icon: L.divIcon({
        className: "",
        html: `<div class="plot" style="--pc:${acc}"><span class="pl">P</span>${pg.name ? `<span class="pn">${pg.name}</span>` : ""}</div>`,
        iconSize: [0, 0]
      })
    }).addTo(layers.parkings);
    m.on("click", () => showParking(pg));
    parkingRefs[pg.id] = { pg, poly, m };
  });
  function showParking(pg) {
    clearSelection();
    const ref = parkingRefs[pg.id];
    if (ref) { selectedPoly = ref.poly; ref.poly.setStyle({ weight: 2.5, color: ref.poly._acc }); }
    const paid = pg.paid === true ? "Платная" : pg.paid === false ? "Бесплатная" : "";
    const nb = (DATA.barriers || []).filter(b => {
      const rings = toRings(pg.area);
      if (!rings) return false;
      const p = b._pos || b.pos;
      if (inRings(p, rings)) return true;
      return rings.some(r => { const pr = projectOnPath(p, [...r, r[0]]); return pr && pr.d < 12; });
    }).length;
    openSheet(`
      ${pg.photo ? photoTag(pg.photo) : ""}
      <div class="title">${pg.name || "Парковка"}</div>
      <div class="sub">Парковка${paid ? " · " + paid : ""}</div>
      ${pg.address ? `<div class="addr">${pg.address}</div>` : ""}
      <div class="card">
        ${pg.capacity ? `<div class="row">🅿️ Мест: ${fmt(pg.capacity)}</div>` : ""}
        ${pg.price ? `<div class="row">💳 ${pg.price}</div>` : ""}
        ${pg.hours ? `<div class="row">🕒 ${pg.hours}</div>` : ""}
        ${pg.access ? `<div class="row">🔑 ${pg.access}</div>` : ""}
        ${nb ? `<div class="row">🚧 Шлагбаумов на въездах: ${nb}</div>` : ""}
      </div>
      ${pg.description ? `<div class="card">${pg.description}</div>` : ""}
      <div class="actions">
        <button class="btn green" id="pgGo">Показать</button>
        <button class="btn" onclick="window.__copy('${pg.pos[0].toFixed(6)}, ${pg.pos[1].toFixed(6)}')">Координаты</button>
      </div>`);
    $("#pgGo").onclick = () => map.flyToBounds(parkingRefs[pg.id].poly.getBounds(), { paddingBottomRight: [20, 320], padding: [20, 20] });
  }
  const updateParkings = () => {
    const z = map.getZoom(), c = map.getContainer();
    c.style.setProperty("--psz", clamp(20 * Math.pow(2, (z - 17) * .5), 12, 34) + "px");
    c.classList.toggle("hide-pk", z < 16);
    c.classList.toggle("hide-pkn", z < 18);
  };

  // ---------- остановки на дорогах ----------
  const BUS_SVG = '<svg viewBox="0 0 24 24"><path fill="#fff" d="M6 3h12a2 2 0 0 1 2 2v11a2 2 0 0 1-1 1.7V20a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 4 16V5a2 2 0 0 1 2-2z"/><rect x="6.5" y="6" width="11" height="5" rx="1" fill="#1677ff"/><circle cx="8" cy="15" r="1.3" fill="#1677ff"/><circle cx="16" cy="15" r="1.3" fill="#1677ff"/></svg>';
    const PINK = "#c02fae";
  const isVan = r => r.type === "minibus";
  const kindName = r => isVan(r) ? "Маршрутка" : "Автобус";
  const vehSvg = r => isVan(r)
    ? `<svg viewBox="0 0 24 24"><path fill="#fff" d="M8 1h2v2H8zM10 3h2v2h-2zM12 1h2v2h-2zM14 3h2v2h-2zM7 7h10a2 2 0 0 1 1.9 1.4L20 12v8a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H7v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8l1.1-3.6A2 2 0 0 1 7 7z"/><path fill="${r.color}" d="M7.2 9h9.6l1 3.5H6.2z"/><circle cx="7.5" cy="15.8" r="1.3" fill="${r.color}"/><circle cx="16.5" cy="15.8" r="1.3" fill="${r.color}"/></svg>`
    : BUS_SVG.replaceAll("#1677ff", r.color);
  const stopSize = () => clamp(22 * Math.pow(2, (map.getZoom() - 17) * .45), 14, 30);
  const stopsById = {};
  const stopPins = [];
  const placePin = p => {
    const el = p.m.getElement()?.firstChild;
    if (!el) return;
    const off = (p.t ? roadPx(p.t) : 6) / 2 + stopSize() / 2 + 3;
    el.style.transform = `translate(${p.n[0] * off}px,${p.n[1] * off}px)`;
  };
  const updateStops = () => {
    const c = map.getContainer();
    c.style.setProperty("--stopsz", stopSize() + "px");
    c.style.setProperty("--tlsz", clamp(22 * Math.pow(2, (map.getZoom() - 17) * .45), 16, 32) + "px");
    c.classList.toggle("hide-stops", map.getZoom() < 15);
    stopPins.forEach(placePin);
  };
  const sideText = { both: "с обеих сторон дороги", right: "справа от дороги", left: "слева от дороги" };
  const nearestRoad = (pos, list) => {
    let best = null;
    list.forEach(rd => {
      const pr = projectOnPath(pos, rd.path);
      if (pr && (!best || pr.d < best.d)) best = { ...pr, rd };
    });
    return best;
  };

  (DATA.stops || []).forEach(s => {
    stopsById[s.id] = s;
    const sides = s.sides === "left" ? ["left"] : s.sides === "right" ? ["right"] : ["right", "left"];
    const named = s.road && findRoad(s.road);
    let best = named ? nearestRoad(s.pos, [named]) : null;
    if (!best || best.d > 150) {
      best = nearestRoad(s.pos, DATA.roads);
      if (best && best.d > 60) best = null;
    }
    let dir, t = null, pos = s.pos;
    if (best) { dir = best.dir; t = best.rd._t; if (s.snap !== false) pos = best.pos; }
    else { const b = (s.bearing || 0) * Math.PI / 180; dir = [Math.sin(b), -Math.cos(b)]; }
    s._pos = pos; s._road = best ? best.rd : null;

    sides.forEach(side => {
      const nrm = side === "right" ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
      const m = L.marker(pos, {
        pane: "stopsPane", keyboard: false,
        icon: L.divIcon({ className: "", html: `<div class="stoppin">${BUS_SVG}</div>`, iconSize: [0, 0] })
      });
      const pin = { m, n: nrm, t };
      m.on("add", () => placePin(pin));
      m.on("click", () => showStop(s));
      m.addTo(layers.stops);
      stopPins.push(pin);
    });
  });
  map.on("zoomend", updateStops);

  // ---------- светофоры ----------
  (DATA.lights || []).forEach(l => {
    let pos = l.pos;
    const best = nearestRoad(l.pos, DATA.roads);
    if (best && best.d < 40 && l.snap !== false) pos = best.pos;
    l._pos = pos; l._road = best && best.d < 40 ? best.rd : null;
    L.marker(pos, {
      pane: "stopsPane", keyboard: false,
      icon: L.divIcon({ className: "", html: '<div class="tl"><i class="r"></i><i class="y"></i><i class="g"></i></div>', iconSize: [0, 0] })
    }).on("click", () => {
      clearSelection();
      openSheet(`
        <div class="title">${l.name || "Светофор"}</div>
        <div class="sub">Светофор${l._road ? " · " + l._road.name : ""}</div>
        ${l.note ? `<div class="card">${l.note}</div>` : ""}
        <div class="actions"><button class="btn green" onclick="window.__copy('${pos[0].toFixed(6)}, ${pos[1].toFixed(6)}')">Координаты</button></div>`);
    }).addTo(layers.lights);
  });

  // ---------- шлагбаумы ----------
  // Стрела лежит вдоль ближайшей дороги (до 40 м), стойка — в заданной точке.
  (DATA.barriers || []).forEach(b => {
    let pos = b.pos, ang = 0, road = null;
    const best = nearestRoad(b.pos, DATA.roads);
    if (best && best.d < 40) {
      road = best.rd;
      ang = Math.atan2(best.dir[1], best.dir[0]) * 180 / Math.PI;
      if (b.snap !== false) pos = best.pos;
    }
    if (typeof b.angle === "number") ang = b.angle;
    while (ang > 90) ang -= 180;
    while (ang <= -90) ang += 180;
    b._pos = pos; b._road = road;
    L.marker(pos, {
      pane: "stopsPane", keyboard: false,
      icon: L.divIcon({
        className: "",
        html: `<div class="brr${b.open ? " up" : ""}" style="--ang:${ang.toFixed(1)}deg"><i class="arm"></i><i class="post"></i></div>`,
        iconSize: [0, 0]
      })
    }).on("click", () => {
      clearSelection();
      openSheet(`
        <div class="title">${b.name || "Шлагбаум"}</div>
        <div class="sub">Шлагбаум${road && String(road.name).trim() ? " · " + road.name : ""}</div>
        <div class="card">
          <div class="row">${b.open ? "🟢 Открыт" : "🔴 Закрыт"}</div>
          ${b.access ? `<div class="row">🔑 ${b.access}</div>` : ""}
          ${b.hours ? `<div class="row">🕒 ${b.hours}</div>` : ""}
          ${b.note ? `<div class="row">${b.note}</div>` : ""}
        </div>
        <div class="actions"><button class="btn green" onclick="window.__copy('${pos[0].toFixed(6)}, ${pos[1].toFixed(6)}')">Координаты</button></div>`);
    }).addTo(layers.barriers);
  });
  const updateBarriers = () => {
    const z = map.getZoom(), c = map.getContainer();
    c.style.setProperty("--brsz", clamp(26 * Math.pow(2, (z - 18) * .5), 16, 44) + "px");
    c.classList.toggle("hide-br", z < 17);
  };

  // ---------- расписание ----------
  const parseHM = s => { const [h, m] = String(s).split(":").map(Number); return h * 3600 + (m || 0) * 60; };
  function normSchedule(s) {
    s = s || { from: "05:00", to: "23:00", every: 15 };
    if (s.times) return { times: s.times };
        if (s.there || s.back) return { there: s.there || [], back: s.back || [] };
    const periods = s.periods || [{ from: s.from || s.first, to: s.to || s.last, every: s.every || s.interval }];
    return { periods: periods.map(p => ({ from: p.from, to: p.to || p.from, every: Math.max(1, p.every || p.interval || 15) })) };
  }
  function departures(sc) {
        if (sc.there) return sc.there.map(parseHM).sort((a, b) => a - b);
    if (sc.times) return sc.times.map(parseHM).sort((a, b) => a - b);
    const out = [];
    sc.periods.forEach(p => {
      if (!p.from) return;
      for (let t = parseHM(p.from), b = parseHM(p.to); t <= b; t += p.every * 60) out.push(t);
    });
    return [...new Set(out)].sort((a, b) => a - b);
  }
    const schedText = v => {
    if (v.sch.there) {
      const first = v.stops[0]?.name || "начала";
      const last = v.stops[v.stops.length - 1]?.name || "конечной";
      return `<b>От «${first}»</b><br>${v.sch.there.join(" · ") || "рейсов нет"}<br><br>`
           + `<b>От «${last}»</b><br>${v.sch.back.join(" · ") || "рейсов нет"}`;
    }
    return v.sch.times
      ? v.sch.times.join(" · ")
      : v.sch.periods.map(p => p.from === p.to ? p.from : `${p.from}–${p.to}, каждые ${p.every} мин`).join("<br>");
  };
  // ---------- автобусы: маршруты, варианты ----------
  function lineLengths(path) {
    const seg = [0];
    for (let i = 1; i < path.length; i++) seg.push(seg[i - 1] + map.distance(path[i - 1], path[i]));
    return seg;
  }
  function pointAtDist(path, seg, d) {
    d = clamp(d, 0, seg[seg.length - 1]);
    let i = 1;
    while (i < seg.length - 1 && seg[i] < d) i++;
    const t = (d - seg[i - 1]) / ((seg[i] - seg[i - 1]) || 1);
    return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t,
            path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
  }
  function alongPath(path, seg, p) {
    const pr = projectOnPath(p, path);
    return pr ? seg[pr.i] + pr.t * (seg[pr.i + 1] - seg[pr.i]) : 0;
  }

  const decor = L.layerGroup().addTo(layers.routes);
  let selRoute = null;

  DATA.routes.forEach(r => {
        if (isVan(r)) r.color = PINK;
    const raw = r.variants && r.variants.length
      ? r.variants
      : [{ path: r.path, stops: r.stops, name: r.name, schedule: r.schedule, speed: r.speed, twoWay: r.twoWay }];
    r._sel = 0;
    r._v = raw.map((v, i) => {
      const stops = (v.stops || []).map(s => typeof s === "string" ? stopsById[s] : s).filter(Boolean);
      const seg = lineLengths(v.path), len = seg[seg.length - 1] || 1;
      const speed = v.speed || r.speed || 8;
      const loop = map.distance(v.path[0], v.path[v.path.length - 1]) < 30;
      const twoWay = v.twoWay !== undefined ? v.twoWay : (r.twoWay !== undefined ? r.twoWay : !loop);
      const sch = normSchedule(v.schedule || r.schedule);
      const along = {};
      stops.forEach(s => { if (s.id) along[s.id] = alongPath(v.path, seg, s._pos || s.pos); });
      const line = L.polyline(v.path, { color: r.color, weight: 4, opacity: .45, lineJoin: "round", lineCap: "round" }).addTo(layers.routes);
      line.on("click", e => { if (editing()) return; L.DomEvent.stopPropagation(e); showRoute(r, i); });
      return {
        r, i, path: v.path, stops, seg, len, speed, twoWay, sch, along, line,
                deps: departures(sch), dur: len / speed,
        depsBack: sch.there ? departures({ times: sch.back }) : (twoWay ? departures(sch) : []),
        name: v.name || (stops.length ? `${stops[0].name} — ${stops[stops.length - 1].name}` : `Вариант ${i + 1}`)
      };
    });
  });

  function applyRouteStyles() {
    DATA.routes.forEach(r => r._v.forEach(v => {
      let st;
      if (!selRoute) st = { color: r.color, weight: 4, opacity: .45 };
      else if (selRoute.r !== r) st = { color: r.color, weight: 4, opacity: .22 };
      else if (selRoute.vi === v.i) st = { color: r.color, weight: 7, opacity: 1 };
      else st = { color: mix(r.color, "#ffffff", .5), weight: 6, opacity: .95 };
      v.line.setStyle(st);
    }));
    if (selRoute) selRoute.r._v[selRoute.vi].line.bringToFront();
  }
  function drawRouteDecor() {
    decor.clearLayers();
    if (!selRoute) return;
    const { r, vi } = selRoute, v = r._v[vi];
    v.stops.forEach(s => L.circleMarker(s._pos || s.pos, {
      radius: 5, color: r.color, weight: 3, fillColor: "#fff", fillOpacity: 1, interactive: false
    }).addTo(decor));
    const seen = new Set();
    r._v.forEach(w => [w.stops[0], w.stops[w.stops.length - 1]].forEach(s => {
      if (!s || seen.has(s.name)) return;
      seen.add(s.name);
      L.marker(s._pos || s.pos, {
        zIndexOffset: 300,
        icon: L.divIcon({ className: "", html: `<div class="rsp"><div class="rsi" style="background:${r.color}">${vehSvg(r)}</div><span>${s.name}</span></div>`, iconSize: [0, 0] })
      }).on("click", () => { if (s.id) showStop(s); }).addTo(decor);
    }));
  }
  function clearRouteSelection() {
    if (!selRoute) return;
    selRoute = null;
    decor.clearLayers();
    applyRouteStyles();
  }

    const busIcon = r => L.divIcon({
    className: "",
    html: `<div class="busm" style="--vc:${r.color}"><div class="bbody">${vehSvg(r)}</div><div class="bnum">${r.number}</div></div>`,
    iconSize: [0, 0]
  });
  // угол на экране: 0 = на восток, 90 = на юг
  function headingAt(v, d, dir) {
    let a = pointAtDist(v.path, v.seg, d), b = pointAtDist(v.path, v.seg, d + 6 * dir);
    if (map.distance(a, b) < .5) { b = a; a = pointAtDist(v.path, v.seg, d - 6 * dir); }
    const k = Math.cos(a[0] * Math.PI / 180);
    return Math.atan2(-(b[0] - a[0]) * M_LAT, (b[1] - a[1]) * M_LNG * k) * 180 / Math.PI;
  }
  const busPool = new Map();
  function tickBuses() {
    const now = nowSakh(), seen = new Set();
    DATA.routes.forEach(r => r._v.forEach(v => {
      [-86400, 0].forEach(off => v.deps.forEach(t => {
        const dep = t + off, el = now - dep;
        if (el < 0 || el >= v.dur) return;
        [1, -1].forEach(dir => {
          if (dir < 0 && !v.twoWay) return;
          const key = `${r.id}|${v.i}|${dep}|${dir}`;
          seen.add(key);
          const d = dir > 0 ? el * v.speed : v.len - el * v.speed;
          const pos = pointAtDist(v.path, v.seg, d);
          let m = busPool.get(key);
          if (!m) {
            m = L.marker(pos, { icon: busIcon(r), zIndexOffset: 500, keyboard: false }).addTo(layers.routes);
            m.on("click", () => showRoute(r, v.i));
            busPool.set(key, m);
          } else m.setLatLng(pos);
          // острый угол капли изначально смотрит под 135°
          m.getElement()?.firstChild?.style.setProperty("--rot", (headingAt(v, d, dir) - 135) + "deg");
        });
      }));
    }));
    busPool.forEach((m, k) => { if (!seen.has(k)) { layers.routes.removeLayer(m); busPool.delete(k); } });
  }
    function tickBuses() {
    const now = nowSakh(), seen = new Set();
    DATA.routes.forEach(r => r._v.forEach(v => {
      [1, -1].forEach(dir => {
        [-86400, 0].forEach(off => (dir > 0 ? v.deps : v.depsBack).forEach(t => {
          const dep = t + off, el = now - dep;
          if (el < 0 || el >= v.dur) return;
          const key = `${r.id}|${v.i}|${dep}|${dir}`;
          seen.add(key);
          const d = dir > 0 ? el * v.speed : v.len - el * v.speed;
          const pos = pointAtDist(v.path, v.seg, d);
          let m = busPool.get(key);
          if (!m) {
            m = L.marker(pos, { icon: busIcon(r), zIndexOffset: 500, keyboard: false }).addTo(layers.routes);
            m.on("click", () => showRoute(r, v.i));
            busPool.set(key, m);
          } else m.setLatLng(pos);
          m.getElement()?.firstChild?.style.setProperty("--rot", (headingAt(v, d, dir) - 135) + "deg");
        }));
      });
    }));
    busPool.forEach((m, k) => { if (!seen.has(k)) { layers.routes.removeLayer(m); busPool.delete(k); } });
  }

    function nextArrivals(r, stopId, count = 2) {
    const now = nowSakh(), res = [];
    r._v.forEach(v => {
      const a = v.along[stopId];
      if (a === undefined) return;
      [-86400, 0, 86400].forEach(off => {
        v.deps.forEach(t => { const f = t + off + a / v.speed; if (f >= now) res.push(f - now); });
        v.depsBack.forEach(t => { const b = t + off + (v.len - a) / v.speed; if (b >= now) res.push(b - now); });
      });
    });
    return res.sort((p, q) => p - q).slice(0, count);
  }
  const etaText = (r, stopId) => {
    const a = nextArrivals(r, stopId);
    if (!a.length) return "рейсов нет";
    return fmtDur(a[0]) + (a[1] !== undefined ? `, следующий через ${fmtDur(a[1], true)}` : "");
  };

  function showStop(s) {
    clearSelection();
    const rts = DATA.routes.filter(r => r._v.some(v => v.along[s.id] !== undefined));
    const side = sideText[s.sides === "left" || s.sides === "right" ? s.sides : "both"];
    openSheet(`
      <div class="title">${s.name}</div>
      <div class="sub">Остановка${s._road ? " · " + s._road.name : ""}</div>
      <div class="card">
        <h4>Маршруты</h4>
        ${rts.length ? rts.map(r => `<div class="row eta">
            <button class="badge" data-route="${r.id}" style="background:${r.color}">${r.number}</button>
            <span>—</span><span data-eta="${r.id}"></span></div>`).join("")
          : '<div class="row"><small>Маршрутов нет</small></div>'}
      </div>
      <div class="card"><div class="row">🚏 ${side}</div></div>
      <div class="actions">
        <button class="btn green" onclick="window.__copy('${s._pos[0].toFixed(6)}, ${s._pos[1].toFixed(6)}')">Координаты</button>
      </div>`);
    body.querySelectorAll("[data-route]").forEach(el => el.onclick = () =>
      showRoute(DATA.routes.find(r => r.id === el.dataset.route)));
    if (rts.length) startLive(() => body.querySelectorAll("[data-eta]").forEach(el =>
      el.textContent = etaText(DATA.routes.find(r => r.id === el.dataset.eta), s.id)));
  }

  function showRoute(r, vi) {
    if (vi === undefined) vi = r._sel || 0;
    clearSelection();
    r._sel = vi;
    selRoute = { r, vi };
    const v = r._v[vi];
    applyRouteStyles(); drawRouteDecor();
    map.fitBounds(v.line.getBounds(), { padding: [60, 60], paddingBottomRight: [60, 340] });

    const now = nowSakh();
        const next3 = list => [...list.filter(t => t >= now), ...list.map(t => t + 86400)].slice(0, 3).map(hm).join(", ") || "—";
    const nextDeps = v.sch.there
      ? `<br>туда: ${next3(v.deps)}<br>обратно: ${next3(v.depsBack)}`
      : next3(v.deps);
        const stopsHtml = v.stops.map(s => {
      const p = s._pos || s.pos;
      return `<div class="stop" data-lat="${p[0]}" data-lng="${p[1]}">${s.name}</div>`;
    }).join("");
    openSheet(`
      <div class="title"><span class="badge" style="background:${r.color}">${r.number}</span>${kindName(r)} ${r.number}<span class="live"></span></div>
      <div class="sub">${v.name}</div>
      ${r.fare ? `<div class="card">
        <h4>Стоимость проезда</h4>
        <div class="row">${r.fare.card} ₽ (по карте), ${r.fare.cash} ₽ (за наличные).</div>
        ${r.fareNote ? `<div class="row"><small>${r.fareNote}</small></div>` : ""}
      </div>` : ""}
      ${r._v.length > 1 ? `<div class="card vlink" id="openVariants">
        <svg class="i" viewBox="0 0 24 24"><path d="M7 20V5M3 9l4-4 4 4M17 4v15M13 15l4 4 4-4"/></svg>Другие варианты маршрута</div>` : ""}
      <div class="card">
        <h4>Расписание</h4>
        <div class="row"><small>Сейчас на Сахалине: ${hm(now)}</small></div>
        <div class="row">${schedText(v)}</div>
        <div class="row">Ближайшие отправления: ${nextDeps}</div>
      </div>
      <div class="card stops" style="--rc:${r.color}">${stopsHtml}</div>`);
    body.querySelectorAll(".stop").forEach(el => el.onclick = () =>
      map.flyTo([+el.dataset.lat, +el.dataset.lng], 18));
    const ov = $("#openVariants");
    if (ov) ov.onclick = () => openPicker(r);
  }

  // ---------- выбор варианта маршрута ----------
  const picker = $("#picker"), pickerBody = $("#pickerBody"), dim = $("#dim");
  const CHECK = '<svg class="i" style="stroke:var(--green);width:26px;height:26px" viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg>';
  const closePicker = () => { picker.classList.remove("show"); dim.classList.remove("show"); };
  function openPicker(r) {
    const cur = r._sel || 0;
    pickerBody.innerHTML = `
     <div class="title">${kindName(r)} ${r.number}</div>
      <div class="card vlist" style="margin-top:14px">${r._v.map((v, i) =>
        `<div class="vopt" data-i="${i}"><span>${v.name}</span>${i === cur ? CHECK : ""}</div>`).join("")}</div>`;
    pickerBody.querySelectorAll(".vopt").forEach(el => el.onclick = () => { closePicker(); showRoute(r, +el.dataset.i); });
    picker.classList.add("show"); dim.classList.add("show");
  }
  $("#pickerClose").onclick = closePicker;
  dim.onclick = closePicker;

  // ---------- разметка ----------
  const markStyles = {
    solid:     { color: "#fff", weight: 2 },
    double:    { color: "#ffd400", weight: 2 },
    dashed:    { color: "#fff", weight: 2, dashArray: "10 10" },
    stop:      { color: "#fff", weight: 4 },
    crosswalk: { color: "#fff", weight: 14, dashArray: "4 5", lineCap: "butt" }
  };
  function offsetPath(path, dLng) { return path.map(p => [p[0], p[1] + dLng]); }
  DATA.markings.forEach(mk => {
    const st = markStyles[mk.type] || markStyles.solid;
    L.polyline(mk.path, { ...st, opacity: .9, interactive: false }).addTo(layers.markings);
    if (mk.type === "double")
      L.polyline(offsetPath(mk.path, 0.00003), { ...st, opacity: .9, interactive: false }).addTo(layers.markings);
  });

  // ---------- новостройки ----------
  DATA.construction.forEach(c => {
    const poly = L.polygon(c.poly, {
      color: "#a88a2a", weight: 1.5, fillColor: "#7a6130", fillOpacity: .75, dashArray: "6 4"
    }).addTo(layers.construction);
    poly.bindTooltip(c.name, { permanent: true, direction: "center", className: "lbl" });
    poly.on("click", e => {
      if (editing()) return;
      L.DomEvent.stopPropagation(e);
      clearSelection();
      openSheet(`
        <div class="title">${c.name}</div>
        <div class="sub">Строится</div>
        <div class="card">
          <div class="row">${c.info}</div>
          ${c.floors ? `<div class="row">Этажей: ${c.floors}</div>` : ""}
          <div class="row">Сдача: <b>${c.due}</b></div>
        </div>`);
    });
  });

  // ---------- видимость слоёв ----------
  const on = n => { const cb = document.querySelector(`[data-layer="${n}"]`); return !cb || cb.checked; };
  const setVis = (l, v) => v ? map.addLayer(l) : map.removeLayer(l);
  const syncLayers = () => {
    const z = map.getZoom();
    ["districts", "roads", "objects", "stops", "routes", "construction", "water", "parks", "parkings", "barriers"].forEach(n => setVis(layers[n], on(n)));
    setVis(layers.roadLabels, on("roads"));
    setVis(layers.waterLabels, on("water"));
    setVis(layers.parkItems, on("parks"));
    setVis(layers.parkTrees, on("parks") && z >= 16);
    setVis(layers.markings, on("markings") && z >= 17);
    setVis(layers.lights, on("lights") && z >= 16);
  };
  document.querySelectorAll("[data-layer]").forEach(cb => cb.onchange = syncLayers);

  map.on("zoomend", () => { updateHouseLabels(); updateDistricts(); updateParks(); updateParkings(); updateBarriers(); drawLabels(); syncLayers(); });
  updateHouseLabels(); updateDistricts(); updateParks(); updateParkings(); updateBarriers(); updateStops(); drawLabels(); syncLayers();

  // ---------- нижняя панель: Меню · Поиск · + · − ----------
  const dock = $("#dock"), search = $("#search"), menu = $("#layersMenu");
  const resWrap = $("#results"), results = $("#resList"), clr = $("#searchClear");
  const closeMenu = () => menu.classList.remove("open");
  document.addEventListener("pointerdown", e => {
    if (menu.classList.contains("open") && !e.target.closest("#layersMenu,#tabbar")) closeMenu();
  }, true);
  $("#zoomIn").onclick = () => map.zoomIn();
  $("#zoomOut").onclick = () => map.zoomOut();

  const openSearch = () => {
    closeMenu();
    dock.classList.add("open");
    search.focus({ preventScroll: true });
  };
  const closeSearch = () => {
    search.value = ""; search.blur(); clr.hidden = true;
    resWrap.classList.remove("show");
    dock.classList.remove("open");
  };
  // ---- панель-линза: вкладки «Меню» и «Поиск» ----
  (() => {
    const bar = $("#tabbar"), tabsA = $("#tabsA"), tabsB = $("#tabsB"), lens = $("#lens");
    const TABS = [
      { name: "Меню", icon: '<path d="M4 7h16M4 12h16M4 17h16"/>' },
      { name: "Поиск", icon: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>' }
    ];
    tabsA.innerHTML = tabsB.innerHTML = TABS.map(t =>
      `<div class="tab"><svg viewBox="0 0 24 24">${t.icon}</svg><span>${t.name}</span></div>`).join("");
    const n = TABS.length, PAD = 4;
    let tabIdx = 0, barW = 0, tw = 0, x = 0, v = 0, target = 0, sc = 1, sv = 0;
    let pressed = false, raf = 0, last = 0, lastPx = 0;

    const render = () => {
      const sx = sc * (1 + Math.min(Math.abs(v) / 4000, .15));
      const sy = sc * (1 - Math.min(Math.abs(v) / 8000, .07));
      lens.style.transform = `translate3d(${x}px,0,0) scale(${sx},${sy})`;
      tabsB.style.transform = `translate3d(${-x}px,0,0)`;
      const c = x + tw / 2, h = tw * sx / 2;
      tabsA.style.setProperty("--a", (c - h) + "px");
      tabsA.style.setProperty("--b", (c + h) + "px");
    };
    const tick = t => {
      const dt = Math.min(.032, (t - last) / 1000 || .016); last = t;
      const k = pressed ? 420 : 200, d = pressed ? 36 : 15;
      v += (k * (target - x) - d * v) * dt; x += v * dt;
      const st = pressed ? 1.2 : 1;
      sv += (320 * (st - sc) - 24 * sv) * dt; sc += sv * dt;
      render();
      if (Math.abs(target - x) < .15 && Math.abs(v) < 4 && Math.abs(st - sc) < .002 && Math.abs(sv) < .02) {
        x = target; v = 0; sc = st; sv = 0; render(); raf = 0; return;
      }
      raf = requestAnimationFrame(tick);
    };
    const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    const layout = () => {
      barW = bar.clientWidth; tw = (barW - PAD * 2) / n;
      lens.style.width = tw + "px";
      tabsB.style.width = barW + "px";
      if (!pressed) x = target = PAD + tabIdx * tw;
      render();
    };
    new ResizeObserver(layout).observe(bar);
    layout();

    const moveTo = e => {
      const r = bar.getBoundingClientRect();
      lastPx = e.clientX - r.left;
      target = clamp(lastPx - tw / 2, PAD - 6, barW - PAD - tw + 6);
    };
    bar.addEventListener("pointerdown", e => {
      if (dock.classList.contains("open")) return;   // идёт поиск — не перехватываем ввод
      bar.setPointerCapture(e.pointerId);
      pressed = true; bar.classList.add("pressed");
      moveTo(e); kick();
    });
    bar.addEventListener("pointermove", e => { if (pressed) { moveTo(e); kick(); } });
    const endPress = () => {
      if (!pressed) return;
      pressed = false; bar.classList.remove("pressed");
      const i = clamp(Math.floor((lastPx - PAD) / tw), 0, n - 1);
      tabIdx = i; target = PAD + i * tw;
      kick();
      if (i === 0) menu.classList.toggle("open"); else openSearch();
    };
    bar.addEventListener("pointerup", endPress);
    bar.addEventListener("pointercancel", endPress);
  })();
  $("#searchClose").onclick = closeSearch;
  clr.onclick = () => { search.value = ""; search.oninput(); search.focus(); };

  search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    clr.hidden = !search.value;
    if (!q) { resWrap.classList.remove("show"); return; }
    const hits = [
      ...DATA.objects.filter(o => (o.name + o.type).toLowerCase().includes(q))
        .map(o => ({ t: o.name, s: o.type, go: () => { map.flyTo(o.pos, 18); showObject(o, objMarkers[o.id].m); } })),
      ...(DATA.parks || []).filter(p => (p.name + (p.type || "")).toLowerCase().includes(q))
        .map(p => ({ t: p.name, s: p.type || "Парк", go: () => { map.flyTo(p.pos, 17); showPark(p); } })),
      ...(DATA.parkings || []).filter(p => parkingRefs[p.id] && ((p.name || "") + " парковка").toLowerCase().includes(q))
        .map(p => ({ t: p.name || "Парковка", s: "Парковка", go: () => { map.flyTo(p.pos, 18); showParking(p); } })),
      ...(DATA.districts || []).filter(d => (d.name + (d.type || "")).toLowerCase().includes(q))
        .map(d => ({ t: d.name, s: d.type || "Район", go: () => { map.flyTo(d.pos, 15); showDistrict(d); } })),
      ...(DATA.stops || []).filter(s => s.name.toLowerCase().includes(q))
        .map(s => ({ t: s.name, s: "Остановка", go: () => { map.flyTo(s._pos, 18); showStop(s); } })),
            ...DATA.routes.filter(r => (kindName(r) + " " + r.number).toLowerCase().includes(q))
        .map(r => ({ t: kindName(r) + " " + r.number, s: "Маршрут", go: () => showRoute(r) })),
      ...DATA.cities.map((c, i) => ({ c, i })).filter(({ c }) => c.name.toLowerCase().includes(q))
        .map(({ c, i }) => ({ t: c.name, s: "Город", go: () => { setCity(i, false); map.flyTo(c.center, c.zoom); } }))
    ];
    results.innerHTML = "";
    hits.slice(0, 8).forEach(h => {
      const d = document.createElement("div");
      d.className = "res"; d.innerHTML = `${h.t}<small>${h.s}</small>`;
      d.onclick = () => { closeSearch(); h.go(); };
      results.appendChild(d);
    });
    resWrap.classList.toggle("show", hits.length > 0);
  };

  // ---------- режим координат + рисование контура ----------
  let tt = 0;
  const toast = msg => {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2200);
  };
  window.__copy = txt => { navigator.clipboard?.writeText(txt); toast("Скопировано: " + txt); };

  // ---------- редактор: типы, выравнивание 45°/90°, закругления, расстояния, площадь ----------
  const draft = [];                 // { p:[lat,lng], raw:[lat,lng], snapped:bool }
  let mids = {};                    // ручки закругления: ключ = индекс конечной точки сегмента, "c" = замыкающий сегмент
  let drawType = "street", alignStep = 45;   // 45 = и 45°, и 90°; 90 = только 90°; 0 = выкл
  const shapeLayer = L.layerGroup().addTo(map);
  const handleLayer = L.layerGroup().addTo(map);
  const ghost = L.polyline([], { color: "#4da3ff", weight: 2, dashArray: "4 6", interactive: false }).addTo(map);
  const pts = () => draft.map(d => d.p);
  const pt = p => `[${p[0].toFixed(6)}, ${p[1].toFixed(6)}]`;
  const isPoly = () => drawType === "building" || drawType === "curve";
  const canAlign = () => drawType === "building" || drawType === "curve";
  const canCurve = () => drawType === "curve";

  // локальные метры вокруг точки o
  const scale = o => ({
    sy: map.distance(o, [o[0] + .001, o[1]]) / .001,
    sx: map.distance(o, [o[0], o[1] + .001]) / .001
  });
  const toXY = (p, o, s) => [(p[1] - o[1]) * s.sx, (p[0] - o[0]) * s.sy];
  const fromXY = (v, o, s) => [o[0] + v[1] / s.sy, o[1] + v[0] / s.sx];

  const fmtLen = m => m < 1000 ? `${m.toFixed(m < 10 ? 2 : 1)} м` : `${(m / 1000).toFixed(m < 10000 ? 3 : 2)} км`;
  const fmtArea = a => a < 1e6 ? `${Math.round(a).toLocaleString("ru-RU")} м²` : `${(a / 1e6).toFixed(3)} км²`;
  const pathLen = (a, closed) => {
    let s = 0;
    for (let i = 1; i < a.length; i++) s += map.distance(a[i - 1], a[i]);
    if (closed && a.length > 2) s += map.distance(a[a.length - 1], a[0]);
    return s;
  };
  const polyArea = a => {
    if (a.length < 3) return 0;
    const o = a[0], s = scale(o), v = a.map(p => toXY(p, o, s));
    let t = 0;
    for (let i = 0; i < v.length; i++) {
      const [x0, y0] = v[i], [x1, y1] = v[(i + 1) % v.length];
      t += x0 * y1 - x1 * y0;
    }
    return Math.abs(t) / 2;
  };

  // дуга окружности через три точки: начало p0, «ручка» m, конец p1. Возвращает промежуточные точки дуги.
  const normA = a => Math.atan2(Math.sin(a), Math.cos(a));
  function arcInner(p0, m, p1) {
    if (!m) return [];
    const s = scale(p0), A = [0, 0], B = toXY(m, p0, s), C = toXY(p1, p0, s);
    const d = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
    if (Math.abs(d) < 1e-6) return [];
    const b2 = B[0] * B[0] + B[1] * B[1], c2 = C[0] * C[0] + C[1] * C[1];
    const ux = (b2 * (C[1] - A[1]) + c2 * (A[1] - B[1])) / d;
    const uy = (b2 * (A[0] - C[0]) + c2 * (B[0] - A[0])) / d;
    const R = Math.hypot(ux, uy);
    if (!isFinite(R) || R > 5e4) return [];
    const a0 = Math.atan2(A[1] - uy, A[0] - ux);
    const am = Math.atan2(B[1] - uy, B[0] - ux);
    const a1 = Math.atan2(C[1] - uy, C[0] - ux);
    const dm = normA(am - a0), d1 = normA(a1 - a0);
    if (Math.abs(d1) < 1e-9) return [];
    const sweep = (dm * d1 > 0 && Math.abs(dm) <= Math.abs(d1)) ? d1 : (d1 > 0 ? d1 - 2 * Math.PI : d1 + 2 * Math.PI);
    const n = clamp(Math.ceil(Math.abs(sweep) / (Math.PI / 18)), 2, 72);   // шаг ~10°
    const out = [];
    for (let k = 1; k < n; k++) {
      const an = a0 + sweep * k / n;
      out.push(fromXY([ux + R * Math.cos(an), uy + R * Math.sin(an)], p0, s));
    }
    return out;
  }
  // расстояние от точки m до прямой p0–p1 в метрах
  function offLine(p0, p1, m) {
    const s = scale(p0), v = toXY(p1, p0, s), w = toXY(m, p0, s), l = Math.hypot(v[0], v[1]);
    return l ? Math.abs(v[0] * w[1] - v[1] * w[0]) / l : 0;
  }
  const segList = () => {
    const out = [], n = draft.length;
    for (let i = 1; i < n; i++) out.push({ a: i - 1, b: i, k: String(i) });
    if (isPoly() && n >= 3) out.push({ a: n - 1, b: 0, k: "c" });
    return out;
  };
  const segPts = sg => {
    const P = draft[sg.a].p, Q = draft[sg.b].p;
    return [P, ...arcInner(P, canCurve() ? mids[sg.k] : null, Q), Q];
  };
  // итоговый контур (с точками дуг)
  const contour = () => {
    if (!draft.length) return [];
    const out = [draft[0].p];
    segList().forEach(sg => {
      const a = segPts(sg);
      out.push(...(sg.k === "c" ? a.slice(1, -1) : a.slice(1)));
    });
    return out;
  };

  // выравнивание: новая сторона «примагничивается» к направлениям, кратным 45° (или 90°)
  // относительно предыдущей стороны и первой стороны. Для второй точки — относительно осей карты.
  const TOL = 9 * Math.PI / 180;
  function snapPoint(raw) {
    if (!alignStep || !canAlign() || !draft.length) return { p: raw, snapped: false };
    const n = draft.length, P = draft[n - 1].p, s = scale(P);
    const dir = (a, b) => { const A = toXY(a, P, s), B = toXY(b, P, s); return Math.atan2(B[1] - A[1], B[0] - A[0]); };
    const bases = n >= 2 ? [dir(draft[n - 2].p, P), dir(draft[0].p, draft[1].p)] : [0];
    const R = toXY(raw, P, s), r = Math.hypot(R[0], R[1]);
    if (r < .5) return { p: raw, snapped: false };
    const a = Math.atan2(R[1], R[0]);
    const step = alignStep * Math.PI / 180, cnt = Math.round(2 * Math.PI / step);
    let best = null;
    bases.forEach(b0 => { for (let k = 0; k < cnt; k++) {
      const c = b0 + k * step;
      const d = Math.atan2(Math.sin(a - c), Math.cos(a - c));
      if (Math.abs(d) < TOL && (!best || Math.abs(d) < Math.abs(best.d))) best = { c, d };
    } });
    if (!best) return { p: raw, snapped: false };
    const len = r * Math.cos(best.d);
    return { p: fromXY([Math.cos(best.c) * len, Math.sin(best.c) * len], P, s), snapped: true };
  }

  // ---------- авто-маршрут по дорогам (режим «Маршрут») ----------
  const JOIN = 6, ATTACH = 40;   // м: склейка близких дорог / макс. расстояние тапа до дороги
  const gdist = (a, b) => {
    const k = Math.cos(a[0] * Math.PI / 180);
    return Math.hypot((a[0] - b[0]) * M_LAT, (a[1] - b[1]) * M_LNG * k);
  };
  const r6 = p => [+p[0].toFixed(6), +p[1].toFixed(6)];
  let G = null, routeSeq = 0;

  function buildGraph() {
    const nodes = [], adj = [];
    const add = p => { nodes.push(p); adj.push([]); return nodes.length - 1; };
    const edge = (a, b, w, one) => { adj[a].push([b, w]); if (!one) adj[b].push([a, w]); };
    const roads = DATA.roads.filter(r => r.type !== "path" && r.path.length > 1);
    const ids = roads.map(rd => rd.path.map(p => add(p)));
    const segJ = new Map();      // "дорога:сегмент" -> узлы-перекрёстки на сегменте
    const addJ = (ri, i, t, id) => {
      const k = ri + ":" + i;
      if (!segJ.has(k)) segJ.set(k, []);
      segJ.get(k).push({ id, t });
    };

    // 1) пересечения сегментов разных дорог
    const bb = roads.map(rd => {
      const la = rd.path.map(p => p[0]), ln = rd.path.map(p => p[1]);
      return [Math.min(...la), Math.max(...la), Math.min(...ln), Math.max(...ln)];
    });
    for (let a = 0; a < roads.length; a++) for (let b = a + 1; b < roads.length; b++) {
      if (bb[a][0] > bb[b][1] || bb[b][0] > bb[a][1] || bb[a][2] > bb[b][3] || bb[b][2] > bb[a][3]) continue;
      const A = roads[a].path, B = roads[b].path;
      for (let i = 0; i < A.length - 1; i++) {
        const p1 = A[i], p2 = A[i + 1];
        for (let j = 0; j < B.length - 1; j++) {
          const q1 = B[j], q2 = B[j + 1];
          if (Math.max(p1[0], p2[0]) < Math.min(q1[0], q2[0]) || Math.max(q1[0], q2[0]) < Math.min(p1[0], p2[0]) ||
              Math.max(p1[1], p2[1]) < Math.min(q1[1], q2[1]) || Math.max(q1[1], q2[1]) < Math.min(p1[1], p2[1])) continue;
          const d1y = p2[0] - p1[0], d1x = p2[1] - p1[1], d2y = q2[0] - q1[0], d2x = q2[1] - q1[1];
          const den = d1x * d2y - d1y * d2x;
          if (Math.abs(den) < 1e-18) continue;
          const t = ((q1[1] - p1[1]) * d2y - (q1[0] - p1[0]) * d2x) / den;
          const u = ((q1[1] - p1[1]) * d1y - (q1[0] - p1[0]) * d1x) / den;
          if (t <= .001 || t >= .999 || u <= .001 || u >= .999) continue;
          const J = add([p1[0] + d1y * t, p1[1] + d1x * t]);
          addJ(a, i, t, J); addJ(b, j, u, J);
        }
      }
    }

    // 2) стыки: вершина одной дороги лежит на другой (или почти)
    const links = [];
    roads.forEach((rd, ri) => rd.path.forEach((p, i) => roads.forEach((rb, rj) => {
      if (rj === ri) return;
      const pr = projectOnPath(p, rb.path);
      if (!pr || pr.d > JOIN) return;
      let target;
      if (pr.t < .001) target = ids[rj][pr.i];
      else if (pr.t > .999) target = ids[rj][pr.i + 1];
      else { target = add(pr.pos); addJ(rj, pr.i, pr.t, target); }
      links.push([ids[ri][i], target, pr.d < .5 ? 0 : pr.d + 3]);   // +3 м: штраф за «прыжок» между дорогами
    })));

    // 3) рёбра вдоль дорог (с учётом узлов на сегментах)
    const chain = new Map();
    roads.forEach((rd, ri) => {
      for (let i = 0; i < rd.path.length - 1; i++) {
        const js = (segJ.get(ri + ":" + i) || []).sort((x, y) => x.t - y.t);
        const ch = [{ id: ids[ri][i], t: 0 }, ...js, { id: ids[ri][i + 1], t: 1 }];
        chain.set(ri + ":" + i, ch);
        for (let k = 0; k < ch.length - 1; k++)
          edge(ch[k].id, ch[k + 1].id, gdist(nodes[ch[k].id], nodes[ch[k + 1].id]), rd.oneway);
      }
    });
    links.forEach(([a, b, w]) => edge(a, b, w, false));
    return { nodes, adj, roads, chain };
  }
  const graph = () => G || (G = buildGraph());

  // привязка точки к центру ближайшей дороги
  function attach(p) {
    const g = graph();
    let best = null;
    g.roads.forEach((rd, ri) => {
      const pr = projectOnPath(p, rd.path);
      if (pr && (!best || pr.d < best.d)) best = { ...pr, ri };
    });
    return best && best.d <= ATTACH ? best : null;
  }

  // кратчайший путь по дорогам между двумя привязанными точками
  function findRoute(P, Q) {
    const g = graph(), n = g.nodes.length;
    if (P.ri === Q.ri && P.i === Q.i) return [P.pos, Q.pos];
    const nb = A => {
      const ch = g.chain.get(A.ri + ":" + A.i);
      let k = 0;
      while (k < ch.length - 2 && ch[k + 1].t < A.t) k++;
      return [ch[k].id, ch[k + 1].id];
    };
    const nP = nb(P), nQ = nb(Q);
    const startIds = g.roads[P.ri].oneway ? [nP[1]] : nP;
    const endIds = g.roads[Q.ri].oneway ? [nQ[0]] : nQ;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    startIds.forEach(id => { dist[id] = gdist(P.pos, g.nodes[id]); });
    const tc = new Map(endIds.map(id => [id, gdist(Q.pos, g.nodes[id])]));
    let bestCost = Infinity, bestNode = -1;
    for (;;) {
      let u = -1, m = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < m) { m = dist[i]; u = i; }
      if (u < 0 || m >= bestCost) break;
      done[u] = 1;
      if (tc.has(u) && m + tc.get(u) < bestCost) { bestCost = m + tc.get(u); bestNode = u; }
      g.adj[u].forEach(([v, w]) => { if (dist[v] > m + w) { dist[v] = m + w; prev[v] = u; } });
    }
    if (bestNode < 0) return null;
    const seq = [];
    for (let x = bestNode; x !== -1; x = prev[x]) seq.push(x);
    seq.reverse();
    const pts = [P.pos, ...seq.map(i => g.nodes[i]), Q.pos];
    return pts.filter((p, k) => k === 0 || gdist(pts[k - 1], p) > .3);   // убрать дубли
  }

  function addRoutePoint(raw) {
    const q = attach(raw);
    if (!q) return toast("Рядом нет дороги (до 40 м)");
    if (!draft.length) {
      draft.push({ p: r6(q.pos), raw, snapped: true, g: ++routeSeq });
      redrawDraft();
      return toast("Начало на дороге. Ставьте конец маршрута");
    }
    const last = draft[draft.length - 1];
    const s = attach(last.p);
    if (!s) return toast("Предыдущая точка не на дороге");
    const path = findRoute(s, q);
    if (!path) return toast("Путь по дорогам не найден");
    const gid = ++routeSeq;
    const out = path.map(r6);
    out.forEach((p, k) => {
      if (k === 0 && map.distance(p, last.p) < .5) return;
      draft.push({ p, raw: p, snapped: false, via: k < out.length - 1, g: gid });
    });
    redrawDraft();
    toast(`Маршрут: ${fmtLen(pathLen(out, false))}, точек: ${out.length}`);
  }

  const redrawShape = () => {
    shapeLayer.clearLayers();
    const a = contour();
    const poly = a.length >= 3 && isPoly();
    if (poly) L.polygon(a, { color: "#4da3ff", weight: 2, fillOpacity: .2, dashArray: "6 4", interactive: false }).addTo(shapeLayer);
    else if (a.length >= 2) L.polyline(a, { color: "#4da3ff", weight: 2, dashArray: "6 4", interactive: false }).addTo(shapeLayer);

    // длины сегментов (у дуг — длина дуги)
        if (drawType !== "route") segList().forEach(sg => {
      const pp = segPts(sg), P = pp[0], Q = pp[pp.length - 1];      const bent = canCurve() && mids[sg.k];
      const pos = bent ? mids[sg.k] : [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
      L.marker(pos, {
        interactive: false, keyboard: false,
        icon: L.divIcon({ className: "", html: `<div class="seglbl${canCurve() ? " up" : ""}">${fmtLen(pathLen(pp, false))}</div>`, iconSize: [0, 0] })
      }).addTo(shapeLayer);
    });

        draft.forEach((d, i) => {
      if (d.via) return;
      const c = L.circleMarker(d.p, {        radius: i ? 4 : 8, color: "#fff", weight: 2,
        fillColor: i ? (d.snapped ? "#ffd400" : "#4da3ff") : "#34c759", fillOpacity: 1, interactive: false
      }).addTo(shapeLayer);
      if (i === 0) c.bindTooltip("начало", { permanent: true, direction: "top", className: "lbl" });
    });

    // статистика
    const len = pathLen(a, poly), area = polyArea(a);
    const last = draft.length > 1 ? map.distance(draft[draft.length - 2].p, draft[draft.length - 1].p) : 0;
    let h = `<small>Точек: ${draft.length}${a.length !== draft.length ? ` (с дугами: ${a.length})` : ""}</small><br>`;
        if (drawType === "street" || drawType === "route") h += `Длина: ${fmtLen(len)}` + (draft.length > 1 && drawType === "street" ? ` <small>· последний ${fmtLen(last)}</small>` : "");    else if (drawType === "building" || drawType === "curve") h += `Периметр: ${fmtLen(len)}<br>Площадь: ${fmtArea(area)}`;
    else h += `Длина: ${fmtLen(len)}` + (a.length >= 3 ? `<br>Площадь: ${fmtArea(area)}` : "");
    if (canCurve() && draft.length >= 2) h += `<br><small>Потяните кружок на стороне, чтобы изогнуть её. Двойной тап — выпрямить.</small>`;
    if (drawType === "route") h += `<br><small>Тап — начало, следующий тап — конец: путь проложится по дорогам. Ещё тап продолжит от последней точки.</small>`;
    $("#drawStats").innerHTML = h;
  };

  // ручки закругления: на середине каждой стороны, тянутся в любую сторону
  const redrawHandles = () => {
    handleLayer.clearLayers();
    if (!editing() || !canCurve()) return;
    segList().forEach(sg => {
      const P = draft[sg.a].p, Q = draft[sg.b].p;
      const pos = mids[sg.k] || [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
      const m = L.marker(pos, {
        draggable: true, keyboard: false, zIndexOffset: 1000,
        icon: L.divIcon({ className: "", html: `<div class="hdl${mids[sg.k] ? " bent" : ""}"></div>`, iconSize: [0, 0] })
      }).addTo(handleLayer);
      m.on("drag", e => {
        const ll = e.target.getLatLng();
        mids[sg.k] = [ll.lat, ll.lng];
        redrawShape();
      });
      m.on("dragend", e => {
        const ll = e.target.getLatLng();
        if (offLine(P, Q, [ll.lat, ll.lng]) < .3) delete mids[sg.k];
        else mids[sg.k] = [+ll.lat.toFixed(6), +ll.lng.toFixed(6)];
        redrawDraft();
      });
      m.on("dblclick", e => {
        L.DomEvent.stop(e);
        delete mids[sg.k];
        redrawDraft();
      });
    });
  };
  const redrawDraft = () => { redrawShape(); redrawHandles(); };

  // переключатели панели
  const ALIGN_TXT = { 45: "Выравн.: 45° и 90°", 90: "Выравн.: только 90°", 0: "Выравн.: выкл" };
  const syncAlignBtn = () => {
    const b = $("#drawAlign");
    b.textContent = ALIGN_TXT[alignStep];
    b.classList.toggle("on", alignStep > 0);
  };
  document.querySelectorAll("#drawType button").forEach(b => b.onclick = () => {
    drawType = b.dataset.t;
    document.querySelectorAll("#drawType button").forEach(x => x.classList.toggle("on", x === b));
    $("#drawAlign").hidden = !canAlign();
    ghost.setLatLngs([]); redrawDraft();
  });
  $("#drawAlign").onclick = () => {
    alignStep = alignStep === 45 ? 90 : alignStep === 90 ? 0 : 45;
    syncAlignBtn();
  };
  syncAlignBtn();
  $("#drawRaw").onclick = () => {           // отменить выравнивание у последней точки
    const d = draft[draft.length - 1];
    if (!d || !d.snapped) return toast("Последняя точка не выравнивалась");
    d.p = d.raw; d.snapped = false; redrawDraft();
    toast("Точка поставлена как тапнули");
  };
  $("#editMode").onchange = () => {
    $("#drawPanel").classList.toggle("show", editing());
    if (!editing()) ghost.setLatLngs([]);
    redrawDraft();
  };
  $("#drawUndo").onclick = () => {
    const n = draft.length;
    if (n) { delete mids[String(n - 1)]; delete mids.c; }
    const gid = n && draft[n - 1].g;
    if (gid) while (draft.length && draft[draft.length - 1].g === gid) draft.pop();
    else draft.pop();
    redrawDraft();
  };
  $("#drawClear").onclick = () => { draft.length = 0; mids = {}; ghost.setLatLngs([]); redrawDraft(); };
  $("#drawCopy").onclick = () => {
    if (!draft.length) return toast("Контур пуст");
    // формат: [46.0000, 125.0000],[46.6666, 125.6666],[46.8888, 125.8888]
    const out = contour().map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]);
    navigator.clipboard?.writeText(out.map(pt).join(","));
    toast(`Скопировано (${out.length} точек)`);
  };
  redrawDraft();

  // предпросмотр на ПК: линия от последней точки к курсору (жёлтая = выровнено)
  map.on("mousemove", e => { if (!editing() || !draft.length) { if (ghost.getLatLngs().length) ghost.setLatLngs([]); return; }
    if (drawType === "route") { if (ghost.getLatLngs().length) ghost.setLatLngs([]); return; }
    const r = snapPoint([e.latlng.lat, e.latlng.lng]);
    ghost.setStyle({ color: r.snapped ? "#ffd400" : "#4da3ff" });
    ghost.setLatLngs([draft[draft.length - 1].p, r.p]);
  });

    map.on("click", e => {
    if (editing()) {
      if (drawType === "route") { addRoutePoint([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)]); return; }
      const raw = [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)];
      const r = snapPoint(raw);
      const p = r.snapped ? [+r.p[0].toFixed(6), +r.p[1].toFixed(6)] : raw;
      delete mids.c;                       // замыкающая сторона меняется
      draft.push({ p, raw, snapped: r.snapped });
      redrawDraft();
      navigator.clipboard?.writeText(pt(p));
      toast(`${pt(p)} · точка ${draft.length}${r.snapped ? " · выровнено" : ""}`);
      return;
    }
    closeMenu();
    if (dock.classList.contains("open")) { closeSearch(); return; }
    if (sheetOpen()) closeSheet();
  });
    // автобусы и маршрутки
  tickBuses();
  setInterval(tickBuses, 500);

  // метро и электрички
    window.LM = { map, openSheet, clearSelection, editing, nowSakh, fmtDur,
                lineLengths, pointAtDist, alongPath, departures, normSchedule,
                draft, redrawDraft, toast, dropClosing: () => delete mids.c };
  window.initRail?.();
  window.initTools?.();
})();