/* 운영 보드 뒷단 — 회사 계정 시트에 붙은 Apps Script 웹앱
 *
 * 화면(GitHub Pages)은 껍데기만 있고, 데이터는 이 시트의 「docs」 탭에만 있다.
 * 들어오는 길은 둘:
 *   1. 사람: 화면에서 구글 로그인 → op:"login" 으로 구글 ID 토큰을 넘김 → 「허용 명단」에 있으면 보드 토큰(14일)을 내줌
 *   2. 세션(Claude): 로컬에만 있는 세션 키 → 여기에는 그 키의 SHA-256 만 둔다
 * 나머지 op 는 보드 토큰이나 세션 키가 맞아야 돈다.
 *
 * 문서 모양은 Claude 판 저장소와 같다: path = "모음/id", data = JSON 객체, version = 고칠 때마다 +1.
 * update 는 객체끼리 깊게 합치고(배열 · 값은 통째로 바꿈), {"__delete__":true} 는 그 칸을 지운다.
 *
 * op:"ob" — 연동 준비 페이지 뒷단의 list 를 대신 불러 준다(30초 캐시). 연동 준비 쪽 내부 키(ADMIN_KEY)는
 * 이 프로젝트의 스크립트 속성에만 둔다(코드 · 공개 저장소 · 운영 보드 시트에 없음). 설치는 obSetup 위 설명.
 * op:"obnew" — 연동 준비 페이지를 새로 만들고(create + 로그인 걸기, 서비스 · 연동할 곳 · 이름 숨김은 put) 그 id 를
 * 고객사 문서 ob.id 로 잇는다. 같은 이름이 연동 준비에 이미 있거나 이미 이어진 고객사면 만들지 않는다.
 * op:"obdocs" · "obput" · "obreview" (12/15) — 운영 보드 안에서 계정 카드 · 질문 답을 보고, 확인됨 · 다시 요청 ·
 * 계약 후 계정 열기 · 서비스 · 이관 값을 고친다. 연동 준비 get · put · review 를 대신 부른다. 설명은 obDocs_ 위.
 * 홈페이지 문의 (12/18) — Framer 폼이 쌓는 시트를 1분마다 읽어 leads/<id> 문서를 만들고 슬랙 채널에 한 줄 올린다.
 * 시트 id · 슬랙 투입구 주소는 스크립트 속성(LEAD_SHEET_ID · SLACK_WEBHOOK_URL)에만 둔다. 설명은 pullLeads 위.
 * 보기 전용(12/20) — 「허용 명단」 C열 「권한」에 글자가 있으면(예: 보기) 그 계정은 viewer_ 만 탄다. 브랜드 · 계정 · 범위현황판
 * 현황만 추려서 나가고, 나머지 op 와 나머지 데이터는 뒷단에서 막는다(화면에서 가리는 것이 아님). 설명은 viewer_ 위.
 */

// 화면 쪽 구글 로그인용 클라이언트 ID (구글 클라우드 콘솔에서 만든 것). 비밀 아님
var CLIENT_ID = "5541179521-tjvhtaf85rucj148uc4tgdl9olkoloo4.apps.googleusercontent.com";
// 세션 키의 SHA-256 (hex). 키 자체는 용석님 PC 의 private/session_key.txt 에만 있다
var SESSION_KEY_SHA256 = "716086e302fac17eed99f69d8a8464da826f72f540fc5d07f47b199508d22883";
var VERSION = "2026-12-22.1";

var TOKEN_DAYS = 14;
var CHUNK = 45000; // 셀 하나 5만 자 한도보다 조금 작게 잘라 여러 칸에 나눠 담는다
var DOCS = "docs", ALLOW = "허용 명단", LOG = "기록";

/* ---------- 처음 한 번: 편집기에서 setup 실행 ---------- */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  props.setProperty("SHEET_ID", ss.getId());
  if (!props.getProperty("SECRET")) props.setProperty("SECRET", Utilities.getUuid() + Utilities.getUuid());
  var d = ss.getSheetByName(DOCS) || ss.insertSheet(DOCS);
  if (d.getLastRow() === 0) d.appendRow(["path", "version", "updatedAt", "updatedBy", "data (JSON, 길면 오른쪽 칸으로 이어짐)"]);
  d.setFrozenRows(1);
  var a = ss.getSheetByName(ALLOW) || ss.insertSheet(ALLOW);
  if (a.getLastRow() === 0) {
    a.appendRow(["이메일", "메모", "권한 (비우면 전체 · 보기 = 현황만 봄)"]);
    a.appendRow(["yongseok.lee@generativelab.co.kr", "처음 넣은 사람"]);
  }
  a.setFrozenRows(1);
  var l = ss.getSheetByName(LOG) || ss.insertSheet(LOG);
  if (l.getLastRow() === 0) l.appendRow(["시각", "누가", "무엇", "문서"]);
  l.setFrozenRows(1);
  var first = ss.getSheetByName("시트1") || ss.getSheetByName("Sheet1");
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=x", { muteHttpExceptions: true }); // 외부 요청 권한을 이때 받아 둔다
  return "setup 끝";
}

/* ---------- 입구 ---------- */
function doGet() {
  return json_({ ok: true, ping: VERSION });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, code: "bad-request" }); }
  try {
    if (req.op === "login") return json_(login_(req.idToken));
    if (req.op === "apply") return json_(apply_(req));
    var who = auth_(req);
    if (!who) return json_({ ok: false, code: "unauthenticated" });
    if (who !== "세션" && role_(who, false) !== "edit") return json_(viewer_(req)); // 보기 전용은 여기서 갈라져 아래 op 에 닿지 않는다
    switch (req.op) {
      case "list": return json_(list_(req.rev));
      case "allowview": return json_(allowView_(req, who));
      case "write": return json_(write_(req.ops || [], who));
      case "ob": return json_(ob_(req.fresh === true));
      case "obnew": return json_(obNew_(req, who));
      case "obdocs": return json_(obDocs_());
      case "obput": return json_(obPut_(req, who));
      case "obdoc": return json_(obDoc_(req));
      case "obreview": return json_(obReview_(req, who));
      case "leadcfg": return json_(leadCfg_(req, who));
      case "leadpull": return json_({ ok: true, msg: pullLeads() });
      default: return json_({ ok: false, code: "bad-op" });
    }
  } catch (err) {
    return json_({ ok: false, code: err.code || "error", message: String(err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message) { var e = new Error(message || code); e.code = code; throw e; }

/* ---------- 로그인 · 확인 ---------- */
function login_(idToken) {
  if (!CLIENT_ID) fail_("not-configured", "뒷단에 클라이언트 ID 가 아직 없습니다");
  if (!idToken) fail_("bad-request");
  var r = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) fail_("bad-google-token");
  var t = JSON.parse(r.getContentText());
  if (t.aud !== CLIENT_ID) fail_("bad-google-token", "다른 앱의 토큰");
  if (String(t.email_verified) !== "true") fail_("bad-google-token", "확인 안 된 메일");
  if (Number(t.exp) * 1000 < Date.now()) fail_("bad-google-token", "만료");
  var email = String(t.email || "").toLowerCase();
  if (!allowed_(email, true)) { log_(email, "로그인 거절", ""); return { ok: false, code: "not-allowed", email: email }; }
  var exp = Date.now() + TOKEN_DAYS * 864e5;
  log_(email, "로그인", "");
  return { ok: true, token: sign_({ e: email, x: exp }), email: email, exp: exp, role: role_(email, false) };
}

function auth_(req) {
  if (req.key) {
    if (SESSION_KEY_SHA256 && sha256_(req.key) === SESSION_KEY_SHA256) return "세션";
    return null;
  }
  var p = verify_(req.token);
  if (!p || p.x < Date.now()) return null;
  if (!allowed_(p.e, false)) return null; // 명단에서 빼면 바로 막힌다(5분 캐시)
  return p.e;
}

function allowed_(email, fresh) { return role_(email, fresh) !== ""; }

/* 명단에 없으면 "" · C열이 비었으면 "edit"(전체) · C열에 뭐라도 있으면 "view"(오타가 나도 좁은 쪽으로) */
function role_(email, fresh) {
  var cache = CacheService.getScriptCache();
  var list = fresh ? null : cache.get("allow2");
  if (list === null) {
    var sh = sheet_(ALLOW);
    var v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues() : [], m = {};
    v.forEach(function (r) {
      var e = String(r[0]).trim().toLowerCase(), ro = String(r[2] === undefined || r[2] === null ? "" : r[2]).trim() ? "view" : "edit";
      if (e) m[e] = m[e] === "view" ? "view" : ro; // 같은 계정이 두 줄이면 좁은 쪽
    });
    list = JSON.stringify(m);
    cache.put("allow2", list, 300);
  }
  var all = JSON.parse(list), key = String(email).toLowerCase();
  return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : "";
}

/* 세션만: 회사 계정을 「보기」로 명단에 넣는다. 전체 권한은 이 길로 줄 수 없다(시트에서 사람이 직접) */
function allowView_(req, who) {
  if (who !== "세션") fail_("forbidden");
  var email = String(req.email || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]+@generativelab\.co\.kr$/.test(email)) fail_("bad-request", "회사 계정만 넣을 수 있습니다");
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var had = role_(email, true);
    if (had) return { ok: true, email: email, role: had, added: false };
    var sh = sheet_(ALLOW);
    if (!String(sh.getRange(1, 3).getValue())) sh.getRange(1, 3).setValue("권한 (비우면 전체 · 보기 = 현황만 봄)");
    sh.appendRow([email, String(req.memo || "").slice(0, 80), "보기"]);
    SpreadsheetApp.flush();
    log_(who, "보기 권한 넣음", email);
    return { ok: true, email: email, role: role_(email, true), added: true };
  } finally { lock.releaseLock(); }
}

function sign_(payload) {
  var body = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  return body + "." + hmac_(body);
}

function verify_(token) {
  if (!token || token.indexOf(".") < 0) return null;
  var parts = token.split(".");
  if (hmac_(parts[0]) !== parts[1]) return null;
  try { return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); } catch (e) { return null; }
}

function hmac_(s) {
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET");
  if (!secret) fail_("not-configured", "setup 을 먼저 실행해야 합니다");
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret)).replace(/=+$/, "");
}

function sha256_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ("0" + (b & 255).toString(16)).slice(-2); }).join("");
}

/* ---------- 데이터 ---------- */
function sheet_(name) {
  var id = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  if (!id) fail_("not-configured", "setup 을 먼저 실행해야 합니다");
  return SpreadsheetApp.openById(id).getSheetByName(name);
}

function rev_() { return Number(PropertiesService.getScriptProperties().getProperty("REV") || 0); }

function readAll_() {
  var sh = sheet_(DOCS), n = sh.getLastRow() - 1, out = {};
  if (n < 1) return out;
  var w = Math.max(5, sh.getLastColumn());
  var rows = sh.getRange(2, 1, n, w).getValues();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    out[r[0]] = { row: i + 2, version: Number(r[1]) || 0, updatedAt: r[2] ? String(r[2]) : "", updatedBy: String(r[3] || ""), data: JSON.parse(r.slice(4).join("") || "{}") };
  }
  return out;
}

function list_(clientRev) {
  var rev = rev_();
  if (clientRev !== undefined && Number(clientRev) === rev) return { ok: true, rev: rev, same: true, role: "edit" };
  var all = readAll_(), docs = {};
  for (var p in all) docs[p] = { data: all[p].data, version: all[p].version, updatedAt: all[p].updatedAt };
  return { ok: true, rev: rev, docs: docs, role: "edit" };
}

/* ---------- 보기 전용 계정 ----------
 * 받을 수 있는 것은 여섯: 브랜드 현황 · 계정 카드 상태 · 범위현황판 링크 · 일정 · 비용 · 홈페이지 문의(뒤 셋은 12/22 용석님 요청). 보기만 된다.
 * 새 칸이 생겨도 여기 적지 않으면 나가지 않는다(적은 것만 보냄). 일정에 뜨는 할 일은 마감일 있는 것의 제목 · 공 · 마감까지, 메모는 안 나간다.
 * 나가지 않는 것: 할 일 메모 · 고객사 메모 · 결정 이력 · 질문 답 · 고객사 로그인 아이디/비밀번호 · 고객사 링크 토큰 · 고객이 보낸 계정 값 · 단계 메모
 */
function viewer_(req) {
  if (req.op === "list") {
    var rev = rev_();
    if (req.rev !== undefined && Number(req.rev) === rev) return { ok: true, rev: rev, same: true, role: "view" };
    var all = readAll_(), docs = {};
    for (var p in all) {
      var d = viewDoc_(p, all[p].data);
      if (d) docs[p] = { data: d, version: all[p].version, updatedAt: all[p].updatedAt };
    }
    return { ok: true, rev: rev, docs: docs, role: "view" };
  }
  if (req.op === "viewacc") return viewAcc_();
  fail_("forbidden", "보기 전용 계정입니다");
}

function pick_(o, keys) { var r = {}; keys.forEach(function (k) { if (o && o[k] !== undefined && o[k] !== null) r[k] = o[k]; }); return r; }

function viewDoc_(p, d) {
  if (p.indexOf("customers/") === 0) return viewCust_(d);
  if (p.indexOf("tasks/") === 0) return d.due ? pick_(d, ["cust", "title", "owner", "due", "pr", "status"]) : null;
  if (p.indexOf("leads/") === 0) return pick_(d, ["at", "src", "co", "name", "email", "phone", "vol", "q", "status", "memo"]);
  if (p === "meta/pricing") return pick_(d, ["asOf", "note", "std", "rules", "cust", "open", "links"]);
  if (p === "meta/info") return { asOf: String(d.asOf || "").split("(")[0].trim() };
  return null;
}

/* 담당 고객사는 현황까지, 담당 아님 고객사는 이름 · 브랜드 · 범위현황판 · 일정만 */
function viewCust_(c) {
  var st = Number(c.stage) || 0, sc = (Array.isArray(c.scopes) ? c.scopes : []).map(function (s) {
    var o = pick_(s, ["l", "at", "s", "note", "open"]);
    if (s.open) o.u = s.u; // 공유 전인 판은 링크를 보내지 않는다(눌러도 안 열린다)
    return o;
  });
  var sd = (Array.isArray(c.sched) ? c.sched : []).filter(function (x) { return x.toldDate || x.intDate; }).map(function (x) { return pick_(x, ["w", "told", "toldDate", "int", "intDate", "by", "c"]); });
  if (!st) return Object.assign(pick_(c, ["name", "ord", "brands"]), { scopes: sc, sched: sd });
  var o = pick_(c, ["name", "ord", "stage", "flag", "co", "brands", "noname"]);
  o.scopes = sc;
  o.lines = {};
  ["ai", "phone", "zt"].forEach(function (k) {
    if (c.lines && Array.isArray(c.lines[k]) && c.lines[k].length) o.lines[k] = c.lines[k].map(function (x) { return pick_(x, ["n", "s"]); });
  });
  o.sched = sd;
  return o;
}

/* 고객사별 계정 카드 상태 {고객사 id: {upd, cards:[{p 곳, t 제목, s 상태, at 보낸 때}]}} — 값 · 로그인 · 토큰은 담지 않는다. 60초 캐시 */
function viewAcc_() {
  var cache = CacheService.getScriptCache(), hit = cache.get("viewacc");
  if (hit) return JSON.parse(hit);
  var r = obDocs_(), all = readAll_(), acc = {};
  for (var p in all) {
    var c = all[p].data, d = p.indexOf("customers/") === 0 && Number(c.stage) && isObj_(c.ob) ? r.docs[c.ob.id] : null;
    if (!d) continue;
    var st = isObj_(d.status) ? d.status : {}, cards = isObj_(d.cards) ? d.cards : {};
    acc[p.split("/")[1]] = {
      upd: String(d.updated || "").slice(0, 16),
      cards: Object.keys(cards).map(function (id) {
        var s = isObj_(st[id]) ? st[id] : {}, o = { p: String(cards[id].p || ""), t: String(cards[id].t || ""), s: ["sent", "ok", "redo"].indexOf(s.s) >= 0 ? s.s : "todo" };
        if (typeof s.at === "number") o.at = s.at;
        return o;
      })
    };
  }
  var out = { ok: true, on: r.on, at: new Date().toISOString(), acc: acc }, txt = JSON.stringify(out);
  if (txt.length < 95000) cache.put("viewacc", txt, 60);
  return out;
}

/* ops: [{op:"set"|"update"|"add"|"delete", path, coll, data, ifVersion}] — 전부 되거나 하나도 안 된다 */
function write_(ops, who) {
  if (!ops.length) fail_("bad-request");
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var all = readAll_(), touched = {}, now = new Date().toISOString(), added = [];
    ops.forEach(function (o) {
      var path = o.path;
      if (o.op === "add") {
        if (!o.coll) fail_("bad-request");
        path = o.coll + "/" + (o.id || Utilities.getUuid().replace(/-/g, "").slice(0, 16));
        if (all[path]) fail_("already-exists", path);
        added.push(path);
      }
      if (!path || path.split("/").length !== 2) fail_("bad-path", String(path));
      var cur = all[path];
      if (o.ifVersion !== undefined && o.ifVersion !== null && (cur ? cur.version : 0) !== Number(o.ifVersion))
        fail_("conflict", path + " 는 지금 version " + (cur ? cur.version : 0));
      var next;
      if (o.op === "delete") next = null;
      else if (o.op === "set" || o.op === "add") next = clean_(o.data || {});
      else if (o.op === "update") { if (!cur) fail_("not-found", path); next = merge_(cur.data, o.data || {}); }
      else fail_("bad-op", String(o.op));
      all[path] = next === null ? (cur ? { row: cur.row, gone: true } : undefined) :
        { row: cur ? cur.row : 0, version: (cur && !cur.gone ? cur.version : 0) + 1, updatedAt: now, updatedBy: who, data: next };
      if (all[path] === undefined) delete all[path];
      touched[path] = true;
    });
    var sh = sheet_(DOCS), dels = [];
    for (var p in touched) {
      var d = all[p];
      if (!d) continue;
      if (d.gone) { dels.push(d.row); continue; }
      var s = JSON.stringify(d.data), cells = [p, d.version, d.updatedAt, d.updatedBy];
      for (var i = 0; i < s.length; i += CHUNK) cells.push(s.slice(i, i + CHUNK));
      if (cells.length === 4) cells.push("{}");
      var row = d.row || sh.getLastRow() + 1;
      var old = Math.max(5, sh.getLastColumn());
      if (d.row && old > cells.length) sh.getRange(row, cells.length + 1, 1, old - cells.length).clearContent();
      sh.getRange(row, 1, 1, cells.length).setValues([cells]);
      d.row = row;
    }
    dels.sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
    var rev = rev_() + 1;
    PropertiesService.getScriptProperties().setProperty("REV", String(rev));
    log_(who, ops.map(function (o) { return o.op; }).join(","), Object.keys(touched).join(" "));
    var res = {};
    for (var q in touched) if (all[q] && !all[q].gone) res[q] = { version: all[q].version, updatedAt: all[q].updatedAt };
    return { ok: true, rev: rev, docs: res, added: added };
  } finally {
    lock.releaseLock();
  }
}

function isObj_(v) { return v && typeof v === "object" && !Array.isArray(v); }

function merge_(a, b) {
  var out = isObj_(a) ? JSON.parse(JSON.stringify(a)) : {};
  for (var k in b) {
    var v = b[k];
    if (isObj_(v) && v.__delete__ === true) delete out[k];
    else if (isObj_(v) && isObj_(out[k])) out[k] = merge_(out[k], v);
    else out[k] = clean_(v);
  }
  return out;
}

function clean_(v) {
  if (Array.isArray(v)) return v.map(clean_);
  if (isObj_(v)) { var o = {}; for (var k in v) if (!(isObj_(v[k]) && v[k].__delete__ === true)) o[k] = clean_(v[k]); return o; }
  return v;
}

/* ---------- 연동 준비 페이지 잇기 (1단계: 보기만) ----------
 * 스크립트 속성(편집기 → 프로젝트 설정 → 스크립트 속성):
 *   OB_URL   연동 준비 뒷단 웹앱 주소(…/exec)
 *   OB_SITE  연동 준비 화면 주소(끝이 /). 고객사 링크 = OB_SITE + "#t=" + 토큰, 내부 화면 = OB_SITE + "admin.html"
 *   OB_SITE_PLAIN  (선택) 회사 이름을 쓰지 않는 고객사용 화면 주소(끝이 /)
 *   OB_SHEET 연동 준비 시트 id → 편집기에서 obSetup 을 한 번 돌리면 그 시트 「설정」 탭 ADMIN_KEY 를 OB_KEY 로 옮긴다
 *            (키를 사람이 복사하지 않게). 키를 바꾸면 obSetup 을 다시 돌린다.
 * 연동 준비 뒷단 계약: 202611~/onboarding-prototype/backend/계약.md 1장(list) · 8장(phase3) · 12장(qa) · 13장(redo)
 */
var OB_TTL = 30;
var OB_FIELDS = ["id", "name", "token", "updated", "total", "sent", "ok", "redo", "qa", "answered", "phase3"];

function obSetup() {
  var props = PropertiesService.getScriptProperties();
  var sid = props.getProperty("OB_SHEET");
  if (!sid) throw new Error("스크립트 속성 OB_SHEET(연동 준비 시트 id)를 먼저 넣어 주세요");
  var sh = SpreadsheetApp.openById(sid).getSheetByName("설정");
  if (!sh) throw new Error("연동 준비 시트에 「설정」 탭이 없습니다");
  var rows = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 2).getValues(), key = "";
  rows.forEach(function (r) { if (String(r[0]).trim() === "ADMIN_KEY") key = String(r[1]).trim(); });
  if (!key) throw new Error("「설정」 탭에 ADMIN_KEY 가 없습니다");
  props.setProperty("OB_KEY", key);
  CacheService.getScriptCache().remove("ob");
  var miss = ["OB_URL", "OB_SITE"].filter(function (k) { return !props.getProperty(k); });
  return "OB_KEY 넣음" + (miss.length ? " — 아직 없는 속성: " + miss.join(", ") : " — 연결 준비 끝");
}

function ob_(fresh) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("OB_URL"), key = props.getProperty("OB_KEY"), site = props.getProperty("OB_SITE") || "";
  if (!url || !key) return { ok: true, on: false };
  var cache = CacheService.getScriptCache(), hit = fresh ? null : cache.get("ob");
  var pack = hit ? JSON.parse(hit) : null;
  if (!pack) {
    var j = obCall_({ op: "list" });
    if (j.code !== 200 || !Array.isArray(j.body)) obFail_(j, "연동 준비 뒷단이 거절했습니다");
    pack = { at: new Date().toISOString(), rows: j.body.map(function (x) { var o = {}; OB_FIELDS.forEach(function (k) { if (x[k] !== undefined) o[k] = x[k]; }); return o; }) };
    var s = JSON.stringify(pack);
    if (s.length < 95000) cache.put("ob", s, OB_TTL);
  }
  return { ok: true, on: true, at: pack.at, rows: pack.rows, site: site, sitePlain: props.getProperty("OB_SITE_PLAIN") || "", admin: site ? site + "admin.html" : "" };
}

/* 연동 준비 뒷단 부르기: 응답 {code, body} 를 그대로 돌려준다(HTTP 는 늘 200). 키는 여기서만 붙인다 */
function obCall_(payload) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("OB_URL"), key = props.getProperty("OB_KEY");
  if (!url || !key) fail_("ob-off", "연동 준비 연결이 아직 안 됐습니다(스크립트 속성 OB_URL · OB_KEY)");
  payload.k = key;
  var r = UrlFetchApp.fetch(url, { method: "post", contentType: "text/plain;charset=utf-8", payload: JSON.stringify(payload), muteHttpExceptions: true, followRedirects: true });
  var j;
  try { j = JSON.parse(r.getContentText()); } catch (e) { j = null; }
  if (!j || typeof j.code !== "number") fail_("ob-unreachable", "연동 준비 뒷단 응답을 읽지 못했습니다(" + r.getResponseCode() + ")");
  return j;
}
function obFail_(j, msg) { fail_("ob-" + j.code, j.body && j.body.error ? String(j.body.error) : msg); }

/* 같은 고객사인지 볼 때 쓰는 이름: 괄호 안 · 주식회사 · 빈칸 · 가운뎃점 등을 빼고 소문자로 */
function obName_(s) { return String(s || "").replace(/\([^)]*\)|（[^）]*）/g, "").replace(/주식회사|㈜/g, "").replace(/[\s·.,_\-]/g, "").toLowerCase(); }

var OB_LOGIN_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;   // 연동 준비 뒷단 cleanLogin_ 과 같은 규칙

/* data = {name, open, u, p, plain, svc:{zt|phone|ai:"on"|"off"}, selected:[곳 id]} */
function obNew_(req, who) {
  var path = String(req.path || ""), d = isObj_(req.data) ? req.data : {};
  if (!/^customers\/[A-Za-z0-9_-]{1,40}$/.test(path)) fail_("bad-path", path);
  var name = String(d.name || "").trim().slice(0, 80);
  if (!obName_(name)) fail_("bad-request", "연동 준비에 쓸 고객사 이름을 적어 주세요");
  var u = String(d.u || "").trim().toLowerCase(), p = String(d.p || "").trim();
  if (!OB_LOGIN_RE.test(u)) fail_("bad-request", "아이디는 영문 소문자 · 숫자로 2~40자로 적어 주세요 (예: brandkr)");
  var pw = p || u;
  if (pw.length < 4 || pw.length > 60 || /\s/.test(pw)) fail_("bad-request", p ? "비밀번호는 빈칸 없이 4~60자로 적어 주세요" : "비밀번호를 비우면 아이디와 같게 정하는데, 그러려면 아이디가 4자 이상이어야 합니다");
  var open = /^\d{4}-\d{2}-\d{2}$/.test(String(d.open || "")) ? String(d.open) : "";
  var svc = {}, rawSvc = isObj_(d.svc) ? d.svc : {};
  ["zt", "phone", "ai"].forEach(function (k) { if (rawSvc[k] === "on" || rawSvc[k] === "off") svc[k] = rawSvc[k]; });
  var sel = [];
  (Array.isArray(d.selected) ? d.selected : []).forEach(function (x) { if (typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x) && sel.indexOf(x) < 0 && sel.length < 120) sel.push(x); });
  var plain = d.plain === true, p3 = d.p3 === true;   // p3 = 계약 후 연동 계정도 바로 열기(계약이 끝난 고객사)

  // 같은 고객사를 두 번 만들지 않게: 잠근 채로 「이미 이었는지 · 같은 이름이 있는지」를 보고 만든다
  var made, lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cur = readAll_()[path];
    if (!cur) fail_("not-found", path);
    if (isObj_(cur.data.ob) && cur.data.ob.id) fail_("ob-linked", "이 고객사는 이미 연동 준비 페이지와 이어져 있습니다");
    var lj = obCall_({ op: "list" });
    if (lj.code !== 200 || !Array.isArray(lj.body)) obFail_(lj, "연동 준비 목록을 받지 못했습니다");
    var same = lj.body.filter(function (x) { return obName_(x.name) === obName_(name); });
    if (same.length) fail_("ob-dup", "연동 준비에 같은 이름 「" + same.map(function (x) { return x.name; }).join("」 「") + "」이(가) 이미 있습니다. 새로 만들지 말고 「잇기」로 이어 주세요");
    var cj = obCall_({ op: "create", data: { name: name, open: open, login: { u: u, p: p } } });
    if (cj.code !== 200 || !cj.body || !/^[0-9a-f]{12}$/.test(String(cj.body.id))) obFail_(cj, "연동 준비 페이지를 만들지 못했습니다");
    made = cj.body;
    CacheService.getScriptCache().remove("ob");
    log_(who, "obnew", path + " → " + made.id);
  } finally {
    lock.releaseLock();
  }

  // 서비스 · 연동할 곳 · 이름 숨김은 내부 put 으로(만든 직후라 rev 1). 안 되면 만든 것은 그대로 두고 알려 준다
  var warn = "";
  if (Object.keys(svc).length || sel.length || plain || p3) {
    try {
      var pd = { rev: 1, name: name, open: open, due: "", slug: "", plain: plain, selected: sel, svc: svc };
      if (p3) pd.phase3 = { open: true };
      var pj = obCall_({ op: "put", id: made.id, data: pd });
      if (pj.code !== 200) warn = "서비스 · 연동할 곳 · 이름 숨김을 넣지 못했습니다(" + pj.code + "). 연동 준비 화면에서 정해 주세요";
    } catch (e) { warn = "서비스 · 연동할 곳 · 이름 숨김을 넣지 못했습니다. 연동 준비 화면에서 정해 주세요"; }
  }
  var w;
  try {
    w = write_([{ op: "update", path: path, data: { ob: { id: made.id }, updatedAt: new Date().toISOString() } }], who);
  } catch (e) {
    fail_("ob-link", "연동 준비 페이지는 만들었지만(「" + name + "」) 운영 보드에 잇지 못했습니다. 상세판 「잇기」에서 골라 주세요");
  }
  return { ok: true, id: made.id, loginId: made.loginId || u, pwSame: !p, warn: warn, rev: w.rev };
}

/* ---------- 연동 준비 문서 보기 · 고치기 (12/15) ----------
 * 운영 보드 고객사 문서에 ob.id 로 이어진 연동 준비 페이지만 다룬다(이어지지 않은 id 는 거절).
 * obdocs  이어진 페이지의 내부용 문서를 한꺼번에 받아 준다(연동 준비 get 을 나란히). 「건넬 값」(values)은 빼고 준다.
 *         고객사가 보낸 비밀번호 · 키는 연동 준비 뒷단이 애초에 주지 않는다 — 문서엔 {done:true, secret:true} 뿐.
 *         고객사 화면 로그인 아이디 · 비밀번호(login, 우리가 정해 고객사에 보내는 것)와 링크 토큰은 온다(내부 화면과 같다).
 * obdoc   이어진 페이지 한 곳의 문서를 다시 받는다 — {id} → {doc, row}. 저장 뒤 화면을 맞출 때 쓴다.
 * obput   {id, data:{rev, status?, phase3?, svc?, mig?, open?, slug?, plain?}} — 보낸 칸만 고친다.
 *         연동 준비 put 은 name · open · due · slug · plain 을 안 보내면 비우고, status 는 보낸 카드를 통째로 바꾸므로
 *         여기서 지금 문서에 합친 뒤 보낸다(받아 둔 사본의 rev 가 같으면 그것으로, 아니면 get). 돌려주는 것은 {rev} 뿐. 카드에서 고칠 수 있는 것은 s · okAt · checks 뿐(받은 값은 건드리지 않는다).
 *         규칙은 내부 화면과 같다: 확인됨은 로그인 · 권한 둘 다 ok 일 때만, 다시 요청은 받은 것 · 안 된 이유 · 부탁할 것을 다 적었을 때만.
 * obreview {id} — 데이터 검토 시트를 바로 만든다(연동 준비 review).
 * 연동 준비 뒷단 계약: 계약.md 1장(get · put) · 2장(status 규칙) · 7장(review) · 8장(phase3) · 10장(svc) · 14장(mig)
 */
var OB_ID_RE = /^[0-9a-f]{12}$/;

/* 이어진 id 목록. 판 rev 가 그대로면 시트를 다시 읽지 않는다(판에 무엇이든 쓰면 rev 가 올라 저절로 새로 읽는다) */
function obLinked_() {
  var cache = CacheService.getScriptCache(), ck = "obl:" + rev_(), hit = cache.get(ck);
  if (hit !== null) { try { var l = JSON.parse(hit); if (Array.isArray(l)) return l; } catch (e) { } }
  var all = readAll_(), ids = [];
  for (var p in all) {
    if (p.indexOf("customers/") !== 0) continue;
    var ob = all[p].data.ob, id = isObj_(ob) ? String(ob.id || "") : "";
    if (OB_ID_RE.test(id) && ids.indexOf(id) < 0) ids.push(id);
  }
  try { cache.put(ck, JSON.stringify(ids), 21600); } catch (e) { }
  return ids;
}

/* 받은 문서를 잠깐 들고 있는다(스크립트 캐시, 이 스크립트만 읽는다). 저장 때 rev 가 같으면 다시 받지 않고 쓴다 —
   rev 는 연동 준비가 저장마다 올리고 put 이 rev 를 다시 대조하므로, 낡은 사본으로 덮어쓰는 일은 없다(409 로 막힌다) */
function obCachePut_(doc) { try { CacheService.getScriptCache().put("obd:" + doc.id, JSON.stringify(obSlim_(doc)), 21600); } catch (e) { } }
function obCacheGet_(id, rev) {
  try {
    var c = CacheService.getScriptCache().get("obd:" + id), d = c ? JSON.parse(c) : null;
    return isObj_(d) && d.id === id && typeof rev === "number" && d.rev === rev ? d : null;
  } catch (e) { return null; }
}

function obSlim_(doc) { var o = {}; for (var k in doc) if (k !== "values") o[k] = doc[k]; return o; }

function obRow_(doc) {
  var cards = isObj_(doc.cards) ? Object.keys(doc.cards) : [], st = isObj_(doc.status) ? doc.status : {};
  function n(s) { return cards.filter(function (c) { return isObj_(st[c]) && st[c].s === s; }).length; }
  return { id: doc.id, name: doc.name, token: doc.token, updated: doc.updated || doc.created || "", total: cards.length, sent: n("sent"), ok: n("ok"), redo: n("redo"),
    qa: isObj_(doc.qa) && doc.qa.s === "sent" ? "sent" : "todo", answered: isObj_(doc.answers) ? Object.keys(doc.answers).length : 0, phase3: isObj_(doc.phase3) && doc.phase3.open === true };
}

function obDocs_() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("OB_URL"), key = props.getProperty("OB_KEY");
  if (!url || !key) return { ok: true, on: false, docs: {} };
  var linked = obLinked_(), ids = linked.slice(0, 20), docs = {}, miss = linked.slice(20).map(function (id) { return id + ":over"; });   // 한 번에 20곳까지
  if (ids.length) {
    var rs = UrlFetchApp.fetchAll(ids.map(function (id) {
      return { url: url, method: "post", contentType: "text/plain;charset=utf-8", payload: JSON.stringify({ op: "get", k: key, id: id }), muteHttpExceptions: true, followRedirects: true };
    }));
    rs.forEach(function (r, i) {
      var j;
      try { j = JSON.parse(r.getContentText()); } catch (e) { j = null; }
      if (j && j.code === 200 && isObj_(j.body)) { docs[ids[i]] = obSlim_(j.body); obCachePut_(j.body); }
      else miss.push(ids[i] + ":" + (j && typeof j.code === "number" ? j.code : r.getResponseCode()));
    });
    if (!Object.keys(docs).length) fail_("ob-unreachable", "연동 준비 문서를 받지 못했습니다(" + miss.join(", ") + ")");
  }
  return { ok: true, on: true, at: new Date().toISOString(), docs: docs, miss: miss };
}

/* 최신 문서(doc)와 화면이 보낸 것(d)으로 연동 준비 put 에 보낼 data 를 만든다. 시험하기 쉽게 따로 뗐다(부르는 것 없음) */
function obPutData_(doc, d, who) {
  var out = { rev: doc.rev, name: doc.name, open: String(doc.open || ""), due: String(doc.due || ""), slug: String(doc.slug || ""), plain: doc.plain === true };
  // 오픈 예정일 · 영문 이름은 연동 준비 화면이 답(co.open · brand.1.slug)을 먼저 쓰므로 답도 같이 고친다(내부 화면 setBasic 과 같은 자리).
  // 답은 지도를 통째로 보내야 해서 지금 답에 그 칸만 바꿔 싣는다. 오픈 예정일 비우기는 여기서 받지 않는다
  var ans = null;
  function setAns(k, v) { if (!ans) ans = Object.assign({}, isObj_(doc.answers) ? doc.answers : {}); ans[k] = v; }
  if (typeof d.open === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.open)) { out.open = d.open; setAns("co.open", d.open); }
  if (typeof d.slug === "string") { out.slug = d.slug.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40); setAns("brand.1.slug", out.slug); }
  if (ans) out.answers = ans;
  if (typeof d.plain === "boolean") out.plain = d.plain;
  ["phase3", "svc", "mig"].forEach(function (k) {
    if (isObj_(d[k])) out[k] = Object.assign({}, isObj_(doc[k]) ? doc[k] : {}, d[k]);
  });
  if (isObj_(d.status)) {
    var cids = Object.keys(d.status);
    if (cids.length > 20) fail_("bad-request", "한 번에 고칠 카드가 너무 많습니다");
    out.status = {};
    var by = String(who || "").split("@")[0].slice(0, 40);
    cids.forEach(function (cid) {
      var patch = d.status[cid];
      var cur = isObj_(doc.status) && Object.prototype.hasOwnProperty.call(doc.status, cid) && isObj_(doc.status[cid]) ? doc.status[cid] : null;
      var known = cur || (isObj_(doc.cards) && Object.prototype.hasOwnProperty.call(doc.cards, cid));
      if (!isObj_(patch) || !known) fail_("bad-request", "이 고객사에 없는 카드입니다: " + String(cid).slice(0, 60));
      var next = Object.assign({ s: "todo", items: {}, conds: {}, byBrand: {} }, cur || {});   // 받은 값 · 조건 · 기능 · 보낸 때는 그대로
      var ck = Object.assign({}, isObj_(next.checks) ? next.checks : {});
      if (isObj_(patch.checks)) {
        ["login", "perm", "got", "why", "ask", "at"].forEach(function (k) { if (typeof patch.checks[k] === "string") ck[k] = patch.checks[k].slice(0, 400); });
        ck.by = by;
      }
      if (patch.s !== undefined) {
        if (["sent", "ok", "redo"].indexOf(patch.s) < 0) fail_("bad-request", "모르는 상태입니다");
        if (patch.s === "ok" && (ck.login !== "ok" || ck.perm !== "ok")) fail_("ob-rule", "로그인과 권한을 먼저 확인해 주세요");
        if (patch.s === "redo" && !(ck.got && ck.why && ck.ask)) fail_("ob-rule", "받은 것 · 안 된 이유 · 부탁할 것을 모두 적어 주세요");
        // 고객사가 보낸 적 없는 카드(at 없음)에 건 다시 요청을 거두면 확인 대기가 아니라 할 일로 돌아간다
        next.s = patch.s === "sent" && !(cur && typeof cur.at === "number") ? "todo" : patch.s;
        next.okAt = patch.s === "ok" ? (typeof patch.okAt === "number" ? patch.okAt : Date.now()) : null;
        ck.by = by;
      }
      next.checks = ck;
      out.status[cid] = next;
    });
  }
  return out;
}

function obPut_(req, who) {
  var id = String(req.id || ""), d = isObj_(req.data) ? req.data : {};
  if (!OB_ID_RE.test(id) || obLinked_().indexOf(id) < 0) fail_("ob-not-linked", "운영 보드 고객사와 이어진 연동 준비 페이지가 아닙니다");
  // 방금 받아 둔 사본의 rev 가 같으면 다시 받지 않는다(연동 준비를 한 번만 다녀온다). 없거나 다르면 받는다
  var doc = obCacheGet_(id, d.rev);
  if (!doc) {
    var g = obCall_({ op: "get", id: id });
    if (g.code !== 200 || !isObj_(g.body)) obFail_(g, "연동 준비 문서를 받지 못했습니다");
    doc = g.body;
  }
  if (typeof d.rev !== "number" || d.rev !== doc.rev) fail_("conflict", "그사이 연동 준비 문서가 바뀌었습니다");
  var data = obPutData_(doc, d, who);
  var p = obCall_({ op: "put", id: id, data: data });
  var cache = CacheService.getScriptCache();
  cache.remove("obd:" + id);
  if (p.code === 409) fail_("conflict", "그사이 연동 준비 문서가 바뀌었습니다");
  if (p.code !== 200) obFail_(p, "연동 준비에 저장하지 못했습니다");
  cache.remove("ob");
  log_(who, "obput", id + " " + Object.keys(d).filter(function (k) { return k !== "rev" && k !== "status"; }).concat(data.status ? Object.keys(data.status).map(function (c) { return c + "=" + data.status[c].s; }) : []).join(" "));
  // 저장된 모습은 돌려주지 않는다(다시 받으면 한 번 더 다녀와야 한다). 화면이 누른 것을 먼저 비추고 obdoc 으로 맞춘다
  return { ok: true, rev: isObj_(p.body) && typeof p.body.rev === "number" ? p.body.rev : null };
}

/* 이어진 페이지 한 곳의 문서를 다시 받는다(저장 뒤 화면 맞추기). 받은 사본은 다음 저장이 쓴다 */
function obDoc_(req) {
  var id = String(req.id || "");
  if (!OB_ID_RE.test(id) || obLinked_().indexOf(id) < 0) fail_("ob-not-linked", "운영 보드 고객사와 이어진 연동 준비 페이지가 아닙니다");
  var g = obCall_({ op: "get", id: id });
  if (g.code !== 200 || !isObj_(g.body)) obFail_(g, "연동 준비 문서를 받지 못했습니다");
  obCachePut_(g.body);
  return { ok: true, doc: obSlim_(g.body), row: obRow_(g.body) };
}

function obReview_(req, who) {
  var id = String(req.id || "");
  if (!OB_ID_RE.test(id) || obLinked_().indexOf(id) < 0) fail_("ob-not-linked", "운영 보드 고객사와 이어진 연동 준비 페이지가 아닙니다");
  var j = obCall_({ op: "review", id: id });
  if (j.code !== 200 || !isObj_(j.body)) obFail_(j, "데이터 검토 시트를 만들지 못했습니다");
  log_(who, "obreview", id);
  return { ok: true, urls: j.body.urls || [], missing: j.body.missing || [] };
}

function log_(who, what, path) {
  try { sheet_(LOG).appendRow([new Date(), who, what, String(path).slice(0, 500)]); } catch (e) { }
}

/* ---------- 홈페이지 문의 (12/18) ----------
 * Framer 폼 → 시트(속성 LEAD_SHEET_ID, 탭은 LEAD_TAB 또는 첫 탭) → pullLeads(1분 트리거) → leads/<id> + 슬랙(SLACK_WEBHOOK_URL)
 * Framer 를 웹앱에 바로 잇지 않는 이유: 웹앱은 늘 302 로 답해 Framer 가 실패로 보고 최대 5번 다시 보내고, 서명 헤더도 못 읽는다.
 * id 는 줄 내용의 해시라 같은 줄을 두 번 넣지 않는다. 숨은 함정 칸(website 등)이 차 있으면 spam 으로 넣고 슬랙엔 안 보낸다.
 * 슬랙이 실패하면 slack:"" 로 남아 다음 번에 다시 보낸다(5번 넘게 실패하면 "fail").
 * 처음 한 번: 편집기에서 installLeadTrigger 실행(트리거 권한 허용). 시트 id · 투입구는 세션이 op "leadcfg" 로 넣는다.
 */
var LEAD_COLS = { name: /^(name|성함|이름)$/i, email: /^(e-?mail|이메일)$/i, phone: /^(phone|연락처|전화번호?)$/i, co: /^(company ?name|회사명)$/i, q: /^(question|궁금한 ?점|문의 ?내용)/i, at: /(date|time|submitted|제출|타임스탬프)/i };
var LEAD_TRAPS = ["website", "company", "message", "subject", "title", "description", "feedback", "notes", "details", "remarks", "comments"];
var BOARD_URL = "https://wisebuddha.github.io/ops-board/#lead";

function pullLeads() {
  var props = PropertiesService.getScriptProperties();
  var sid = props.getProperty("LEAD_SHEET_ID");
  if (!sid) return "LEAD_SHEET_ID 없음";
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return "다른 실행 중";
  try {
    var ss = SpreadsheetApp.openById(sid), tab = props.getProperty("LEAD_TAB");
    var sh = tab ? ss.getSheetByName(tab) : ss.getSheets()[0];
    var last = sh.getLastRow(), retry = props.getProperty("LEAD_RETRY") === "1";
    if (String(last) === props.getProperty("LEAD_LAST") && !retry) return "새 문의 없음";
    var made = 0, sent = 0, left = 0;
    if (last >= 2) {
      var vals = sh.getRange(1, 1, last, sh.getLastColumn()).getDisplayValues();
      var head = vals[0].map(function (h) { return String(h).trim(); }), col = {}, traps = [];
      for (var k in LEAD_COLS) for (var j = 0; j < head.length; j++) if (col[k] === undefined && LEAD_COLS[k].test(head[j])) col[k] = j;
      head.forEach(function (h, j) { if (LEAD_TRAPS.indexOf(h.toLowerCase()) >= 0 && h === h.toLowerCase()) traps.push(j); });
      var all = readAll_(), adds = [];
      for (var i = 1; i < vals.length; i++) {
        var r = vals[i];
        if (!r.join("").trim()) continue;
        var id = "h" + sha256_(r.join("\u0001")).slice(0, 15);
        if (all["leads/" + id]) continue;
        var g = function (key) { return col[key] === undefined ? "" : String(r[col[key]]).trim(); };
        var spam = traps.some(function (j) { return String(r[j]).trim(); }) || (!g("name") && !g("email"));
        adds.push({ op: "add", coll: "leads", id: id, data: { at: g("at") || new Date().toISOString(), src: "홈페이지", co: g("co"), name: g("name"), email: g("email"), phone: g("phone"), q: g("q"), status: spam ? "spam" : "new", memo: "", row: i + 1, slack: spam ? "skip" : "", tries: 0 } });
      }
      if (adds.length) { write_(adds, "홈페이지"); made = adds.length; all = readAll_(); }
      var url = props.getProperty("SLACK_WEBHOOK_URL"), ups = [];
      for (var p in all) {
        if (p.indexOf("leads/") !== 0 || all[p].data.slack !== "") continue;
        if (!url) { left++; continue; }
        var d = all[p].data, ok = leadSlack_(url, d);
        if (ok) { ups.push({ op: "update", path: p, data: { slack: "sent" } }); sent++; }
        else { var t = Number(d.tries || 0) + 1; ups.push({ op: "update", path: p, data: { tries: t, slack: t >= 5 ? "fail" : "" } }); if (t < 5) left++; }
      }
      if (ups.length) write_(ups, "홈페이지");
    }
    props.setProperty("LEAD_LAST", String(last));
    props.setProperty("LEAD_RETRY", left ? "1" : "0");
    return "새 문의 " + made + " · 슬랙 " + sent + (left ? " · 다시 보낼 것 " + left : "");
  } finally {
    lock.releaseLock();
  }
}

function leadEsc_(s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function leadSlack_(url, d) {
  var q = String(d.q || "").trim();
  var lines = ["🆕 *" + (d.src === "홈페이지 신청" ? "무료 데이터 검토 신청" : "홈페이지 도입 문의") + "*" + (d.at ? " · " + leadEsc_(d.at) : "") + (d.vol ? " · 월 문의량 " + leadEsc_(d.vol) : ""),
    "*" + leadEsc_(d.co || "(회사명 없음)") + "* · " + leadEsc_(d.name || "(성함 없음)"),
    q ? q.split("\n").map(function (l) { return "> " + leadEsc_(l); }).join("\n") : (d.src === "홈페이지 신청" ? "" : "> (궁금한 점 없음)"),
    "📞 " + leadEsc_(d.phone || "-") + " · ✉️ " + leadEsc_(d.email || "-"),
    "<" + BOARD_URL + "|운영 보드에서 보기>"].filter(String);
  try {
    var r = UrlFetchApp.fetch(url, { method: "post", contentType: "application/json", payload: JSON.stringify({ text: lines.join("\n") }), muteHttpExceptions: true });
    return r.getResponseCode() === 200;
  } catch (e) { return false; }
}

/* 세션만: 시트 id · 투입구 주소를 스크립트 속성에 넣는다(값은 돌려주지 않는다) */
function leadCfg_(req, who) {
  if (who !== "세션") fail_("forbidden");
  var props = PropertiesService.getScriptProperties(), set = [];
  if (req.sheet) { if (!/^[A-Za-z0-9_-]{30,60}$/.test(req.sheet)) fail_("bad-request", "sheet"); props.setProperty("LEAD_SHEET_ID", req.sheet); props.deleteProperty("LEAD_LAST"); set.push("LEAD_SHEET_ID"); }
  if (req.tab !== undefined) { if (req.tab) props.setProperty("LEAD_TAB", String(req.tab)); else props.deleteProperty("LEAD_TAB"); set.push("LEAD_TAB"); }
  if (req.hook) { if (!/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9\/]+$/.test(req.hook)) fail_("bad-request", "hook"); props.setProperty("SLACK_WEBHOOK_URL", req.hook); set.push("SLACK_WEBHOOK_URL"); }
  log_(who, "leadcfg", set.join(" "));
  return { ok: true, set: set, trigger: ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "pullLeads"; }) };
}

/* 처음 한 번 편집기에서 실행 — 1분마다 pullLeads */
function installLeadTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "pullLeads") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("pullLeads").timeBased().everyMinutes(1).create();
  return "1분마다 pullLeads — " + pullLeads();
}

/* 새 홈페이지(시안 v7) 「무료 데이터 검토 신청」 폼 — 로그인 없이 받는 유일한 op.
 * 숨은 칸(hp)이 차 있으면 spam 으로만 넣고 슬랙엔 안 보낸다. 10분에 30건을 넘으면 받지 않는다. */
function apply_(req) {
  var cache = CacheService.getScriptCache(), n = Number(cache.get("applyN") || 0);
  if (n >= 30) return { ok: false, code: "busy" };
  cache.put("applyN", String(n + 1), 600);
  var t = function (v, m) { return String(v === undefined || v === null ? "" : v).replace(/\s+/g, " ").trim().slice(0, m || 120); };
  var d = { at: Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd HH:mm"), src: "홈페이지 신청", co: t(req.co), name: t(req.name, 60), email: t(req.email), phone: t(req.phone, 40), vol: t(req.vol, 40), q: t(req.q, 2000), agree: req.agree === true, page: t(req.page, 200), status: "new", memo: "", slack: "", tries: 0 };
  if (!d.co || !d.name || !d.phone || !d.agree) return { ok: false, code: "bad-request" };
  if (t(req.hp)) { d.status = "spam"; d.slack = "skip"; }
  var id = "w" + Utilities.getUuid().replace(/-/g, "").slice(0, 15);
  write_([{ op: "add", coll: "leads", id: id, data: d }], "홈페이지");
  if (d.slack === "") {
    var url = PropertiesService.getScriptProperties().getProperty("SLACK_WEBHOOK_URL");
    if (url && leadSlack_(url, d)) write_([{ op: "update", path: "leads/" + id, data: { slack: "sent" } }], "홈페이지");
    else PropertiesService.getScriptProperties().setProperty("LEAD_RETRY", "1");
  }
  return { ok: true };
}
