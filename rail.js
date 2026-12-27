// Метро и электрички для Lanmap. Подключать ПЕРЕД app.js.
(() => {
  // stations: по порядку. path: линия (если не задан — прямо по станциям).
  // every: интервал в минутах, speed: м/с, dwell: стоянка в секундах.
  const RAIL = [
    {
      id: "M1", kind: "metro", number: "М1", name: "Метро, линия 1", color: "#9b4dff",
      from: "06:00", to: "23:30", every: 6, speed: 14, dwell: 25,
      stations: [
        { name: "Порт", pos: [46.451039, 142.347002] },
        { name: "Администрация", pos: [46.453431, 142.347018] },
        { name: "Гимназия №4", pos: [46.460675, 142.345892] },
        { name: "Автовокзал", pos: [46.461128, 142.348672] },
        { name: "ТРК Легенда", pos: [46.460462, 142.352162] },
        { name: "SONG Центр", pos: [46.466670, 142.353150] }
      ]
    },
    {
      id: "E1", kind: "train", number: "Э", name: "Южно-Сахалинск — Долинск", color: "#1fae3b",
      from: "06:30", to: "22:00", every: 60, speed: 17, dwell: 60,
      // координаты приблизительные, уточни в режиме координат
      stations: [
        { name: "Южно-Сахалинск", pos: [46.9575, 142.7258] },
        { name: "Большая Елань", pos: [46.9990, 142.7205] },
        { name: "Новоалександровская", pos: [47.0520, 142.7215] },
        { name: "Сокол", pos: [47.2390, 142.7660] },
        { name: "Долинск", pos: [47.3255, 142.7945] }
      ]
    }
  ];

  const ICON = {
    metro: '<svg viewBox="0 0 24 24"><path fill="none" stroke="#fff" stroke-width="2.8" stroke-linejoin="round" d="M4 19L7 5l5 9 5-9 3 14"/></svg>',
    train: '<svg viewBox="0 0 24 24"><path fill="#fff" d="M8 2h8a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3l2 3h-2.4l-1.3-2H9.7l-1.3 2H6l2-3a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zm-1 4v5h10V6zm1.5 7.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/></svg>'
  };

  const css = document.createElement("style");
  css.textContent = `
    .rst,.rveh{position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:grid;place-items:center;
      background:var(--c);border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.55);cursor:pointer}
    .rst{width:24px;height:24px;border-radius:50%}
    .rst.train{border-radius:7px}
    .rst svg{width:16px;height:16px}
    .rveh{width:30px;height:20px;border-radius:10px}
    .rveh svg{width:14px;height:14px}
    .rname{position:absolute;left:16px;top:-9px;white-space:nowrap;font-weight:700;font-size:13px;color:#fff;
      text-shadow:0 0 3px #000,0 0 6px #000}
    .hide-rn .rname{display:none}
    .hide-rs .rst,.hide-rs .rname{display:none}`;
  document.head.appendChild(css);

  window.initRail = () => {
    const A = window.LM, map = A.map;
    map.createPane("railPane").style.zIndex = 385;
    const groups = { metro: L.layerGroup().addTo(map), train: L.layerGroup().addTo(map) };

    const hr = document.querySelector("#layersMenu hr");
    [["metro", "Метро"], ["train", "Электрички"]].forEach(([key, title]) => {
      const label = document.createElement("label");
      label.innerHTML = `${title} <input type="checkbox" checked>`;
      label.querySelector("input").onchange = e =>
        e.target.checked ? map.addLayer(groups[key]) : map.removeLayer(groups[key]);
      hr.before(label);
    });

    const lines = RAIL.map(r => {
      const path = r.path || r.stations.map(s => s.pos);
      const seg = A.lineLengths(path), len = seg[seg.length - 1];
      const at = r.stations.map(s => A.alongPath(path, seg, s.pos));
      // ключевые точки рейса: [секунды от отправления, метры по линии]
      const trip = dists => {
        const k = [[0, dists[0]]];
        let t = 0;
        for (let i = 1; i < dists.length; i++) {
          t += Math.abs(dists[i] - dists[i - 1]) / r.speed;
          k.push([t, dists[i]]);
          t += r.dwell;
          k.push([t, dists[i]]);
        }
        return k;
      };
      const deps = A.departures(A.normSchedule({ from: r.from, to: r.to, every: r.every }));
      return { ...r, path, seg, len, deps, trips: [trip(at), trip([...at].reverse())], pool: new Map() };
    });

    function showStation(line, i) {
      A.clearSelection();
      const last = line.stations.length - 1;
      A.openSheet(`
        <div class="title">${line.stations[i].name}</div>
        <div class="sub">${line.kind === "metro" ? "Станция метро" : "Железнодорожная станция"}</div>
        <div class="card">
          <h4><span class="badge" style="background:${line.color}">${line.number}</span>${line.name}</h4>
          <div id="railEta"></div>
        </div>`);
      const next = dir => {
        const idx = dir ? last - i : i;
        if (idx === last) return null;
        // отправление с этой станции
        const offset = idx === 0 ? 0 : line.trips[dir][idx * 2][0];
        const now = A.nowSakh();
        const waits = [0, 86400].flatMap(day => line.deps.map(t => t + day + offset - now))
          .filter(w => w >= 0).sort((a, b) => a - b);
        const end = line.stations[dir ? 0 : last].name;
        return `<div class="row">До «${end}»: ${A.fmtDur(waits[0])}<br><small>следующий через ${A.fmtDur(waits[1], true)}</small></div>`;
      };
      const el = document.getElementById("railEta");
      const update = () => { el.innerHTML = [next(0), next(1)].filter(Boolean).join(""); };
      update();
      // таймер гаснет сам, когда карточку заменили или закрыли
      const timer = setInterval(() => {
        if (el.isConnected && document.getElementById("sheet").classList.contains("show")) update();
        else clearInterval(timer);
      }, 1000);
    }

    lines.forEach(line => {
      const g = groups[line.kind];
      L.polyline(line.path, { pane: "railPane", color: "#10141a", weight: 8, interactive: false }).addTo(g);
      L.polyline(line.path, { pane: "railPane", color: line.color, weight: 5, lineJoin: "round", interactive: false }).addTo(g);
      line.stations.forEach((s, i) => L.marker(s.pos, {
        zIndexOffset: 350, keyboard: false,
        icon: L.divIcon({
          className: "", iconSize: [0, 0],
          html: `<div class="rst ${line.kind}" style="--c:${line.color}">${ICON[line.kind]}</div><span class="rname">${s.name}</span>`
        })
      }).on("click", () => { if (!A.editing()) showStation(line, i); }).addTo(g));
    });

    function tick() {
      const now = A.nowSakh();
      lines.forEach(line => {
        const seen = new Set();
        line.trips.forEach((keys, dir) => {
          const dur = keys[keys.length - 1][0];
          line.deps.forEach(dep => [0, 86400].forEach(day => {
            const el = now + day - dep;
            if (el < 0 || el >= dur) return;
            const j = keys.findIndex(k => k[0] > el);
            const [t0, d0] = keys[j - 1], [t1, d1] = keys[j];
            const pos = A.pointAtDist(line.path, line.seg, d0 + (d1 - d0) * (el - t0) / (t1 - t0 || 1));
            const key = dir + "|" + dep;
            seen.add(key);
            let m = line.pool.get(key);
            if (!m) {
              m = L.marker(pos, {
                zIndexOffset: 600, keyboard: false, interactive: false,
                icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="rveh" style="--c:${line.color}">${ICON[line.kind]}</div>` })
              }).addTo(groups[line.kind]);
              line.pool.set(key, m);
            } else m.setLatLng(pos);
          }));
        });
        line.pool.forEach((m, key) => {
          if (!seen.has(key)) { groups[line.kind].removeLayer(m); line.pool.delete(key); }
        });
      });
    }
    tick();
    setInterval(tick, 500);

    const zoom = () => {
      const c = map.getContainer(), z = map.getZoom();
      c.classList.toggle("hide-rn", z < 14);
      c.classList.toggle("hide-rs", z < 10);
    };
    map.on("zoomend", zoom);
    zoom();
  };
})();
