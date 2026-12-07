"""운영 보드 뒷단을 세션(Claude)이 읽고 쓰는 도구.

키: ../private/session_key.txt (저장소에 안 올라감). 주소: ../config.js 의 api.

  python tools/board.py ping
  python tools/board.py dump  <폴더>           # customers.json · tasks.json · meta.json 로 내려받기
  python tools/board.py get   customers/hana
  python tools/board.py write ops.json         # [{"op":"update","path":"tasks/x","ifVersion":2,"data":{...}}, ...] 전부 되거나 하나도 안 됨
  python tools/board.py import <폴더>          # dump 형식 폴더를 통째로 set (처음 옮길 때만)
"""
import json
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")


def api():
    m = re.search(r'api:\s*"([^"]*)"', (ROOT / "config.js").read_text(encoding="utf-8"))
    if not m or not m.group(1):
        raise SystemExit("config.js 에 api 주소가 없습니다")
    return m.group(1)


def key():
    p = ROOT / "private" / "session_key.txt"
    if not p.exists():
        raise SystemExit("private/session_key.txt 가 없습니다")
    return p.read_text(encoding="utf-8").strip()


def call(body, auth=True):
    if auth:
        body = dict(body, key=key())
    req = urllib.request.Request(api(), data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                 headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    with urllib.request.urlopen(req, timeout=120) as r:
        j = json.loads(r.read().decode("utf-8"))
    if not j.get("ok"):
        raise SystemExit("뒷단 거절: %s %s" % (j.get("code"), j.get("message", "")))
    return j


def ping():
    with urllib.request.urlopen(api(), timeout=60) as r:
        print(r.read().decode("utf-8"))


def dump(out):
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=True)
    docs = call({"op": "list"})["docs"]
    by = {}
    for path, d in docs.items():
        coll, _id = path.split("/", 1)
        by.setdefault(coll, {})[_id] = d
    for coll, items in by.items():
        (out / (coll + ".json")).write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")
        print(coll, len(items))


def get(path):
    d = call({"op": "list"})["docs"].get(path)
    print(json.dumps(d, ensure_ascii=False, indent=1) if d else "없음")


def write(f):
    ops = json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
    j = call({"op": "write", "ops": ops})
    print(json.dumps({"rev": j["rev"], "docs": j["docs"], "added": j.get("added")}, ensure_ascii=False, indent=1))


def import_(folder):
    folder = pathlib.Path(folder)
    ops = []
    for f in sorted(folder.glob("*.json")):
        for _id, d in json.loads(f.read_text(encoding="utf-8")).items():
            ops.append({"op": "set", "path": f.stem + "/" + _id, "data": d["data"]})
    for i in range(0, len(ops), 40):
        j = call({"op": "write", "ops": ops[i:i + 40]})
        print("넣음 %d~%d (rev %s)" % (i + 1, min(i + 40, len(ops)), j["rev"]))
    print("합계", len(ops))


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        raise SystemExit(__doc__)
    cmd = a[0]
    if cmd == "ping":
        ping()
    elif cmd == "dump":
        dump(a[1])
    elif cmd == "get":
        get(a[1])
    elif cmd == "write":
        write(a[1])
    elif cmd == "import":
        import_(a[1])
    else:
        raise SystemExit(__doc__)
