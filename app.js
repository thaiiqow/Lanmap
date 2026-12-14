(() => {
  const $ = s => document.querySelector(s);
  const map = L.map("map", { zoomControl: false, attributionControl: true })
    .setView(DATA.cities[0].center, DATA.cities[0].zoom);
  L.control.zoom({ position: "bottomright" }).addTo(map);

  L.tileLayer("https://api.maptiler.com/maps/streets-v2-dark/{z}/{x}/{y}.png?key=MgU7lgK1QQx2ygXSaqR7#1.0/27.11731/121.11297", {
  maxZoom: 20,
  attribution: "&copy; MapTiler &copy; Satellite Plain"
}).addTo(map);

  // порядок слоёв: реки < дороги < всё остальное
  map.createPane("waterPane").style.zIndex = 360;
  map.createPane("roadsPane").style.zIndex = 380;

  const layers = {
    roads: L.layerGroup().addTo(map),
    objects: L.layerGroup().addTo(map),
    routes: L.layerGroup().addTo(map),
    markings: L.layerGroup().addTo(map),
    construction: L.layerGroup().addTo(map),
    water: L.layerGroup().addTo(map)
  };

  // ---------- нижняя карточка ----------
  const sheet = $("#sheet"), body = $("#sheetBody");
  let selectedMarker = null;
  const openSheet = html => { body.innerHTML = html; sheet.hidden = false; sheet.scrollTop = 0; };
  const closeSheet = () => {
    sheet.hidden = true;
    if (selectedMarker) selectedMarker.getElement()?.firstChild?.classList.remove("sel");
    selectedMarker = null;
    resetRoutes();
  };
  $("#sheetClose").onclick = closeSheet;
  const fmt = n => n.toLocaleString("ru-RU");
  const photoTag = src => `<img class="photo" src="${src || ""}" alt="" onerror="this.removeAttribute('src')">`;

  // ---------- города ----------
  const chips = $("#cities");
  DATA.cities.forEach((c, i) => {
    const b = document.createElement("button");
    b.className = "chip" + (i === 0 ? " active" : "");
    b.textContent = c.name;
    b.onclick = () => {
      map.flyTo(c.center, c.zoom, { duration: 1 });
      chips.querySelectorAll(".chip").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
    };
    chips.appendChild(b);
    L.marker(c.center, {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: "", html: `<div class="cityname">${c.name}</div>`, iconSize: [0, 0] })
    }).addTo(map).setZIndexOffset(-1000);
  });

  // ---------- реки ----------
  DATA.water.forEach(w => {
    L.polyline(w.path, { pane: "waterPane", color: "#2c5d8f", weight: 9, opacity: .85, lineCap: "round" })
      .bindTooltip(w.name, { sticky: true }).addTo(layers.water);
  });

  // ---------- дороги ----------
  // base — ширина в пикселях на 16 зуме; растёт/уменьшается вместе с зумом
  const roadTypes = {
    main:   { base: 12, fill: "#5b6190", casing: "#2b2e47", label: "Магистраль" },
    street: { base: 8,  fill: "#4d5279", casing: "#2b2e47", label: "Улица" },
    alley:  { base: 4,  fill: "#41465f", casing: "#262838", label: "Проезд" },
    path:   { base: 2,  fill: "#8d8f9e", casing: null,      label: "Пешеходная дорожка", dash: "4 5" }
  };
  const roadScale = z => Math.min(3, Math.max(.45, Math.pow(2, (z - 16) * .75)));
  const roadLines = [];
  DATA.roads.forEach(rd => {
    const t = roadTypes[rd.type] || roadTypes.street;
    const casing = t.casing && L.polyline(rd.path, {
      pane: "roadsPane", color: t.casing, weight: t.base + 3, lineCap: "round", lineJoin: "round", interactive: false
    }).addTo(layers.roads);
    const line = L.polyline(rd.path, {
      pane: "roadsPane", color: t.fill, weight: t.base, lineCap: "round", lineJoin: "round",
      dashArray: t.dash || null
    }).addTo(layers.roads);
    line.bindTooltip(rd.name, { sticky: true });
    line.on("click", e => {
      L.DomEvent.stopPropagation(e);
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

  // ---------- объекты ----------
  const objMarkers = {};
  function showObject(o, m) {
    if (selectedMarker) selectedMarker.getElement()?.firstChild?.classList.remove("sel");
    selectedMarker = m;
    m.getElement()?.firstChild?.classList.add("sel");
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
    const m = L.marker(o.pos, {
      icon: L.divIcon({ className: "", html: `<div class="poi"><span>${o.icon || "📍"}</span></div>`, iconSize: [34, 34], iconAnchor: [8, 34] })
    }).addTo(layers.objects);
    m.on("click", () => showObject(o, m));
    objMarkers[o.id] = { o, m };
  });

  // ---------- автобусы ----------
  const routeObjs = [];
  function lineLengths(path) {
    const seg = [0];
    for (let i = 1; i < path.length; i++)
      seg.push(seg[i - 1] + map.distance(path[i - 1], path[i]));
    return seg;
  }
  function pointAt(path, seg, d) {
    const total = seg[seg.length - 1];
    d = ((d % (2 * total)) + 2 * total) % (2 * total);
    if (d > total) d = 2 * total - d;               // туда-обратно
    let i = 1;
    while (i < seg.length - 1 && seg[i] < d) i++;
    const t = (d - seg[i - 1]) / ((seg[i] - seg[i - 1]) || 1);
    return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t,
            path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
  }
  function resetRoutes() {
    routeObjs.forEach(r => r.line.setStyle({ weight: 5, opacity: .75 }));
  }
  DATA.routes.forEach(r => {
    const line = L.polyline(r.path, { color: r.color, weight: 5, opacity: .75, lineJoin: "round" }).addTo(layers.routes);
    const stopMarkers = r.stops.map(s =>
      L.marker(s.pos, { icon: L.divIcon({ className: "", html: `<div class="stopdot" style="--rc:${r.color}"></div>`, iconSize: [14, 14] }) })
        .bindTooltip(s.name).addTo(layers.routes));
    const seg = lineLengths(r.path);
    const buses = Array.from({ length: r.buses }, (_, i) => {
      const offset = (2 * seg[seg.length - 1] / r.buses) * i;
      const m = L.marker(r.path[0], {
        zIndexOffset: 500,
        icon: L.divIcon({ className: "", html: `<div class="bus">${r.number}</div>`, iconSize: [34, 24], iconAnchor: [17, 12] })
      }).addTo(layers.routes);
      m.on("click", () => showRoute(r));
      return { m, offset };
    });
    line.on("click", () => showRoute(r));
    stopMarkers.forEach(sm => sm.on("click", () => showRoute(r)));
    routeObjs.push({ r, line, seg, buses });
  });

  function showRoute(r) {
    resetRoutes();
    const ro = routeObjs.find(x => x.r === r);
    ro.line.setStyle({ weight: 8, opacity: 1 }).bringToFront();
    map.fitBounds(ro.line.getBounds(), { padding: [60, 60], paddingBottomRight: [60, 280] });
    const stops = r.stops.map(s => `<div class="stop" data-lat="${s.pos[0]}" data-lng="${s.pos[1]}">${s.name}</div>`).join("");
    openSheet(`
      <div class="title"><span class="badge" style="background:${r.color}">${r.number}</span>Автобус ${r.number}<span class="live"></span></div>
      <div class="card" style="margin-top:14px">
        <h4>Стоимость проезда</h4>
        <div class="row">${r.fare.card} ₽ (по карте), ${r.fare.cash} ₽ (за наличные).</div>
        ${r.fareNote ? `<div class="row"><small>${r.fareNote}</small></div>` : ""}
      </div>
      <div class="card stops" style="--rc:${r.color}">${stops}</div>`);
    body.querySelectorAll(".stop").forEach(el => el.onclick = () =>
      map.flyTo([+el.dataset.lat, +el.dataset.lng], 18));
  }

  setInterval(() => {
    const t = performance.now() / 1000;
    routeObjs.forEach(({ r, seg, buses }) =>
      buses.forEach(b => b.m.setLatLng(pointAt(r.path, seg, b.offset + t * r.speed))));
  }, 100);

  // ---------- разметка (видна с 17 зума) ----------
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
  const toggleMarkingsByZoom = () => {
    const on = map.getZoom() >= 17 && $('[data-layer="markings"]').checked;
    on ? map.addLayer(layers.markings) : map.removeLayer(layers.markings);
  };
  map.on("zoomend", toggleMarkingsByZoom);

  // ---------- новостройки ----------
  DATA.construction.forEach(c => {
    const poly = L.polygon(c.poly, {
      color: "#a88a2a", weight: 1.5, fillColor: "#7a6130", fillOpacity: .75, dashArray: "6 4"
    }).addTo(layers.construction);
    poly.bindTooltip(c.name, { permanent: true, direction: "center", className: "lbl" });
    poly.on("click", () => openSheet(`
      <div class="title">${c.name}</div>
      <div class="sub">Строится</div>
      <div class="card">
        <div class="row">${c.info}</div>
        ${c.floors ? `<div class="row">Этажей: ${c.floors}</div>` : ""}
        <div class="row">Сдача: <b>${c.due}</b></div>
      </div>`));
  });

  // ---------- слои ----------
  $("#layersBtn").onclick = () => { const m = $("#layersMenu"); m.hidden = !m.hidden; };
  document.querySelectorAll("[data-layer]").forEach(cb => cb.onchange = () => {
    const l = layers[cb.dataset.layer];
    if (cb.dataset.layer === "markings") return toggleMarkingsByZoom();
    cb.checked ? map.addLayer(l) : map.removeLayer(l);
  });
  toggleMarkingsByZoom();

  // ---------- поиск ----------
  const search = $("#search"), results = $("#results");
  search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    if (!q) { results.hidden = true; return; }
    const hits = [
      ...DATA.objects.filter(o => (o.name + o.type).toLowerCase().includes(q))
        .map(o => ({ t: o.name, s: o.type, go: () => { map.flyTo(o.pos, 18); showObject(o, objMarkers[o.id].m); } })),
      ...DATA.routes.filter(r => ("автобус " + r.number).includes(q))
        .map(r => ({ t: "Автобус " + r.number, s: "Маршрут", go: () => showRoute(r) })),
      ...DATA.cities.filter(c => c.name.toLowerCase().includes(q))
        .map(c => ({ t: c.name, s: "Город", go: () => map.flyTo(c.center, c.zoom) }))
    ];
    results.innerHTML = "";
    hits.slice(0, 8).forEach(h => {
      const d = document.createElement("div");
      d.className = "res"; d.innerHTML = `${h.t}<small>${h.s}</small>`;
      d.onclick = () => { results.hidden = true; search.blur(); h.go(); };
      results.appendChild(d);
    });
    results.hidden = !hits.length;
  };

  // ---------- режим координат ----------
  const toast = msg => { const t = $("#toast"); t.textContent = msg; t.hidden = false; setTimeout(() => t.hidden = true, 2200); };
  window.__copy = txt => { navigator.clipboard?.writeText(txt); toast("Скопировано: " + txt); };
  map.on("click", e => {
    if ($("#editMode").checked) {
      const s = `[${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}]`;
      navigator.clipboard?.writeText(s); toast(s);
    } else if (!sheet.hidden) closeSheet();
  });
})();
