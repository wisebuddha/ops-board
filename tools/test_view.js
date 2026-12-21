// 보기 전용 권한 시험: 진짜 backend/Code.js 의 doPost 를 가짜 시트 위에서 돌려, 명단 권한대로 막히고 새지 않는지 본다.
//   node tools/test_view.js            여기 나오는 값은 모두 지어낸 것
"use strict";
const assert = require("assert"), crypto = require("crypto"), fs = require("fs"), path = require("path"), vm = require("vm");
const props = { SHEET_ID: "S", SECRET: "s", REV: "7" }, cache = {};
let allow = [["이메일", "메모"], ["full@generativelab.co.kr", ""], ["Ceo@generativelab.co.kr", "", "보기"], ["typo@generativelab.co.kr", "", "뷰어?"], ["dup@generativelab.co.kr", "", ""], ["dup@generativelab.co.kr", "", "보기"]];
const sheets = {
  "허용 명단": {
    getLastRow: () => allow.length,
    getRange: (r, c, n, w) => ({ getValues: () => allow.slice(r - 1, r - 1 + n).map((x) => Array.from({ length: w }, (_, i) => x[c - 1 + i] || "")), getValue: () => (allow[r - 1] || [])[c - 1] || "", setValue: (v) => { allow[r - 1][c - 1] = v; } }),
    appendRow: (x) => allow.push(x),
  },
  "기록": { appendRow() { }, getLastRow: () => 1 },
};
const dig = (b) => [...b].map((x) => (x > 127 ? x - 256 : x));
const KEY = "made-up-session-key";
const c = vm.createContext({
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) },
  SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] }), flush() { } },
  ContentService: { MimeType: { JSON: 1 }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  Utilities: {
    DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, formatDate: () => "", getUuid: () => "u",
    computeDigest: (_, s) => dig(crypto.createHash("sha256").update(s).digest()),
    computeHmacSha256Signature: (s, k) => dig(crypto.createHmac("sha256", k).update(s).digest()),
    base64EncodeWebSafe: (b) => Buffer.from(Array.isArray(b) ? b.map((x) => x & 255) : b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    base64DecodeWebSafe: (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"), newBlob: (b) => ({ getDataAsString: () => b.toString("utf8") }),
  },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "backend", "Code.js"), "utf8"), c);
c.SESSION_KEY_SHA256 = crypto.createHash("sha256").update(KEY).digest("hex");
const SECRET = "새면안됨";
const docs = {
  "customers/a": { version: 3, updatedAt: "", data: { name: "가나", ord: 1, stage: 4, flag: "진행 중", co: "가나", brands: "가", ob: { id: "aaaaaaaaaaaa" }, client: SECRET, talk: SECRET, ours: SECRET, cond: SECRET, svc: { ai: SECRET }, log: [{ m: SECRET }], dec: [{ t: SECRET }], notes: [SECRET], recv: [{ t: SECRET }], links: [{ u: SECRET }], chk: { x: SECRET }, ax: { x: SECRET }, newField: SECRET,
    sched: [{ w: "오픈", told: "12/29", toldDate: "2026-12-29", int: "12/28 안", by: "통화", x: SECRET }, { w: "안쪽 날", int: "12/30", intDate: "2026-12-30" }, { w: SECRET, int: SECRET }], lines: { ai: [{ n: "범위 확정", s: "n", t: SECRET }], bill: [{ n: SECRET, s: "n" }] },
    scopes: [{ l: "판1", u: "https://x.invalid/1", open: 1, s: "draft", note: "한 줄", at: "2026-12-20", files: [{ l: SECRET, u: SECRET }] }, { l: "판2", u: "https://" + SECRET, open: 0 }] } },
  "customers/b": { version: 1, updatedAt: "", data: { name: "담당아님", co: SECRET, flag: SECRET, notes: [SECRET], lines: { ai: [{ n: SECRET }] }, sched: [{ w: "계약", toldDate: "2026-12-31", x: SECRET }] } },
  "customers/d": { version: 1, updatedAt: "", data: { name: "판만", flag: SECRET, scopes: [{ l: "판", u: "https://x.invalid/2", open: 1 }] } },
  "tasks/t": { version: 1, updatedAt: "", data: { title: "견적 보내기", cust: "a", due: "2026-12-23", owner: "나", status: "open", note: SECRET, mine: SECRET } }, "tasks/nodue": { version: 1, updatedAt: "", data: { title: SECRET, due: "" } },
  "leads/l": { version: 1, updatedAt: "", data: { co: "문의회사", phone: "010-0000-0000", q: "궁금", status: "new", memo: "연락함", tries: SECRET, page: SECRET } },
  "meta/pricing": { version: 1, updatedAt: "", data: { std: [{ g: "AI", rows: [] }], cust: [{ id: "a", month: "1원" }], x: SECRET } }, "meta/playbook": { version: 1, updatedAt: "", data: { x: SECRET } }, "meta/obmeta": { version: 1, updatedAt: "", data: { x: SECRET } },
  "meta/info": { version: 1, updatedAt: "", data: { asOf: "12/20", memo: SECRET } },
};
c.readAll_ = () => docs;
let wrote = 0; for (const f of ["write_", "obPut_", "obNew_", "obReview_", "pullLeads", "ob_", "obDoc_", "leadCfg_"]) c[f] = () => { wrote++; return { ok: true }; };
c.obDocs_ = () => ({ ok: true, on: true, docs: { aaaaaaaaaaaa: { token: SECRET, login: { id: SECRET, pw: SECRET }, answers: { q: SECRET }, updated: "2026-12-18T10:00:00", cards: { k1: { p: "카페24", t: "부운영자", rows: [SECRET] }, k2: { p: "톡톡", t: "초대" } }, status: { k1: { s: "sent", at: 1, items: { "비밀번호": { v: SECRET } }, checks: { why: SECRET } } } } } });
const post = (b) => JSON.parse(c.doPost({ postData: { contents: JSON.stringify(b) } }));
const tok = (e) => c.sign_({ e, x: Date.now() + 1e6 });
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  통과 " + name); };

t("명단에 없으면 못 들어온다", () => assert.strictEqual(post({ op: "list", token: tok("x@generativelab.co.kr") }).code, "unauthenticated"));
t("전체 계정은 지금처럼 다 받는다", () => { const r = post({ op: "list", token: tok("full@generativelab.co.kr") }); assert.strictEqual(r.role, "edit"); assert.strictEqual(Object.keys(r.docs).length, Object.keys(docs).length); });
t("보기 계정: 정한 여섯 가지만 받고 나머지 값은 하나도 없다", () => {
  const r = post({ op: "list", token: tok("ceo@generativelab.co.kr") });
  assert.strictEqual(r.role, "view"); assert.deepStrictEqual(Object.keys(r.docs).sort(), ["customers/a", "customers/b", "customers/d", "leads/l", "meta/info", "meta/pricing", "tasks/t"]);
  assert.ok(!JSON.stringify(r).includes(SECRET), JSON.stringify(r));
  assert.strictEqual(r.docs["customers/a"].data.scopes[0].u, "https://x.invalid/1"); assert.strictEqual(r.docs["customers/a"].data.scopes[1].u, undefined);
});
t("보기 계정: 일정 · 비용 · 문의가 제대로 온다", () => {
  const d = post({ op: "list", token: tok("ceo@generativelab.co.kr") }).docs;
  assert.deepStrictEqual(d["customers/a"].data.sched.map((x) => x.w), ["오픈", "안쪽 날"]); assert.strictEqual(d["customers/a"].data.sched[0].int, "12/28 안");
  assert.deepStrictEqual(d["customers/b"].data, { name: "담당아님", scopes: [], sched: [{ w: "계약", toldDate: "2026-12-31" }] });
  assert.deepStrictEqual(d["tasks/t"].data, { cust: "a", title: "견적 보내기", owner: "나", due: "2026-12-23", status: "open" });
  assert.deepStrictEqual(d["leads/l"].data, { co: "문의회사", phone: "010-0000-0000", q: "궁금", status: "new", memo: "연락함" });
  assert.strictEqual(d["meta/pricing"].data.cust[0].month, "1원");
});
t("보기 계정: 계정 현황은 상태만", () => { const r = post({ op: "viewacc", token: tok("ceo@generativelab.co.kr") }); assert.ok(!JSON.stringify(r).includes(SECRET)); assert.deepStrictEqual(r.acc.a.cards.map((x) => x.s), ["sent", "todo"]); });
t("보기 계정: 고치는 것 · 다른 op 는 모두 막힌다", () => { for (const op of ["write", "ob", "obnew", "obdocs", "obput", "obdoc", "obreview", "leadcfg", "leadpull", "allowview", "nope", "toString", undefined]) assert.strictEqual(post({ op, ops: [{}], token: tok("ceo@generativelab.co.kr") }).code, "forbidden", String(op)); assert.strictEqual(wrote, 0); });
t("같은 rev 여도 권한을 알려 준다", () => assert.deepStrictEqual(post({ op: "list", rev: 7, token: tok("ceo@generativelab.co.kr") }), { ok: true, rev: 7, same: true, role: "view" }));
t("권한 칸 오타 · 겹친 줄은 좁은 쪽", () => { for (const e of ["typo", "dup"]) assert.strictEqual(post({ op: "list", token: tok(e + "@generativelab.co.kr") }).role, "view"); });
t("allowview 는 세션만, 회사 계정만, 이미 있으면 안 바꾼다", () => {
  assert.strictEqual(post({ op: "allowview", email: "n@generativelab.co.kr", token: tok("full@generativelab.co.kr") }).code, "forbidden");
  assert.strictEqual(post({ op: "allowview", email: "n@gmail.com", key: KEY }).code, "bad-request");
  assert.strictEqual(post({ op: "allowview", email: "full@generativelab.co.kr", key: KEY }).role, "edit");
  const r = post({ op: "allowview", email: "n@generativelab.co.kr", memo: "새 사람", key: KEY }); assert.deepStrictEqual([r.added, r.role], [true, "view"]);
  assert.strictEqual(post({ op: "list", token: tok("n@generativelab.co.kr") }).role, "view"); assert.strictEqual(post({ op: "write", ops: [], key: KEY }).ok, true);
});
console.log(n + "개 통과");
