import json
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[2]
folder = root / "tests" / "checklist"
original_rows = json.loads((folder / "master-checklist.json").read_text(encoding="utf-8"))
parts = {}
for source in sorted(folder.glob("part[0-9][0-9]-requirements.json")):
    parts[source.stem] = json.loads(source.read_text(encoding="utf-8"))
rows = [{"id": row["ID"], "verificationStatus": "NOT_RUN"} for row in original_rows]
rows.extend({"id": row["id"], "verificationStatus": row.get("verificationStatus", "NOT_RUN")}
            for part in parts.values() for row in part)
results = json.loads((folder / "verification-results.json").read_text(encoding="utf-8"))["results"]
ids = {row["id"] for row in rows}
if len(ids) != len(rows):
    raise ValueError("Duplicate IDs in the cumulative master checklist")
if set(results) - ids:
    raise ValueError("Verification file references unknown checklist IDs")
valid = {"NOT_RUN", "PASS", "FAIL", "BLOCKED", "MANUAL_REQUIRED", "NOT_APPLICABLE"}
statuses = Counter()
for row in rows:
    result = results.get(row["id"], {})
    status = result.get("status", row["verificationStatus"])
    if status not in valid:
        raise ValueError(f"Unknown migration status: {status}")
    if status == "PASS" and not (result.get("evidence") and result.get("executedAt")):
        raise ValueError(f"PASS without evidence and execution timestamp: {row['id']}")
    if status == "NOT_APPLICABLE" and not (result.get("justification") and result.get("approval")):
        raise ValueError(f"NOT_APPLICABLE without justification and approval: {row['id']}")
    statuses[status] += 1
lines = ["# Checklist verification report", "", f"Original checklist rows: {len(original_rows):,}",
         f"Additional master-plan rows: {len(rows) - len(original_rows):,}", f"Cumulative rows: {len(rows):,}",
         "", "| Migration status | Count |", "| --- | ---: |"]
lines.extend(f"| {status} | {statuses[status]:,} |" for status in sorted(valid))
lines += ["", "Original source coverage and previous status are not runtime PASS evidence.", ""]
(root / "docs" / "CHECKLIST_VERIFICATION_REPORT.md").write_text("\n".join(lines), encoding="utf-8")
(folder / "coverage-report.json").write_text(json.dumps({"rowCount": len(rows), "originalRows": len(original_rows),
    "additionalParts": {name: len(part) for name, part in parts.items()}, "migrationStatuses": dict(statuses),
    "executed": len(rows) - statuses["NOT_RUN"]}, indent=2) + "\n", encoding="utf-8")
print(dict(statuses))
