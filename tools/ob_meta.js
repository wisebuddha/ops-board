// 연동 준비 화면 파일(questions.js · form.js · data.js)에서 질문 이름표 · 카드 단계 · 곳 목록을 뽑아
// 운영 보드 문서 meta/obmeta 로 넣을 묶음을 만든다. 연동 준비 질문 · 카드를 고친 뒤 다시 돌린다.
//   node tools/ob_meta.js <연동 준비 onboarding-prototype 폴더> private/ops_obmeta.json
//   python tools/board.py write private/ops_obmeta.json
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const dir = process.argv[2], out = process.argv[3];
if (!dir || !out) { console.error("쓰는 법: node tools/ob_meta.js <onboarding-prototype 폴더> <출력 json>"); process.exit(2); }
const noop = () => { }; const el = () => ({ addEventListener: noop, appendChild: noop, style: {}, classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop, querySelector: () => null, querySelectorAll: () => [] });
const win = { addEventListener: noop, location: { hash: "", search: "", href: "" }, localStorage: { getItem: () => null, setItem: noop }, sessionStorage: { getItem: () => null, setItem: noop } };
win.window = win; win.document = { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), head: el() };
win.console = console; win.setTimeout = setTimeout; win.clearTimeout = clearTimeout;
vm.createContext(win);
for (const f of ["data.js", "questions.js", "form.js"]) vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), win, { filename: f });
const steps = win.QSTEPS || [], secs = [], seen = {};
for (const s of steps) { if (!seen[s.sec]) { seen[s.sec] = { sec: s.sec, svc: s.svc || null, steps: [] }; secs.push(seen[s.sec]); } seen[s.sec].steps.push({ id: s.id, title: s.title, n: s.fields.filter(f => f.t !== "note" && f.t !== "cost" && !f.ours).length }); }
const req = []; for (const s of steps) for (const f of s.fields) if (f.req && !f.ours) req.push({ k: f.k, sec: s.sec, l: f.show || f.l, t: f.t, svc: f.svc || s.svc || null, when: f.when || null });
const cat = win.QForm.catalog(), ver = String(win.QForm.version() || "");
const cards = {}; for (const c of win.CARDS || []) cards[c.id] = { stage: c.stage || 2, platform: c.platform || c.p || "", title: c.title || c.t || "" };
const plats = (win.PLATFORMS || []).filter(p => !p.hide).map(p => ({ id: p.id, name: p.name, group: p.group }));
const data = { ver, made: new Date().toISOString(), secs, req, cat, cards, plats, services: (win.QSERVICES || []).map(v => ({ id: v.id, l: v.l })) };
if (!cat.length || !Object.keys(cards).length) { console.error("질문 줄이나 카드가 비었습니다 — 넣지 않습니다"); process.exit(1); }
fs.writeFileSync(out, JSON.stringify([{ op: "set", path: "meta/obmeta", data }]));
const st = {}; for (const c of Object.values(cards)) st[c.stage] = (st[c.stage] || 0) + 1;
console.log("판", ver, "| 구역", secs.length, "| 질문 줄", cat.length, "| 꼭 필요", req.length, "| 카드", Object.keys(cards).length, JSON.stringify(st), "| 곳", plats.length, "|", JSON.stringify(data).length, "자");
