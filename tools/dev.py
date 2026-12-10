"""이 PC 에서 운영 보드 시험: 화면 + 가짜 뒷단(Code.js 와 같은 규칙)을 http://localhost:4190 에 띄운다.

  python tools/dev.py <데이터 폴더>    # customers.json · tasks.json · meta.json (dump 형식). 쓰기는 메모리에만

op "ob"(연동 준비 list 대리)는 가짜 숫자를 낸다: 고객사 문서에 ob.id 가 있는 곳마다 id 로 정한 숫자 한 줄 + 짝 없는 줄 하나.
"""
import copy, hashlib, http.server, json, os, pathlib, sys, uuid
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = {}
REV = [1]
for f in sorted(pathlib.Path(sys.argv[1]).glob("*.json")):
    for _id, d in json.loads(f.read_text(encoding="utf-8")).items():
        DOCS[f.stem + "/" + _id] = {"data": d["data"], "version": d.get("version", 1), "updatedAt": d.get("updatedAt", "")}

def isobj(v): return isinstance(v, dict)
def merge(a, b):
    out = copy.deepcopy(a) if isobj(a) else {}
    for k, v in b.items():
        if isobj(v) and v.get("__delete__") is True: out.pop(k, None)
        elif isobj(v) and isobj(out.get(k)): out[k] = merge(out[k], v)
        else: out[k] = copy.deepcopy(v)
    return out

def write(ops):
    new = copy.deepcopy(DOCS); added = []; now = datetime.now(timezone.utc).isoformat()
    for o in ops:
        p = o.get("path")
        if o["op"] == "add":
            p = o["coll"] + "/" + uuid.uuid4().hex[:16]; added.append(p)
        cur = new.get(p)
        if o.get("ifVersion") is not None and (cur["version"] if cur else 0) != o["ifVersion"]:
            return {"ok": False, "code": "conflict", "message": p}
        if o["op"] == "delete": new.pop(p, None); continue
        if o["op"] == "update":
            if not cur: return {"ok": False, "code": "not-found"}
            data = merge(cur["data"], o["data"])
        else: data = merge({}, o["data"])
        new[p] = {"data": data, "version": (cur["version"] if cur else 0) + 1, "updatedAt": now}
    DOCS.clear(); DOCS.update(new); REV[0] += 1
    return {"ok": True, "rev": REV[0], "added": added, "docs": {p: {"version": DOCS[p]["version"], "updatedAt": DOCS[p]["updatedAt"]} for o in ops for p in [o.get("path")] + added if p in DOCS}}

def ob_list():
    rows = []
    ids = [d["data"]["ob"]["id"] for p, d in DOCS.items() if p.startswith("customers/") and isobj(d["data"].get("ob")) and d["data"]["ob"].get("id")]
    for n, i in enumerate(ids + ["fa11e0000000"]):
        h = hashlib.sha256(i.encode()).digest()
        total = 6 + h[0] % 14; ok = h[1] % (total // 2 + 1); sent = h[2] % 4; redo = h[3] % 3
        rows.append({"id": i, "name": "가짜 연동 준비 %d" % (n + 1), "token": h.hex()[:24], "updated": "2026-12-10 1%d:0%d" % (n % 10, n % 6),
                     "total": total, "sent": sent, "ok": ok, "redo": redo, "qa": "sent" if h[4] % 2 else "todo",
                     "answered": h[5] % 60, "phase3": bool(h[6] % 2)})
    site = "https://ob.example.invalid/"
    return {"ok": True, "on": True, "at": datetime.now(timezone.utc).isoformat(), "rows": rows, "site": site, "sitePlain": "https://plain.example.invalid/", "admin": site + "admin.html"}

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(ROOT), **k)
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.startswith("/config.js"):
            b = b'window.OPS_CFG={api:"/api",clientId:"dev",devToken:"dev"};'
            self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.end_headers(); self.wfile.write(b); return
        if self.path.startswith("/private"): self.send_error(404); return
        super().do_GET()
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
        if req.get("token") != "dev": res = {"ok": False, "code": "unauthenticated"}
        elif req["op"] == "list":
            res = {"ok": True, "rev": REV[0], "same": True} if req.get("rev") == REV[0] else {"ok": True, "rev": REV[0], "docs": DOCS}
        elif req["op"] == "write": res = write(req["ops"])
        elif req["op"] == "ob": res = ob_list()
        else: res = {"ok": False, "code": "bad-op"}
        b = json.dumps(res, ensure_ascii=False).encode("utf-8")
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b)

PORT = int(os.environ.get("OPS_DEV_PORT", "4190"))  # 4190 이 이미 쓰이면 다른 번호로
print("http://localhost:%d" % PORT, len(DOCS), "docs", flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
