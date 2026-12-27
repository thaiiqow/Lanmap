// Размеры и углы в режиме координат + поиск по координатам. Подключать ПЕРЕД app.js.
window.initTools = () => {
  const A = window.LM, map = A.map, draft = A.draft;
  const $ = s => document.querySelector(s);
  const num = s => { const t = s.trim().replace(",", "."); return t ? Number(t) : null; };
  const type = () => $("#drawType button.on").dataset.t;

  const css = document.createElement("style");
  css.textContent = `
    #sizeBox{display:flex;flex-direction:column;gap:6px}
    #sizeBox[hidden]{display:none}
    #sizeBox input,#sizeBox select{min-width:0;height:36px;border:0;border-radius:12px;padding:0 10px;
      background:rgba(255,255,255,.12);color:#fff;font:inherit;font-size:16px}
    #sizeBox input{flex:1}
    #sizeBox option{color:#000}
    .cpin{position:absolute;left:-11px;top:-11px;width:22px;height:22px;box-sizing:border-box;border-radius:50%;
      background:#ff453a;border:4px solid #fff;box-shadow:0 0 0 8px rgba(255,69,58,.3),0 2px 8px #000}`;
  document.head.appendChild(css);

  // ---------- панель ----------
  const box = document.createElement("div");
  box.id = "sizeBox";
  box.innerHTML = `
    <div class="drow">
      <input id="sLen" inputmode="decimal" placeholder="Длина, напр. 80,2">
      <select id="sUnit"><option value="0.01">см</option><option value="1" selected>м</option><option value="1000">км</option></select>
    </div>
    <div class="drow"><input id="sAng" inputmode="decimal" placeholder="Угол, ° (пусто = 90)"></div>
    <div class="drow"><button class="mini" id="sLeft">↰ Влево</button><button class="mini" id="sRight">Вправо ↱</button></div>`;
  $("#drawStats").after(box);
  document.querySelectorAll("#drawType button").forEach(b =>
    b.addEventListener("click", () => { box.hidden = b.dataset.t === "route"; }));

  const metres = () => {
    const v = num($("#sLen").value);
    return v > 0 ? v * Number($("#sUnit").value) : null;
  };
  // метров в одном градусе вокруг точки o
  const scale = o => ({
    y: map.distance(o, [o[0] + .001, o[1]]) / .001,
    x: map.distance(o, [o[0], o[1] + .001]) / .001
  });
  // направление a→b: 0 = восток, против часовой стрелки
  const heading = (a, b) => { const s = scale(a); return Math.atan2((b[0] - a[0]) * s.y, (b[1] - a[1]) * s.x); };
  // 7 знаков после запятой: точность около сантиметра
  const move = (p, dir, len) => {
    const s = scale(p);
    return [+(p[0] + len * Math.sin(dir) / s.y).toFixed(7), +(p[1] + len * Math.cos(dir) / s.x).toFixed(7)];
  };

  // ---------- кнопки «влево / вправо» ----------
  function add(side) {
    const len = metres(), ang = num($("#sAng").value), n = draft.length;
    if (!n) return A.toast("Сначала тапните по карте: это первый угол");
    if (!len) return A.toast("Введите длину стороны");
    if (ang !== null && !Number.isFinite(ang)) return A.toast("Угол введён неверно");
    let dir;
    if (n === 1) {
      // первая сторона: угол здесь считается от севера по часовой (90 = на восток)
      dir = (90 - (ang ?? 90)) * Math.PI / 180;
    } else {
      // дальше угол считается внутренним углом здания
      dir = heading(draft[n - 2].p, draft[n - 1].p) + side * (180 - (ang ?? 90)) * Math.PI / 180;
    }
    const p = move(draft[n - 1].p, dir, len);
    A.dropClosing();
    draft.push({ p, raw: p, snapped: false });
    $("#sLen").value = "";
    A.redrawDraft();
    map.panTo(p);
  }
  $("#sLeft").onclick = () => add(1);
  $("#sRight").onclick = () => add(-1);

  // ---------- тап по карте: направление от тапа, длина из поля ----------
  let count = draft.length;
  map.on("preclick", () => { count = draft.length; });
  map.on("click", () => {
    const len = metres(), n = draft.length;
    if (!A.editing() || type() === "route" || !len || n !== count + 1 || n < 2) return;
    const d = draft[n - 1], from = draft[n - 2].p;
    d.p = d.raw = move(from, heading(from, d.p), len);
    $("#sLen").value = "";
    A.redrawDraft();
  });

  // ---------- поиск по координатам ----------
  const parse = q => {
    const t = q.trim().replace(/[\[\]()]/g, "");
    const m = t.match(/^(-?\d+\.\d+)\s*[,;\s]\s*(-?\d+\.\d+)$/)
           || t.match(/^(-?\d+,\d+)\s*[;\s,]\s*(-?\d+,\d+)$/);
    if (!m) return null;
    let [a, b] = [m[1], m[2]].map(v => Number(v.replace(",", ".")));
    if (Math.abs(a) > 90) [a, b] = [b, a];
    return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
  };
  let pin = null;
  const show = p => {
    const text = `${p[0].toFixed(6)}, ${p[1].toFixed(6)}`;
    if (pin) pin.remove();
    const card = () => {
      A.clearSelection();
      A.openSheet(`
        <div class="title">Точка</div>
        <div class="sub">${text}</div>
        <div class="actions">
          <button class="btn green" onclick="window.__copy('${text}')">Скопировать</button>
          <button class="btn" id="pinDel">Убрать метку</button>
        </div>`);
      $("#pinDel").onclick = () => { pin.remove(); $("#sheetClose").click(); };
    };
    pin = L.marker(p, {
      zIndexOffset: 900,
      icon: L.divIcon({ className: "", iconSize: [0, 0], html: '<div class="cpin"></div>' })
    }).on("click", card).addTo(map);
    map.flyTo(p, 18);
    card();
  };

  const search = $("#search"), usual = search.oninput;
  const go = p => { $("#searchClose").click(); show(p); };
  search.oninput = () => {
    const p = parse(search.value);
    if (!p) return usual();
    $("#searchClear").hidden = false;
    const row = document.createElement("div");
    row.className = "res";
    row.innerHTML = `${p[0]}, ${p[1]}<small>Показать на карте</small>`;
    row.onclick = () => go(p);
    $("#resList").replaceChildren(row);
    $("#results").classList.add("show");
  };
  search.addEventListener("keydown", e => {
    const p = e.key === "Enter" && parse(search.value);
    if (p) go(p);
  });
};
