"""이 PC 에서 운영 보드 시험: 화면 + 가짜 뒷단(Code.js 와 같은 규칙)을 http://localhost:4190 에 띄운다.

  python tools/dev.py <데이터 폴더>    # customers.json · tasks.json · meta.json (dump 형식). 쓰기는 메모리에만
"""
import copy, http.server, json, pathlib, sys, uuid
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
        else: res = {"ok": False, "code": "bad-op"}
        b = json.dumps(res, ensure_ascii=False).encode("utf-8")
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b)

print("http://localhost:4190", len(DOCS), "docs", flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", 4190), H).serve_forever()
