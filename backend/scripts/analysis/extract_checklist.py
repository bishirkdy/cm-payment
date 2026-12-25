"""Losslessly extract the checklist's JavaScript JSON literal without executing it."""

import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "legacy" / "CM_Centre_FINAL_Verified_72095_Checklist.html"
OUT = ROOT / "tests" / "checklist"


def main() -> None:
    text = SOURCE.read_text(encoding="utf-8")
    marker = "<script>const rows="
    if text.count(marker) != 1:
        raise ValueError("Expected exactly one checklist rows declaration")
    start = text.index(marker) + len(marker)
    rows, consumed = json.JSONDecoder().raw_decode(text[start:])
    if not isinstance(rows, list) or text[start + consumed] != ";":
        raise ValueError("Checklist declaration is malformed")
    ids = [row["ID"] for row in rows]
    steps = [row["Step"] for row in rows]
    if len(set(ids)) != len(rows) or len(set(steps)) != len(rows):
        raise ValueError("Duplicate checklist IDs or steps; investigate before proceeding")
    if steps != [str(i) for i in range(1, len(rows) + 1)]:
        raise ValueError("Checklist steps are not consecutive")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "master-checklist.json").write_text(
        json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    # Row order and IDs are preserved. Original statuses stay only in the master file.
    # Never infer execution from the checklist's source-coverage classification.
    (OUT / "verification-results.json").write_text(
        json.dumps({"schemaVersion": 1, "results": {}}, indent=2) + "\n", encoding="utf-8"
    ) if not (OUT / "verification-results.json").exists() else None
    (OUT / "checklist-mapping.json").write_text(
        json.dumps({"schemaVersion": 1, "mappings": {}}, indent=2) + "\n", encoding="utf-8"
    ) if not (OUT / "checklist-mapping.json").exists() else None
    summary = {
        "source": SOURCE.name,
        "rowCount": len(rows),
        "uniqueIds": len(set(ids)),
        "originalStatuses": dict(Counter(row["Status"] for row in rows)),
        "migrationStatuses": {"NOT_RUN": len(rows)},
        "executed": 0,
        "note": "Source-located items and previous statuses are NOT runtime verification.",
    }
    (OUT / "coverage-report.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
