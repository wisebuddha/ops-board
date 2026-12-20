/* 운영 보드 저장소 연결 — Claude 판 저장소(claude.use("db"))와 같은 모양으로,
   실제로는 구글 로그인 → Apps Script 뒷단(회사 시트)과 주고받는다.
   이 파일과 페이지에는 데이터가 없다. 로그인해서 허용 명단에 있어야 뒷단이 데이터를 내준다. */
(function () {
  "use strict";
  var CFG = window.OPS_CFG || {};
  var TK = "opsBoard.token";
  var POLL = 20000;
  var docs = {}, rev = null, subs = [], polling = null, resolveDb, dbReady = new Promise(function (r) { resolveDb = r; });

  function saved() {
    try { var t = JSON.parse(localStorage.getItem(TK) || "null"); return t && t.exp > Date.now() + 60000 ? t : null; } catch (e) { return null; }
  }
  function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }

  function call(body) {
    var t = saved();
    if (t) body.token = t.token;
    return fetch(CFG.api, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw err("network", "뒷단 응답 " + r.status); return r.json(); })
      .then(function (j) {
        if (j.ok) return j;
        if (j.code === "unauthenticated") { localStorage.removeItem(TK); gate("로그인이 풀렸습니다. 다시 로그인해 주세요."); }
        throw err(j.code || "error", j.message);
      });
  }

  /* ---------- 데이터 ---------- */
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function merge(a, b) {
    var out = isObj(a) ? JSON.parse(JSON.stringify(a)) : {};
    Object.keys(b).forEach(function (k) {
      var v = b[k];
      if (isObj(v) && v.__delete__ === true) delete out[k];
      else if (isObj(v) && isObj(out[k])) out[k] = merge(out[k], v);
      else out[k] = v === undefined ? null : JSON.parse(JSON.stringify(v));
    });
    return out;
  }
  function emit() { subs.forEach(function (s) { try { s.fire(); } catch (e) { console.error(e); } }); }

  // 권한은 뒷단이 정한다("edit" 전체 · "view" 현황만). 화면은 그에 맞는 모양만 그린다. 열어 둔 동안 바뀌면 새로 연다
  function setRole(r) {
    var was = window.opsRole, t = saved();
    window.opsRole = r;
    if (t && t.role !== r) { t.role = r; localStorage.setItem(TK, JSON.stringify(t)); }
    if (was && was !== r) location.reload();
  }

  function refresh() {
    return call({ op: "list", rev: rev === null ? undefined : rev }).then(function (j) {
      setRole(j.role || "edit");
      if (!j.same) { docs = j.docs || {}; rev = j.rev; emit(); }
      return true;
    });
  }

  function write(ops) {
    return call({ op: "write", ops: ops }).then(function (j) {
      ops.forEach(function (o, i) {
        var p = o.op === "add" ? j.added.shift() : o.path;
        if (o.op === "delete") { delete docs[p]; return; }
        var base = o.op === "update" && docs[p] ? docs[p].data : {};
        docs[p] = { data: o.op === "update" ? merge(base, o.data) : merge({}, o.data), version: j.docs[p] ? j.docs[p].version : 0, updatedAt: j.docs[p] ? j.docs[p].updatedAt : "" };
      });
      rev = j.rev;
      emit();
      return j;
    });
  }

  function snapDoc(path) {
    var d = docs[path];
    return { id: path.split("/")[1], exists: !!d, data: function () { return d ? JSON.parse(JSON.stringify(d.data)) : undefined; }, metadata: { fromCache: false } };
  }
  function snapColl(name) {
    var list = Object.keys(docs).filter(function (p) { return p.split("/")[0] === name; }).map(snapDoc);
    return { docs: list, empty: !list.length, size: list.length, metadata: { fromCache: false } };
  }

  var db = {
    doc: function (path) {
      return {
        update: function (patch) { if (!docs[path]) return Promise.reject(err("not-found", path)); return write([{ op: "update", path: path, data: patch }]).then(function () { }); },
        set: function (data) { return write([{ op: "set", path: path, data: data }]).then(function () { }); },
        delete: function () { return write([{ op: "delete", path: path }]).then(function () { }); },
        get: function () { return Promise.resolve(snapDoc(path)); },
        onSnapshot: function (cb) { var s = { fire: function () { cb(snapDoc(path)); } }; subs.push(s); if (rev !== null) s.fire(); return function () { subs.splice(subs.indexOf(s), 1); }; }
      };
    },
    collection: function (name) {
      return {
        add: function (data, id) { return write([{ op: "add", coll: name, id: id || undefined, data: data }]).then(function (j) { return { id: (j.added && j.added[0] || "").split("/")[1] }; }); },
        get: function () { return Promise.resolve(snapColl(name)); },
        onSnapshot: function (cb) { var s = { fire: function () { cb(snapColl(name)); } }; subs.push(s); if (rev !== null) s.fire(); return function () { subs.splice(subs.indexOf(s), 1); }; }
      };
    }
  };

  window.claude = { use: function (what) { return what === "db" ? dbReady : Promise.reject(err("unsupported")); } };
  // 연동 준비 페이지 숫자(뒷단이 연동 준비 list 를 대신 불러 30초 캐시). 로그인해야 받는다. fresh=true 면 캐시를 건너뛴다
  window.opsOb = function (fresh) { return call({ op: "ob", fresh: fresh === true }); };
  // 연동 준비 페이지를 새로 만들고 고객사 문서 ob.id 로 잇는다. 뒷단이 문서를 고쳤으니 목록을 다시 받는다
  window.opsObNew = function (path, data) { return call({ op: "obnew", path: path, data: data }).then(function (j) { return refresh().then(function () { return j; }, function () { return j; }); }); };

  // 연동 준비 문서(질문 답 · 계정 카드 · 설정)를 이은 고객사만큼 한 번에 받는다. 뒷단이 연동 준비 get 을 대신 부른다.
  // 고객사가 보낸 비밀번호 · 키 값은 오지 않는다. 고객사 화면 로그인 아이디 · 비밀번호(우리가 정해 보내는 것)는 온다
  window.opsObDocs = function () { return call({ op: "obdocs" }); };
  // 연동 준비 문서에서 보낸 칸만 고친다(카드 확인됨 · 다시 요청, 계약 후 계정 열기, 서비스, 이관 값, 이름 숨김, 오픈 예정일). rev 가 다르면 conflict
  window.opsObPut = function (id, data) { return call({ op: "obput", id: id, data: data }); };
  // 저장 뒤 그 문서 한 곳만 다시 받는다({doc, row}). 뒷단이 다듬은 참 모습으로 화면을 맞춘다
  window.opsObDoc = function (id) { return call({ op: "obdoc", id: id }); };
  // 데이터 검토 시트를 지금 만든다
  window.opsObReview = function (id) { return call({ op: "obreview", id: id }); };

  // 보기 전용 계정: 고객사별 계정 카드 상태만(값 · 로그인은 없음)
  window.opsViewAcc = function () { return call({ op: "viewacc" }); };

  function start() {
    window.opsRole = (saved() || {}).role;   // 지난번 권한으로 먼저 그린다(첫 목록을 받으면 다시 맞춘다)
    document.body.classList.toggle("ro", window.opsRole === "view");
    hideGate();
    whoami();
    refresh().then(function () {
      resolveDb(db);
      clearInterval(polling);
      polling = setInterval(function () { if (!document.hidden && saved()) refresh().catch(function () { }); }, POLL);
      document.addEventListener("visibilitychange", function () { if (!document.hidden && saved()) refresh().catch(function () { }); });
    }).catch(function (e) {
      if (e.code !== "unauthenticated") gate("데이터를 받지 못했습니다(" + (e.code || "오류") + "). 잠시 뒤 새로 고쳐 주세요.");
    });
  }

  /* ---------- 로그인 화면 ---------- */
  var gateEl;
  function gate(msg) {
    if (!gateEl) {
      gateEl = document.createElement("div");
      gateEl.id = "gate";
      gateEl.innerHTML = '<div class="gbox"><h1>운영 보드</h1><p class="gsub">회사 구글 계정으로 로그인하면 열립니다.</p><div id="gbtn"></div><p class="gmsg" id="gmsg" aria-live="polite"></p></div>';
      var st = document.createElement("style");
      st.textContent = "#gate[hidden]{display:none}#gate{position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:#EEF5FF;font-family:'Pretendard Variable',Pretendard,'Noto Sans KR',system-ui,sans-serif}#gate .gbox{background:#fff;border:1px solid #E2E6EA;border-radius:14px;padding:36px 32px;max-width:360px;width:calc(100% - 40px);text-align:center}#gate h1{margin:0 0 6px;font-size:22px;color:#0F80FC}#gate .gsub{margin:0 0 22px;color:#5B6470;font-size:14px}#gate #gbtn{display:flex;justify-content:center;min-height:44px}#gate .gmsg{margin:16px 0 0;font-size:13px;color:#B42318;min-height:1em}";
      document.head.appendChild(st);
      document.body.appendChild(gateEl);
    }
    gateEl.hidden = false;
    document.getElementById("gmsg").textContent = msg || "";
    if (!CFG.api || !CFG.clientId) { document.getElementById("gmsg").textContent = "아직 설치 중입니다(뒷단 주소 · 로그인 ID 미설정)."; return; }
    loadGis(function () {
      google.accounts.id.initialize({ client_id: CFG.clientId, callback: onCredential, auto_select: true, hd: CFG.domain || undefined });
      google.accounts.id.renderButton(document.getElementById("gbtn"), { theme: "outline", size: "large", text: "signin_with", locale: "ko" });
      google.accounts.id.prompt();
    });
  }
  function hideGate() { if (gateEl) gateEl.hidden = true; }

  function loadGis(cb) {
    if (window.google && google.accounts && google.accounts.id) return cb();
    var s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = cb;
    s.onerror = function () { document.getElementById("gmsg").textContent = "구글 로그인 화면을 불러오지 못했습니다."; };
    document.head.appendChild(s);
  }

  function onCredential(resp) {
    document.getElementById("gmsg").textContent = "확인 중…";
    fetch(CFG.api, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ op: "login", idToken: resp.credential }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.ok) { localStorage.setItem(TK, JSON.stringify({ token: j.token, email: j.email, exp: j.exp, role: j.role })); start(); return; }
        var m = j.code === "not-allowed" ? (j.email + " 계정은 허용 명단에 없습니다. 회사 계정으로 다시 로그인해 주세요.") : "로그인하지 못했습니다(" + (j.code || "오류") + ").";
        document.getElementById("gmsg").textContent = m;
        try { google.accounts.id.disableAutoSelect(); } catch (e) { }
      })
      .catch(function () { document.getElementById("gmsg").textContent = "뒷단에 닿지 못했습니다. 잠시 뒤 다시 해 주세요."; });
  }

  function whoami() {
    var t = saved(), top = document.querySelector(".top");
    if (!t || !top || document.getElementById("who")) return;
    var w = document.createElement("span");
    w.id = "who";
    w.innerHTML = '<span></span><button type="button">로그아웃</button>'; // 모양은 index.html 의 #who
    w.firstChild.textContent = t.email;
    w.lastChild.onclick = function () { localStorage.removeItem(TK); try { google.accounts.id.disableAutoSelect(); } catch (e) { } location.reload(); };
    top.appendChild(w);
  }

  // 이 PC 시험용(tools/dev.py 가 config 를 바꿔 낼 때만): 구글 로그인 없이 시험 토큰으로 연다
  if (CFG.devToken) localStorage.setItem(TK, JSON.stringify({ token: CFG.devToken, email: "dev@localhost", exp: Date.now() + 864e5, role: CFG.devRole }));
  document.addEventListener("DOMContentLoaded", function () { if (saved()) start(); else gate(); });
})();
