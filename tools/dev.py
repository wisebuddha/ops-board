"""이 PC 에서 운영 보드 시험: 화면 + 가짜 뒷단(Code.js 와 같은 규칙)을 http://localhost:4190 에 띄운다.

  python tools/dev.py <데이터 폴더> [<연동 준비 사진 폴더>]   # customers.json · tasks.json · meta.json (dump 형식). 쓰기는 메모리에만
  OPS_DEV_ROLE=view 를 주면 보기 전용 계정으로 연다. 추리는 것은 진짜 Code.js 가 한다(tools/viewer_run.js)

연동 준비 사진 폴더(snap.json = 연동 준비 list · get 을 읽기만 해서 받아 둔 것, meta.json = 질문 이름표 · 카드 단계 · 곳 목록)를 주면
op "ob" 가 그 사진의 숫자를 내고, 운영 보드 안에서 질문 답 · 계정 카드를 보고 고치는 op 셋(obdocs · obput · obreview)이 켜진다.
고친 것은 메모리에만 남고 연동 준비 뒷단에는 아무것도 보내지 않는다.

op "ob"(연동 준비 list 대리)는 가짜 숫자를 낸다: 고객사 문서에 ob.id 가 있는 곳마다 id 로 정한 숫자 한 줄 + 짝 없는 줄 하나.
op "obnew"(연동 준비 페이지 만들기)는 가짜로 만든다: 메모리의 가짜 연동 준비 목록에 한 줄 더하고 고객사 문서 ob.id 를 잇는다.
가짜 연동 준비 화면 주소는 /obfake/ 이고, 그 아래 data.js 는 곳 몇 개만 든 가짜 목록이다(만들기 폼의 「연동할 곳」 칩).
"""
import copy, hashlib, http.server, json, os, pathlib, sys, time, uuid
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
            p = o["coll"] + "/" + (o.get("id") or uuid.uuid4().hex[:16])
            if p in new: return {"ok": False, "code": "already-exists", "message": p}
            added.append(p)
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

OB_MADE = {}   # 가짜로 만든 연동 준비 페이지 id → 줄
FAKE_PLATS = """window.PLATFORMS = [
  { id: "phone", name: "전화 상담", group: "며칠 걸리는 것 (가장 먼저)" },
  { id: "channeltalk", name: "채널톡", group: "상담 채널" },
  { id: "webchat", name: "웹챗", group: "상담 채널", hide: 1 },
  { id: "talktalk", name: "네이버 톡톡", group: "상담 채널" },
  { id: "cafe24", name: "카페24", group: "자사몰" },
  { id: "smartstore", name: "스마트스토어", group: "판매처" },
  { id: "coupang", name: "쿠팡", group: "판매처" },
  { id: "ezadmin", name: "이지어드민", group: "주문관리 · ERP" },
  { id: "other", name: "그 밖의 곳 (표에 없는 곳)", group: "그 밖의 곳" },
];
window.CARDS = [];
"""

def ob_name(s):
    import re
    return re.sub(r"[\s·.,_\-]", "", re.sub(r"주식회사|㈜", "", re.sub(r"\([^)]*\)|（[^）]*）", "", s or ""))).lower()

def ob_new(req):
    import re
    p, d = req.get("path", ""), req.get("data") or {}
    cur = DOCS.get(p)
    if not cur: return {"ok": False, "code": "not-found"}
    if isobj(cur["data"].get("ob")) and cur["data"]["ob"].get("id"): return {"ok": False, "code": "ob-linked", "message": "이 고객사는 이미 연동 준비 페이지와 이어져 있습니다"}
    name, u, pw = (d.get("name") or "").strip(), (d.get("u") or "").strip().lower(), (d.get("p") or "").strip()
    if not ob_name(name): return {"ok": False, "code": "bad-request", "message": "연동 준비에 쓸 고객사 이름을 적어 주세요"}
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,39}", u): return {"ok": False, "code": "bad-request", "message": "아이디는 영문 소문자 · 숫자로 2~40자로 적어 주세요 (예: brandkr)"}
    if len(pw or u) < 4: return {"ok": False, "code": "bad-request", "message": "비밀번호를 비우면 아이디와 같게 정하는데, 그러려면 아이디가 4자 이상이어야 합니다"}
    same = [r["name"] for r in ob_list()["rows"] if ob_name(r["name"]) == ob_name(name)]
    if same: return {"ok": False, "code": "ob-dup", "message": "연동 준비에 같은 이름 「%s」이(가) 이미 있습니다. 새로 만들지 말고 「잇기」로 이어 주세요" % "」 「".join(same)}
    i = uuid.uuid4().hex[:12]
    OB_MADE[i] = {"id": i, "name": name, "token": uuid.uuid4().hex[:24], "updated": datetime.now().strftime("%Y-%m-%d %H:%M"), "total": 0, "sent": 0, "ok": 0, "redo": 0, "qa": "todo", "answered": 0, "phase3": False}
    if SNAP is not None:
        svc = {k: v for k, v in (d.get("svc") or {}).items() if v in ("on", "off")}
        SNAP["docs"][i] = {"id": i, "name": name, "token": OB_MADE[i]["token"], "open": d.get("open", ""), "due": "", "slug": "", "brands": [], "plain": bool(d.get("plain")),
                           "selected": list(d.get("selected") or []), "status": {}, "cards": {}, "answers": {}, "qa": {"s": "todo", "at": None}, "ask": True, "svc": svc,
                           "phase3": {"open": bool(d.get("p3")), "at": datetime.now().strftime("%Y-%m-%d") if d.get("p3") else "", "other": 2}, "mig": {"cut": "", "ct": ""},
                           "login": {"id": u, "pw": pw or u, "on": True}, "rev": 2, "created": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"), "updated": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
                           "sheet": "", "acc": {"gid": None, "rows": {}}}
        OB_MADE.pop(i)
    print("가짜 obnew", p, json.dumps({k: v for k, v in d.items() if k != "p"}, ensure_ascii=False), flush=True)
    w = write([{"op": "update", "path": p, "data": {"ob": {"id": i}}}])
    return {"ok": True, "id": i, "loginId": u, "pwSame": not pw, "warn": "", "rev": w["rev"]}

# ---------- 연동 준비 사진(읽기만 해서 받아 둔 것) 위에서 도는 가짜: 고친 것은 메모리에만 ----------
SNAP = None; OBMETA = {}
SLOW = float(os.environ.get("OB_SLOW", "1.5"))   # 연동 준비 저장이 걸리는 시간 흉내(초). 실제는 5초쯤
if len(sys.argv) > 2:
    _d = pathlib.Path(sys.argv[2])
    SNAP = json.loads((_d / "snap.json").read_text(encoding="utf-8"))
    OBMETA = json.loads((_d / "meta.json").read_text(encoding="utf-8")) if (_d / "meta.json").exists() else {}

def ob_row(d):
    cards = d.get("cards") or {}; st = d.get("status") or {}
    n = lambda s: sum(1 for c in cards if (st.get(c) or {}).get("s") == s)
    return {"id": d["id"], "name": d.get("name", ""), "token": d.get("token", ""), "updated": d.get("updated") or "",   # 실제 뒷단처럼 그대로(화면이 다듬는다)
            "total": len(cards), "sent": n("sent"), "ok": n("ok"), "redo": n("redo"), "qa": (d.get("qa") or {}).get("s", "todo"),
            "answered": len(d.get("answers") or {}), "phase3": bool((d.get("phase3") or {}).get("open"))}

def ob_docs():
    if not SNAP: return {"ok": False, "code": "ob-off", "message": "연동 준비 사진 없이 띄운 시험 서버입니다"}
    return {"ok": True, "at": datetime.now(timezone.utc).isoformat(), "docs": SNAP["docs"], "meta": OBMETA}

def ob_put(req):
    """내부 put 흉내: 보낸 칸만 바꾼다. status 는 카드마다 합치고, phase3 · svc · mig · login 은 묶음을 합친다."""
    if not SNAP: return {"ok": False, "code": "ob-off"}
    d = SNAP["docs"].get(req.get("id")); data = req.get("data") or {}
    if not d: return {"ok": False, "code": "not-found"}
    if data.get("rev") != d.get("rev"): return {"ok": False, "code": "conflict", "message": "그사이 문서가 바뀌었습니다"}
    for cid, patch in (data.get("status") or {}).items():
        cur = d.setdefault("status", {}).setdefault(cid, {"s": "todo", "items": {}, "checks": {}})
        chk = patch.pop("checks", None)
        if patch.get("s") == "sent" and not isinstance(cur.get("at"), (int, float)): patch["s"] = "todo"   # 보낸 적 없는 카드는 할 일로
        cur.update(patch)
        if isobj(chk): cur["checks"] = {**(cur.get("checks") or {}), **chk}
    for k in ("phase3", "svc", "mig", "login"):
        if isobj(data.get(k)): d[k] = {**(d.get(k) or {}), **data[k]}
    if isobj(data.get("phase3")) and d["phase3"].get("open") and not d["phase3"].get("at"): d["phase3"]["at"] = datetime.now().strftime("%Y-%m-%d")
    if data.get("open") == "": data.pop("open")   # 실제 뒷단처럼 오픈 예정일 비우기는 받지 않는다
    for k in ("name", "open", "due", "slug", "plain", "selected", "ask"):
        if k in data: d[k] = data[k]
    for k, a in (("open", "co.open"), ("slug", "brand.1.slug")):   # 연동 준비 화면이 먼저 쓰는 답도 같이
        if k in data: d.setdefault("answers", {})[a] = data[k]
    d["rev"] = d.get("rev", 0) + 1; d["updated"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    print("가짜 obput", d.get("name"), json.dumps({k: v for k, v in data.items() if k != "login"}, ensure_ascii=False)[:300], flush=True)
    time.sleep(SLOW)
    return {"ok": True, "rev": d["rev"]}   # 실제 뒷단처럼 문서는 돌려주지 않는다(화면이 obdoc 으로 다시 받는다)

def ob_doc(req):
    d = (SNAP or {"docs": {}})["docs"].get(req.get("id"))
    if not d: return {"ok": False, "code": "ob-not-linked"}
    time.sleep(SLOW / 2)
    return {"ok": True, "doc": d, "row": ob_row(d)}

def ob_list():
    site = "http://localhost:%d/obfake/" % PORT
    if SNAP:
        seen = set(SNAP["docs"]); rows = [ob_row(d) for d in SNAP["docs"].values()] + [r for r in SNAP["list"] if r["id"] not in seen] + list(OB_MADE.values())
        return {"ok": True, "on": True, "at": datetime.now(timezone.utc).isoformat(), "rows": rows, "site": site, "sitePlain": "https://plain.example.invalid/", "admin": site + "admin.html"}
    rows = []
    ids = [d["data"]["ob"]["id"] for p, d in DOCS.items() if p.startswith("customers/") and isobj(d["data"].get("ob")) and d["data"]["ob"].get("id") and d["data"]["ob"]["id"] not in OB_MADE]
    for n, i in enumerate(ids + ["fa11e0000000"]):
        h = hashlib.sha256(i.encode()).digest()
        total = 6 + h[0] % 14; ok = h[1] % (total // 2 + 1); sent = h[2] % 4; redo = h[3] % 3
        rows.append({"id": i, "name": "가짜 연동 준비 %d" % (n + 1), "token": h.hex()[:24], "updated": "2026-12-10 1%d:0%d" % (n % 10, n % 6),
                     "total": total, "sent": sent, "ok": ok, "redo": redo, "qa": "sent" if h[4] % 2 else "todo",
                     "answered": h[5] % 60, "phase3": bool(h[6] % 2)})
    rows += list(OB_MADE.values())
    return {"ok": True, "on": True, "at": datetime.now(timezone.utc).isoformat(), "rows": rows, "site": site, "sitePlain": "https://plain.example.invalid/", "admin": site + "admin.html"}

# ---------- 보기 전용 계정 흉내(OPS_DEV_ROLE=view): 추리는 일은 진짜 Code.js 의 viewer_ 를 node 로 돌려서 한다(규칙을 두 번 적지 않게)
VIEW = os.environ.get("OPS_DEV_ROLE") == "view"

def viewer(req):
    import subprocess
    r = subprocess.run(["node", str(ROOT / "tools" / "viewer_run.js")], input=json.dumps({"req": req, "rev": REV[0], "docs": DOCS, "ob": (SNAP or {"docs": {}})["docs"]}, ensure_ascii=False).encode("utf-8"), capture_output=True)
    if r.returncode: print(r.stderr.decode("utf-8", "replace"), flush=True)
    return json.loads(r.stdout.decode("utf-8"))

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(ROOT), **k)
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.startswith("/config.js"):
            b = b'window.OPS_CFG={api:"/api",clientId:"dev",devToken:"dev",devRole:"%s",sample:%s};' % (b"view" if VIEW else b"edit", b"true" if SNAP else b"false")
            self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.end_headers(); self.wfile.write(b); return
        if self.path.startswith("/private"): self.send_error(404); return
        if self.path.startswith("/obfake/data.js"):
            b = FAKE_PLATS.encode("utf-8")
            self.send_response(200); self.send_header("Content-Type", "text/javascript; charset=utf-8"); self.end_headers(); self.wfile.write(b); return
        super().do_GET()
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
        if req.get("token") != "dev": res = {"ok": False, "code": "unauthenticated"}
        elif VIEW: res = viewer(req)
        elif req["op"] == "list":
            res = {"ok": True, "rev": REV[0], "same": True} if req.get("rev") == REV[0] else {"ok": True, "rev": REV[0], "docs": DOCS}
        elif req["op"] == "write": res = write(req["ops"])
        elif req["op"] == "ob": res = ob_list()
        elif req["op"] == "obnew": res = ob_new(req)
        elif req["op"] == "obdocs": res = ob_docs()
        elif req["op"] == "obdoc": res = ob_doc(req)
        elif req["op"] == "obput": res = ob_put(req)
        elif req["op"] == "obreview": res = {"ok": True, "urls": ["https://drive.example.invalid/가짜-데이터검토시트.xlsx"], "missing": []} if SNAP else {"ok": False, "code": "ob-off"}
        else: res = {"ok": False, "code": "bad-op"}
        b = json.dumps(res, ensure_ascii=False).encode("utf-8")
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b)

PORT = int(os.environ.get("OPS_DEV_PORT", "4190"))  # 4190 이 이미 쓰이면 다른 번호로
print("http://localhost:%d" % PORT, len(DOCS), "docs", flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
