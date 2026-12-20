// dev.py 가 쓰는 작은 다리: 진짜 backend/Code.js 의 viewer_ 를 주어진 데이터로 돌려 응답을 낸다. 표준 입력 {req, rev, docs, ob}
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const q = JSON.parse(fs.readFileSync(0, "utf8"));
const c = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => k === "REV" ? String(q.rev) : null, setProperty() { } }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() { }, remove() { } }) },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "backend", "Code.js"), "utf8"), c);
c.readAll_ = () => q.docs;
c.obDocs_ = () => ({ ok: true, on: true, docs: q.ob });
let out;
try { out = c.viewer_(q.req); } catch (e) { out = { ok: false, code: e.code || "error", message: e.message }; }
process.stdout.write(JSON.stringify(out));
