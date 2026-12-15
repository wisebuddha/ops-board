// 운영 보드 뒷단의 연동 준비 대리 호출(obdocs · obput · obreview · obnew)을 진짜 연동 준비 뒷단 코드에 붙여 시험한다.
// 연동 준비 저장소의 가짜 Apps Script(backend/test/fake_gas.js) 위에 Code.gs 를 올리고, 운영 보드 Code.js 의 UrlFetchApp 을 거기로 잇는다.
//   node tools/test_ob.js <연동 준비 onboarding-prototype/backend 폴더>
// 여기 나오는 아이디 · 비밀번호는 모두 지어낸 값이다.
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const OBDIR = process.argv[2];
if (!OBDIR) { console.error("연동 준비 backend 폴더를 인자로 주세요"); process.exit(2); }
const { makeFake } = require(path.join(OBDIR, "test", "fake_gas.js"));

// ── 연동 준비 뒷단
const fake = makeFake();
const ob = vm.createContext(Object.assign({}, fake.globals));
vm.runInContext(fs.readFileSync(path.join(OBDIR, "Code.gs"), "utf8"), ob, { filename: "Code.gs" });
ob.setup();
const obPost = (req) => JSON.parse(ob.doPost({ postData: { contents: JSON.stringify(req) } }).getContent());
const tab = (n) => fake.book.tab(n);
const setting = (name) => { const sh = tab("설정"); for (let r = 2; r <= sh.getLastRow(); r++) if (sh._get(r, 1) === name) return sh._get(r, 2); };
const KEY = setting("ADMIN_KEY");

// ── 운영 보드 뒷단(시트 · 기록은 가짜로 갈아 끼운다)
const props = { OB_URL: "https://ob.invalid/exec", OB_KEY: KEY, OB_SITE: "https://site.invalid/" }, cache = {};
const resp = (j) => ({ getContentText: () => JSON.stringify(j), getResponseCode: () => 200 });
let calls = [];
const fetch1 = (url, o) => { const q = JSON.parse(o.payload); calls.push(q.op); return resp(obPost(q)); };
const ops = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
  UrlFetchApp: { fetch: fetch1, fetchAll: (rs) => rs.map((r) => fetch1(r.url, r)) },
  LockService: { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) },
  Utilities: { getUuid: () => "u" }, ContentService: {}, SpreadsheetApp: {}, console, JSON, Date, Object, String, Array, Number, Math,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "backend", "Code.js"), "utf8"), ops, { filename: "Code.js" });
const board = { "customers/acme": { version: 1, data: { name: "에이크미" } }, "customers/solo": { version: 1, data: { name: "혼자" } } }, logs = [];
ops.readAll_ = () => board;
ops.log_ = (who, what, p) => logs.push([who, what, p]);
ops.write_ = (o) => { o.forEach((x) => { board[x.path].data = Object.assign({}, board[x.path].data, x.data); }); return { ok: true, rev: 1 }; };
const code = (fn) => { try { fn(); } catch (e) { return e.code || "throw:" + e.message; } return "ok"; };

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("  통과 " + name); };

// 1. 운영 보드에서 만들기(계약 후 바로 열기)
let ID;
t("obnew — 만들고 잇고, 계약 후 계정을 바로 연다", () => {
  const r = ops.obNew_({ path: "customers/acme", data: { name: "에이크미", u: "acmekr", p: "sample-pw-1", open: "2026-12-30", svc: { ai: "on", zt: "off" }, selected: ["smartstore"], plain: true, p3: true } }, "yongseok.lee@x");
  assert.strictEqual(r.ok, true); assert.strictEqual(r.warn, ""); ID = r.id;
  assert.strictEqual(board["customers/acme"].data.ob.id, ID);
  const d = obPost({ op: "get", k: KEY, id: ID }).body;
  assert.deepStrictEqual(d.phase3.open, true); assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(d.phase3.at));
  assert.deepStrictEqual(d.svc, { zt: "off", ai: "on" }); assert.strictEqual(d.plain, true); assert.deepStrictEqual(d.selected, ["smartstore"]);
});

// 2. 내부 화면이 카드를 정하고, 고객사가 계정을 보낸다(비밀번호는 금고로)
const CARDS = { "ez-login": { p: "이지어드민", t: "조회용 계정", rows: [{ b: "", s: "", l: "아이디", k: "id", lv: "must" }, { b: "", s: "", l: "비밀번호", k: "pw", lv: "must" }] },
  "ss-invite": { p: "스마트스토어", t: "매니저 초대", rows: [{ b: "", s: "", l: "초대했어요", k: "check", lv: "must" }] } };
let TOKEN, SESS;
{
  const cur = obPost({ op: "get", k: KEY, id: ID }).body; TOKEN = cur.token;
  const p = obPost({ op: "put", k: KEY, id: ID, data: { rev: cur.rev, name: cur.name, open: cur.open, due: "2026-12-20", slug: "acme", brands: ["뽀득키즈"], plain: cur.plain, selected: cur.selected, cards: CARDS } });
  assert.strictEqual(p.code, 200);
  SESS = obPost({ op: "login", t: TOKEN, u: "acmekr", p: "sample-pw-1" }).body.s;
  const c = obPost({ op: "cget", t: TOKEN, s: SESS });
  assert.strictEqual(c.code, 200, JSON.stringify(c.body));
  const s = obPost({ op: "cput", t: TOKEN, s: SESS, data: { rev: c.body.rev, status: { "ez-login": { s: "sent", items: { "아이디": { v: "acme_view" }, "비밀번호": { v: "made-up-secret" } }, conds: { c1: "ok" }, when: "12/18", at: 1765800000000 } }, answers: { "co.name": "에이크미", "ch.smartstore.pri": "1차(먼저 개발)" } } });
  assert.strictEqual(s.code, 200, JSON.stringify(s.body));
}
const vault = () => { const sh = tab("계정"); for (let r = 2; r <= sh.getLastRow(); r++) if (String(sh._get(r, 16)).endsWith("|ez-login||비밀번호")) return String(sh._get(r, 6)); return null; };
const strip = (d) => { const o = JSON.parse(JSON.stringify(d)); delete o.rev; delete o.updated; delete o.acc; delete o.values; return o; };
const get = () => obPost({ op: "get", k: KEY, id: ID }).body;

t("obdocs — 이어진 페이지만, 건넬 값 빼고, 비밀 값은 표시만", () => {
  const r = ops.obDocs_();
  assert.deepStrictEqual(Object.keys(r.docs), [ID]); assert.strictEqual(r.docs[ID].values, undefined);
  assert.deepStrictEqual(r.docs[ID].status["ez-login"].items["비밀번호"], { done: true, secret: true });
  assert.ok(!JSON.stringify(r).includes("made-up-secret"));
  assert.strictEqual(vault().replace(/^'/, ""), "made-up-secret");
});

t("obput 빈 고침 — rev 말고는 아무것도 안 바뀐다", () => {
  const before = get(); calls = [];
  const r = ops.obPut_({ id: ID, data: { rev: before.rev } }, "yongseok.lee@x");
  assert.deepStrictEqual(calls, ["put"]);   // obdocs 가 받아 둔 사본의 rev 가 같아 다시 받지 않는다
  assert.deepStrictEqual(strip(get()), strip(before)); assert.strictEqual(r.rev, before.rev + 1); assert.strictEqual(r.doc, undefined);
  assert.strictEqual(vault().replace(/^'/, ""), "made-up-secret");
});

t("확인됨은 로그인 · 권한을 둘 다 본 뒤에만", () => {
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "ok" } } } }, "a@x")), "ob-rule");
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { checks: { login: "ok" } } } } }, "yongseok.lee@x");
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "ok" } } } }, "a@x")), "ob-rule");
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { checks: { perm: "ok" } } } } }, "yongseok.lee@x");
  const before = get();
  const r = ops.obPut_({ id: ID, data: { rev: before.rev, status: { "ez-login": { s: "ok", okAt: 1765900000000 } } } }, "yongseok.lee@x");
  const d = get(), st = d.status["ez-login"];
  assert.strictEqual(st.s, "ok"); assert.strictEqual(st.okAt, 1765900000000); assert.strictEqual(st.checks.by, "yongseok.lee");
  assert.deepStrictEqual(st.items, before.status["ez-login"].items); assert.deepStrictEqual(st.conds, { c1: "ok" }); assert.strictEqual(st.when, "12/18"); assert.strictEqual(st.at, 1765800000000);
  assert.strictEqual(vault().replace(/^'/, ""), "made-up-secret");
  assert.deepStrictEqual([d.open, d.due, d.slug, d.plain, d.brands, d.selected, Object.keys(d.cards)], ["2026-12-30", "2026-12-20", "acme", true, ["뽀득키즈"], ["smartstore"], ["ez-login", "ss-invite"]]);
  assert.deepStrictEqual(d.answers, before.answers);
  const row = ops.obDoc_({ id: ID }).row;   // 저장은 rev 만 돌려주고, 줄 숫자는 obdoc 이 준다
  assert.strictEqual(r.rev, d.rev);
  assert.deepStrictEqual([row.total, row.sent, row.ok, row.redo, row.answered, row.phase3], [2, 0, 1, 0, 2, true]);
  const lg = tab("기록"); assert.strictEqual(lg._get(lg.getLastRow(), 4), "확인됨");
});

t("확인 취소 · 다시 요청(셋 다 적어야)", () => {
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "sent", okAt: null } } } }, "a@x");
  assert.strictEqual(get().status["ez-login"].s, "sent"); assert.strictEqual(get().status["ez-login"].okAt, null);
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "redo", checks: { got: "아이디", why: "", ask: "다시" } } } } }, "a@x")), "ob-rule");
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "redo", checks: { got: "아이디", why: "권한 없음", ask: "조회 권한을 넣어 주세요", at: "12/15 23:00" } } } } }, "a@x");
  const st = get().status["ez-login"];
  assert.strictEqual(st.s, "redo"); assert.strictEqual(st.checks.why, "권한 없음"); assert.strictEqual(st.checks.login, "ok");
  const c = obPost({ op: "cget", t: TOKEN, s: SESS }).body;   // 고객사 화면에 이유가 보인다
  assert.deepStrictEqual(c.status["ez-login"].checks, { got: "아이디", why: "권한 없음", ask: "조회 권한을 넣어 주세요" });
  assert.strictEqual(vault().replace(/^'/, ""), "made-up-secret");
});

t("계약 후 계정 닫기 · 열기, 서비스, 이관 값, 이름 숨김, 오픈 예정일", () => {
  ops.obPut_({ id: ID, data: { rev: get().rev, phase3: { open: false } } }, "a@x");
  assert.strictEqual(get().phase3.open, false);
  ops.obPut_({ id: ID, data: { rev: get().rev, phase3: { open: true } } }, "a@x");
  assert.strictEqual(get().phase3.open, true); assert.ok(get().phase3.at);
  ops.obPut_({ id: ID, data: { rev: get().rev, svc: { phone: "on" } } }, "a@x");
  assert.deepStrictEqual(get().svc, { zt: "off", phone: "on", ai: "on" });
  ops.obPut_({ id: ID, data: { rev: get().rev, mig: { cut: "2026-12-16 10:00", ct: "에이크미" }, slug: "Acme-KR" } }, "a@x");
  assert.deepStrictEqual(get().mig, { cut: "2026-12-16 10:00", ct: "에이크미" }); assert.strictEqual(get().slug, "acme-kr");
  ops.obPut_({ id: ID, data: { rev: get().rev, plain: false } }, "a@x"); assert.strictEqual(get().plain, false);
  ops.obPut_({ id: ID, data: { rev: get().rev, open: "2027-01-05" } }, "a@x"); assert.strictEqual(get().open, "2027-01-05");
  assert.strictEqual(get().due, "2026-12-20"); assert.strictEqual(get().status["ez-login"].s, "redo");
});

t("막는 것 — 낡은 rev, 안 이어진 id, 없는 카드, 받은 값 고치기", () => {
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: 1, plain: true } }, "a@x")), "conflict");
  assert.strictEqual(code(() => ops.obPut_({ id: "0123456789ab", data: { rev: 1 } }, "a@x")), "ob-not-linked");
  assert.strictEqual(code(() => ops.obReview_({ id: "0123456789ab" }, "a@x")), "ob-not-linked");
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: get().rev, status: { "nope": { s: "sent" } } } }, "a@x")), "bad-request");
  const before = get();
  ops.obPut_({ id: ID, data: { rev: before.rev, name: "딴이름", due: "", status: { "ez-login": { items: { "아이디": { v: "hacked" } }, giver: "x" } } } }, "a@x");
  assert.strictEqual(get().name, "에이크미"); assert.strictEqual(get().due, "2026-12-20");
  assert.deepStrictEqual(get().status["ez-login"].items, before.status["ez-login"].items);
});

t("아직 안 보낸 카드(status 없음)도 다시 요청할 수 있고 다른 카드는 그대로", () => {
  const before = get();
  ops.obPut_({ id: ID, data: { rev: before.rev, status: { "ss-invite": { s: "redo", checks: { got: "없음", why: "초대가 안 옴", ask: "다시 초대해 주세요" } } } } }, "a@x");
  const d = get();
  assert.strictEqual(d.status["ss-invite"].s, "redo"); assert.deepStrictEqual(d.status["ez-login"], before.status["ez-login"]);
});

t("보낸 적 없는 카드의 다시 요청을 거두면 할 일로 돌아간다(확인 대기 아님)", () => {
  const before = get();
  ops.obPut_({ id: ID, data: { rev: before.rev, status: { "ss-invite": { s: "sent", okAt: null } } } }, "a@x");
  const d = get();
  assert.strictEqual((d.status["ss-invite"] || { s: "todo" }).s, "todo");
});

t("오픈 예정일 · 영문 이름은 답(co.open · brand.1.slug)도 같이 고치고 다른 답은 그대로", () => {
  const before = get();
  ops.obPut_({ id: ID, data: { rev: before.rev, open: "2027-02-03", slug: "Acme-KR" } }, "a@x");
  const d = get(), a0 = Object.assign({}, before.answers || {}), a1 = Object.assign({}, d.answers || {});
  assert.strictEqual(d.open, "2027-02-03"); assert.strictEqual(d.slug, "acme-kr");
  assert.strictEqual(a1["co.open"], "2027-02-03"); assert.strictEqual(a1["brand.1.slug"], "acme-kr");
  ["co.open", "brand.1.slug"].forEach((k) => { delete a0[k]; delete a1[k]; });
  assert.deepStrictEqual(a1, a0);
  const r2 = get().rev;
  ops.obPut_({ id: ID, data: { rev: r2, open: "" } }, "a@x");   // 비우기는 받지 않는다
  assert.strictEqual(get().open, "2027-02-03");
});

t("받아 둔 사본 — 없으면 받고(get → put), obdoc 이 새로 받아 두면 다음 저장은 put 한 번", () => {
  calls = [];
  ops.obPut_({ id: ID, data: { rev: get().rev, svc: { phone: "on" } } }, "a@x");      // 앞 저장이 사본을 지웠으니 받아야 한다
  assert.deepStrictEqual(calls.filter((c) => c !== "get").concat(calls.filter((c) => c === "get").slice(1)), ["put"]);
  calls = [];
  const f = ops.obDoc_({ id: ID });
  assert.deepStrictEqual(calls, ["get"]); assert.strictEqual(f.doc.rev, get().rev); assert.strictEqual(f.doc.values, undefined); assert.strictEqual(f.row.id, ID);
  calls = [];
  const r = ops.obPut_({ id: ID, data: { rev: f.doc.rev, status: { "ez-login": { checks: { login: "no" } } } } }, "a@x");
  assert.deepStrictEqual(calls, ["put"]); assert.strictEqual(r.rev, f.doc.rev + 1);
  assert.strictEqual(get().status["ez-login"].checks.login, "no");
  assert.strictEqual(vault().replace(/^'/, ""), "made-up-secret");
  assert.strictEqual(code(() => ops.obDoc_({ id: "0123456789ab" })), "ob-not-linked");
});

t("낡은 사본으로는 덮어쓰지 못한다 — 그사이 고객사가 저장했으면 conflict", () => {
  const f = ops.obDoc_({ id: ID });                                   // 사본 rev N
  const cv = obPost({ op: "put", k: KEY, id: ID, data: { rev: f.doc.rev, name: f.doc.name, open: f.doc.open, due: f.doc.due || "", slug: f.doc.slug, plain: f.doc.plain } });   // 다른 곳에서 저장 → N+1
  assert.strictEqual(cv.code, 200);
  calls = [];
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: f.doc.rev, svc: { ai: "off" } } }, "a@x")), "conflict");
  assert.deepStrictEqual(calls, ["put"]);                               // 사본을 믿고 보냈지만 연동 준비가 409 로 막는다
  assert.notStrictEqual(get().svc && get().svc.ai, "off");
  calls = [];
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: f.doc.rev, svc: { ai: "off" } } }, "a@x")), "conflict");
  assert.deepStrictEqual(calls, ["get"]);                               // 막힌 뒤엔 사본이 지워져 새로 받고, rev 가 달라 바로 거절
});

t("한 번에 묶어 보낸 것 — 로그인 · 권한 확인과 확인됨을 같이 보내도 규칙을 지킨 것으로 본다", () => {
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "sent", okAt: null, checks: { login: "", perm: "" } } } } }, "a@x");
  assert.strictEqual(code(() => ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "ok", checks: { login: "ok" } } } } }, "a@x")), "ob-rule");
  ops.obPut_({ id: ID, data: { rev: get().rev, status: { "ez-login": { s: "ok", okAt: 1765900000001, checks: { login: "ok", perm: "ok" } } } } }, "a@x");
  const c = get().status["ez-login"];
  assert.strictEqual(c.s, "ok"); assert.strictEqual(c.checks.login, "ok"); assert.strictEqual(c.checks.perm, "ok");
});

console.log(n + "개 모두 통과, 기록 " + logs.length + "줄");
