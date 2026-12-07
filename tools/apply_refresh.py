"""일꾼들이 낸 최신화 안(out_*.json)을 검사해 판에 넣는다.

  python tools/apply_refresh.py <기준 dump 폴더> <out 파일...> [--go]

--go 없으면 검사 결과와 넣을 내용 요약만 보여 준다(판에 안 씀).
- 기준 dump 이후 판에서 version 이 바뀐 문서(용석님이 고친 것)는 건너뛰고 알려 준다.
- lines 단계 이름 · 순서가 바뀌면 거절. owner · status · 상태코드 값 검사.
"""
import json
import pathlib
import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import board  # noqa: E402

OWNERS = {"나", "고객", "대표님", "FDE", "툴콜", "플랫폼", "아톡", "고객성공팀"}
CODES = {"d", "n", "w", "b", "t", "x"}

args = [a for a in sys.argv[1:] if a != "--go"]
go = "--go" in sys.argv
base_dir, outs = pathlib.Path(args[0]), args[1:]
base = {c: json.loads((base_dir / (c + ".json")).read_text(encoding="utf-8")) for c in ("customers", "tasks", "meta")}
live = board.call({"op": "list"})["docs"]

problems, skipped, ops = [], [], []
seen_titles = {(v["data"].get("cust"), v["data"].get("title")) for v in base["tasks"].values()}


def changed_since(path):
    coll, _id = path.split("/")
    b = base[coll].get(_id)
    l = live.get(path)
    return b and l and l["version"] != b["version"]


for f in outs:
    o = json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
    tag = pathlib.Path(f).stem
    for cid, patch in (o.get("customers") or {}).items():
        path = "customers/" + cid
        cur = base["customers"].get(cid)
        if not cur:
            problems.append(f"{tag}: 없는 고객사 {cid}")
            continue
        if changed_since(path):
            skipped.append(path)
            continue
        bad = False
        for k, steps in (patch.get("lines") or {}).items():
            old = [s["n"] for s in cur["data"].get("lines", {}).get(k, [])]
            new = [s.get("n") for s in steps]
            if old != new:
                problems.append(f"{tag}: {cid} lines.{k} 단계 이름 · 순서 바뀜 → 거절")
                bad = True
            if any(s.get("s") not in CODES for s in steps):
                problems.append(f"{tag}: {cid} lines.{k} 상태코드 이상 → 거절")
                bad = True
        for r in patch.get("recv") or []:
            if r.get("s") not in CODES:
                problems.append(f"{tag}: {cid} recv 상태코드 {r.get('s')} → 거절")
                bad = True
        if not bad:
            ops.append({"op": "update", "path": path, "ifVersion": live[path]["version"], "data": patch})
    for tid, patch in (o.get("task_updates") or {}).items():
        path = "tasks/" + tid
        if tid not in base["tasks"]:
            problems.append(f"{tag}: 없는 할 일 {tid}")
            continue
        if changed_since(path):
            skipped.append(path)
            continue
        if "owner" in patch and patch["owner"] not in OWNERS:
            problems.append(f"{tag}: {tid} owner {patch['owner']} → 거절")
            continue
        if patch.get("status") == "done" and not patch.get("doneAt"):
            patch["doneAt"] = "2026-12-07 12:00"
        if patch.get("status") not in (None, "open", "done"):
            problems.append(f"{tag}: {tid} status {patch['status']} → 거절")
            continue
        ops.append({"op": "update", "path": path, "ifVersion": live[path]["version"], "data": patch})
    for t in o.get("task_new") or []:
        key = (t.get("cust"), t.get("title"))
        if key in seen_titles:
            problems.append(f"{tag}: 겹치는 새 할 일 건너뜀 — {key}")
            continue
        if t.get("owner") not in OWNERS or t.get("cust") not in base["customers"]:
            problems.append(f"{tag}: 새 할 일 owner/cust 이상 → 거절 — {key} {t.get('owner')}")
            continue
        seen_titles.add(key)
        t.setdefault("status", "open")
        t.setdefault("created", "2026-12-07")
        t.setdefault("note", "")
        t.setdefault("due", "")
        t.setdefault("pr", False)
        ops.append({"op": "add", "coll": "tasks", "data": t})

print("넣을 것: 고객사 %d · 할 일 고침 %d · 새 할 일 %d" % (
    sum(1 for x in ops if x["op"] == "update" and x["path"].startswith("customers/")),
    sum(1 for x in ops if x["op"] == "update" and x["path"].startswith("tasks/")),
    sum(1 for x in ops if x["op"] == "add")))
print("건너뜀(판에서 그사이 고친 문서):", skipped or "없음")
print("문제:", *(problems or ["없음"]), sep="\n  ")

if go and ops:
    for i in range(0, len(ops), 40):
        j = board.call({"op": "write", "ops": ops[i:i + 40]})
        print("넣음", i + 1, "~", min(i + 40, len(ops)), "rev", j["rev"])
