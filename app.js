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
  // «2 минуты 34 секунды»; short = без секунд
  const fmtDur = (sec, short) => {
    sec = Math.max(0, Math.round(sec));
    if (sec < 10) return "прибывает";
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    if (h > 0) return `${h} ч ${m} мин`;
    if (m >= 10 || (short && m > 0)) return `${m} ${plur(m, "минута", "минуты", "минут")}`;
    if (m > 0) return `${m} ${plur(m, "минута", "минуты", "минут")}` + (s ? ` ${s} ${plur(s, "секунда", "секунды", "секунд")}` : "");
    return `${s} ${plur(s, "секунда", "секунды", "секунд")}`;
  };
  // смешивание цветов #rrggbb (t = доля a)
  const mix = (a, b, t) => {
    const ok = h => /^#[0-9a-f]{6}$/i.test(h);
    if (!ok(a) || !ok(b)) return b;
    const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return "#" + A.map((v, i) => Math.round(v * t + B[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
  };

  const map = L.map("map", { zoomControl: false, attributionControl: true })
    .setView(DATA.cities[0].center, DATA.cities[0].zoom);
  const zoomCtl = L.control.zoom({ position: "bottomright" }).addTo(map);
  zoomCtl.getContainer().classList.add("glass");
  map.attributionControl.setPosition("bottomleft");

  L.tileLayer("https://api.maptiler.com/maps/streets-v2-dark/{z}/{x}/{y}.png?key=MgU7lgK1QQx2ygXSaqR7#1.0/27.11731/121.11297", {
    maxZoom: 20,
    attribution: "&copy; MapTiler &copy; Satellite Plain"
  }).addTo(map);

  // порядок слоёв: районы < реки < дороги < здания < остановки < всё остальное
  map.createPane("districtsPane").style.zIndex = 350;
  map.createPane("waterPane").style.zIndex = 360;
  map.createPane("roadsPane").style.zIndex = 380;
  map.createPane("areasPane").style.zIndex = 395;
  map.createPane("stopsPane").style.zIndex = 590;

  const layers = {
    districts: L.layerGroup().addTo(map),
    roads: L.layerGroup().addTo(map),
    objects: L.layerGroup().addTo(map),
    stops: L.layerGroup().addTo(map),
    routes: L.layerGroup().addTo(map),
    markings: L.layerGroup().addTo(map),
    construction: L.layerGroup().addTo(map),
    water: L.layerGroup().addTo(map)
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

  // ---------- города: таб-бар с линзой ----------
  const bar = $("#tabbar"), tabsA = $("#tabsA"), tabsB = $("#tabsB"), lens = $("#lens");
  const TAB_ICONS = [
    '<path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M3 21h18M10 7h4M10 11h4M10 15h4"/>',
    '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'
  ];
  const n = DATA.cities.length;
  tabsA.innerHTML = tabsB.innerHTML = DATA.cities.map((c, i) =>
    `<div class="tab"><svg viewBox="0 0 24 24">${TAB_ICONS[i % TAB_ICONS.length]}</svg><span>${c.short || c.name}</span></div>`).join("");

  DATA.cities.forEach(c => {
    L.marker(c.center, {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: "", html: `<div class="cityname">${c.name}</div>`, iconSize: [0, 0] })
    }).addTo(map).setZIndexOffset(-1000);
  });

  let cityIdx = 0;
  function setCity(i, fly = true) {
    cityIdx = i;
    const c = DATA.cities[i];
    $("#cityName").textContent = c.name;
    if (fly) map.flyTo(c.center, c.zoom, { duration: 1 });
  }
  setCity(0, false);

  const PAD = 4;
  let barW = 0, tw = 0;
  let x = 0, v = 0, target = 0;
  let sc = 1, sv = 0;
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
    if (!pressed) x = target = PAD + cityIdx * tw;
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
    bar.setPointerCapture(e.pointerId);
    pressed = true; bar.classList.add("pressed");
    moveTo(e); kick();
  });
  bar.addEventListener("pointermove", e => { if (pressed) { moveTo(e); kick(); } });
  const endPress = () => {
    if (!pressed) return;
    pressed = false; bar.classList.remove("pressed");
    const i = clamp(Math.floor((lastPx - PAD) / tw), 0, n - 1);
    target = PAD + i * tw;
    if (i !== cityIdx) setCity(i);
    kick();
  };
  bar.addEventListener("pointerup", endPress);
  bar.addEventListener("pointercancel", endPress);

  // ---------- общие функции геометрии ----------
  const toRings = area => area && area.length ? (Array.isArray(area[0][0]) ? area : [area]) : null;
  // центр тяжести контура (x = долгота, y = широта)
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
  // ближайшая точка линии к p: расстояние (м), позиция на оси, сегмент i и доля t, направление на экране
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
  // «ул. Набережная» == «Улица Набережная / Cơu̇ Nakhon»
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

  // ---------- объекты и здания ----------
  const objMarkers = {};
  // icon из цифр/букв («1», «67а») = номер дома: подпись только на самом здании, без пина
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
        fillColor: mix(acc, BASE_FILL, .16), fillOpacity: 1, lineJoin: "round"   // непрозрачное здание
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

  // ---------- остановки на дорогах ----------
  const BUS_SVG = '<svg viewBox="0 0 24 24"><path fill="#fff" d="M6 3h12a2 2 0 0 1 2 2v11a2 2 0 0 1-1 1.7V20a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 4 16V5a2 2 0 0 1 2-2z"/><rect x="6.5" y="6" width="11" height="5" rx="1" fill="#1677ff"/><circle cx="8" cy="15" r="1.3" fill="#1677ff"/><circle cx="16" cy="15" r="1.3" fill="#1677ff"/></svg>';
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
    // указанная дорога (допускается «ул. Набережная» вместо полного имени); если она далеко — ближайшая в 60 м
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
  updateStops();

  // ---------- расписание ----------
  const parseHM = s => { const [h, m] = String(s).split(":").map(Number); return h * 3600 + (m || 0) * 60; };
  // форматы: {from,to,every} | {periods:[{from,to,every},...]} | {times:["06:30",...]}
  function normSchedule(s) {
    s = s || { from: "05:00", to: "23:00", every: 15 };
    if (s.times) return { times: s.times };
    const periods = s.periods || [{ from: s.from || s.first, to: s.to || s.last, every: s.every || s.interval }];
    return { periods: periods.map(p => ({ from: p.from, to: p.to || p.from, every: Math.max(1, p.every || p.interval || 15) })) };
  }
  function departures(sc) {
    if (sc.times) return sc.times.map(parseHM).sort((a, b) => a - b);
    const out = [];
    sc.periods.forEach(p => {
      if (!p.from) return;
      for (let t = parseHM(p.from), b = parseHM(p.to); t <= b; t += p.every * 60) out.push(t);
    });
    return [...new Set(out)].sort((a, b) => a - b);
  }
  const schedText = v => v.sch.times
    ? v.sch.times.join(" · ")
    : v.sch.periods.map(p => p.from === p.to ? p.from : `${p.from}–${p.to}, каждые ${p.every} мин`).join("<br>");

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

  const decor = L.layerGroup().addTo(layers.routes);   // точки остановок и подписи концов выбранного маршрута
  let selRoute = null;

  DATA.routes.forEach(r => {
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
        icon: L.divIcon({ className: "", html: `<div class="rsp"><div class="rsi">${BUS_SVG}</div><span>${s.name}</span></div>`, iconSize: [0, 0] })
      }).on("click", () => { if (s.id) showStop(s); }).addTo(decor);
    }));
  }
  function clearRouteSelection() {
    if (!selRoute) return;
    selRoute = null;
    decor.clearLayers();
    applyRouteStyles();
  }

  // живые автобусы по расписанию (сахалинское время)
  const busIcon = num => L.divIcon({
    className: "",
    html: `<div class="busm"><div class="bbody">${BUS_SVG}</div><div class="bnum">${num}</div></div>`,
    iconSize: [0, 0]
  });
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
          const pos = pointAtDist(v.path, v.seg, dir > 0 ? el * v.speed : v.len - el * v.speed);
          let m = busPool.get(key);
          if (!m) {
            m = L.marker(pos, { icon: busIcon(r.number), zIndexOffset: 500, keyboard: false }).addTo(layers.routes);
            m.on("click", () => showRoute(r, v.i));
            busPool.set(key, m);
          } else m.setLatLng(pos);
        });
      }));
    }));
    busPool.forEach((m, k) => { if (!seen.has(k)) { layers.routes.removeLayer(m); busPool.delete(k); } });
  }
  tickBuses();
  setInterval(tickBuses, 250);

  // через сколько секунд подойдут ближайшие автобусы маршрута к остановке
  function nextArrivals(r, stopId, count = 2) {
    const now = nowSakh(), res = [];
    r._v.forEach(v => {
      const a = v.along[stopId];
      if (a === undefined) return;
      [-86400, 0, 86400].forEach(off => v.deps.forEach(t => {
        const dep = t + off;
        const f = dep + a / v.speed;
        if (f >= now) res.push(f - now);
        if (v.twoWay) { const b = dep + (v.len - a) / v.speed; if (b >= now) res.push(b - now); }
      }));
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
    const nextDeps = [...v.deps.filter(t => t >= now), ...v.deps.map(t => t + 86400)].slice(0, 3).map(hm).join(", ") || "—";
    const stopsHtml = v.stops.map(s => {
      const p = s._pos || s.pos;
      return `<div class="stop" data-lat="${p[0]}" data-lng="${p[1]}">${s.name}</div>`;
    }).join("");
    openSheet(`
      <div class="title"><span class="badge" style="background:${r.color}">${r.number}</span>Автобус ${r.number}<span class="live"></span></div>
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
      <div class="title">Автобус ${r.number}</div>
      <div class="card vlist" style="margin-top:14px">${r._v.map((v, i) =>
        `<div class="vopt" data-i="${i}"><span>${v.name}</span>${i === cur ? CHECK : ""}</div>`).join("")}</div>`;
    pickerBody.querySelectorAll(".vopt").forEach(el => el.onclick = () => { closePicker(); showRoute(r, +el.dataset.i); });
    picker.classList.add("show"); dim.classList.add("show");
  }
  $("#pickerClose").onclick = closePicker;
  dim.onclick = closePicker;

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

  map.on("zoomend", updateHouseLabels);
  map.on("zoomend", updateDistricts);
  updateHouseLabels(); updateDistricts();

  // ---------- слои ----------
  const menu = $("#layersMenu");
  const closeMenu = () => menu.classList.remove("open");
  $("#layersBtn").onclick = () => menu.classList.toggle("open");
  document.addEventListener("pointerdown", e => {
    if (menu.classList.contains("open") && !e.target.closest("#layersMenu,#layersBtn")) closeMenu();
  }, true);
  document.querySelectorAll("[data-layer]").forEach(cb => cb.onchange = () => {
    const l = layers[cb.dataset.layer];
    if (cb.dataset.layer === "markings") return toggleMarkingsByZoom();
    cb.checked ? map.addLayer(l) : map.removeLayer(l);
  });
  toggleMarkingsByZoom();

  // ---------- поиск ----------
  const topbar = $("#topbar"), field = $("#topField"), search = $("#search");
  const resWrap = $("#results"), results = $("#resList"), clr = $("#searchClear");
  const sizeField = () => {
    field.style.width = topbar.classList.contains("open") ? (topbar.clientWidth - 56) + "px" : "108px";
  };
  const openSearch = () => {
    closeMenu();
    topbar.classList.add("open"); sizeField();
    search.focus({ preventScroll: true });
  };
  const closeSearch = () => {
    search.value = ""; search.blur(); clr.hidden = true;
    resWrap.classList.remove("show");
    topbar.classList.remove("open"); sizeField();
  };
  $("#searchBtn").onclick = openSearch;
  $("#searchClose").onclick = closeSearch;
  clr.onclick = () => { search.value = ""; search.oninput(); search.focus(); };
  window.addEventListener("resize", sizeField);

  search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    clr.hidden = !search.value;
    if (!q) { resWrap.classList.remove("show"); return; }
    const hits = [
      ...DATA.objects.filter(o => (o.name + o.type).toLowerCase().includes(q))
        .map(o => ({ t: o.name, s: o.type, go: () => { map.flyTo(o.pos, 18); showObject(o, objMarkers[o.id].m); } })),
      ...(DATA.districts || []).filter(d => (d.name + (d.type || "")).toLowerCase().includes(q))
        .map(d => ({ t: d.name, s: d.type || "Район", go: () => { map.flyTo(d.pos, 15); showDistrict(d); } })),
      ...(DATA.stops || []).filter(s => s.name.toLowerCase().includes(q))
        .map(s => ({ t: s.name, s: "Остановка", go: () => { map.flyTo(s._pos, 18); showStop(s); } })),
      ...DATA.routes.filter(r => ("автобус " + r.number).includes(q))
        .map(r => ({ t: "Автобус " + r.number, s: "Маршрут", go: () => showRoute(r) })),
      ...DATA.cities.map((c, i) => ({ c, i })).filter(({ c }) => c.name.toLowerCase().includes(q))
        .map(({ c, i }) => ({ t: c.name, s: "Город", go: () => { setCity(i, false); map.flyTo(c.center, c.zoom); target = PAD + i * tw; kick(); } }))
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

  const draft = [];
  const draftLayer = L.layerGroup().addTo(map);
  const pt = p => `[${p[0].toFixed(6)}, ${p[1].toFixed(6)}]`;
  const redrawDraft = () => {
    draftLayer.clearLayers();
    $("#drawCount").textContent = `Контур: ${draft.length} точек`;
    if (draft.length >= 3)
      L.polygon(draft, { color: "#4da3ff", weight: 2, fillOpacity: .2, dashArray: "6 4", interactive: false }).addTo(draftLayer);
    else if (draft.length === 2)
      L.polyline(draft, { color: "#4da3ff", weight: 2, dashArray: "6 4", interactive: false }).addTo(draftLayer);
    draft.forEach((p, i) => {
      const c = L.circleMarker(p, {
        radius: i ? 4 : 8, color: "#fff", weight: 2, fillColor: i ? "#4da3ff" : "#34c759", fillOpacity: 1, interactive: false
      }).addTo(draftLayer);
      if (i === 0) c.bindTooltip("начало", { permanent: true, direction: "top", className: "lbl" });
    });
  };
  $("#editMode").onchange = () => $("#drawPanel").classList.toggle("show", editing());
  $("#drawUndo").onclick = () => { draft.pop(); redrawDraft(); };
  $("#drawClear").onclick = () => { draft.length = 0; redrawDraft(); };
  $("#drawCopy").onclick = () => {
    if (!draft.length) return toast("Контур пуст");
    const txt = "[" + draft.map(pt).join(",\n ") + "]";
    navigator.clipboard?.writeText(txt);
    toast(`Контур скопирован (${draft.length} точек)`);
  };

  map.on("click", e => {
    if (editing()) {
      const p = [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)];
      draft.push(p); redrawDraft();
      navigator.clipboard?.writeText(pt(p));
      toast(`${pt(p)} · точка ${draft.length}`);
      return;
    }
    if (topbar.classList.contains("open")) { closeSearch(); return; }
    if (sheetOpen()) closeSheet();
  });
})();
