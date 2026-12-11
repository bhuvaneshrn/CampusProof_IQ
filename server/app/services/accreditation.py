"""Accreditation figures for NAAC and NIRF, built from the same source records as every other report (ED-27).

Follows the structure of NAAC Criterion 5.2 (5.2.1 placement of outgoing students, 5.2.2 progression to higher education) and the
NIRF Graduation Outcomes tables (graduating students, placed, median salary of placed graduates, selected for higher studies, for each
of the last years). Metric numbers, wording and columns change between cycles, so the report says what it counts and the institution
must check the layout against the current official template before submitting.

Definitions (all stated on the report):
- Outgoing students of year Y: students whose batch (passing-out) year is Y.
- Placed: marked placed. 'Offer on file' means an application at Offered or Joined exists as the source record; a placed student without
  one is counted but listed as needing evidence.
- Median salary: median of the recorded package of placed students (placement package, else the offer on the application), reported in
  rupees per annum (LPA x 100,000). Placed students with no package are counted as placed and left out of the median, and the count is shown.
- Higher studies: officer-recorded and verified entries (programme, institution, proof). Pending entries are not counted.
- A student who is both placed and in higher studies is counted in each line, as NIRF does; 'placed or progressed' counts them once.
"""
import statistics
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from ..db import query_all, query_one
from . import kpis as K

LPA = 100000


def _pct(n: int, d: int) -> Optional[float]:
    return round(n * 100 / d, 1) if d else None


def build(cid: int, years: int = 3) -> Dict[str, Any]:
    college = query_one("SELECT name, code FROM colleges WHERE id = $1", [cid]) or {}
    students = query_all("SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'", [cid])
    apps = query_all("SELECT * FROM drive_applications WHERE college_id = $1", [cid])
    hs = query_all("SELECT * FROM higher_studies WHERE college_id = $1 ORDER BY id", [cid])
    offer_on_file = {a["student_id"] for a in apps if a.get("stage") in K.OFFER_STAGES}
    verified_hs: Dict[int, List[dict]] = {}
    pending_hs = 0
    for h in hs:
        if h.get("status") == "verified":
            verified_hs.setdefault(h["student_id"], []).append(h)
        elif h.get("status") == "pending":
            pending_hs += 1

    no_year = [s for s in students if not str(s.get("batch_year") or "").strip().isdigit()]
    by_year: Dict[int, List[dict]] = {}
    for s in students:
        y = str(s.get("batch_year") or "").strip()
        if y.isdigit():
            by_year.setdefault(int(y), []).append(s)
    shown = sorted(by_year, reverse=True)[:max(1, years)]

    rows, placed_list, hs_list = [], [], []
    for y in sorted(shown, reverse=True):
        cohort = by_year[y]
        placed = [s for s in cohort if s.get("placement_status") == "placed"]
        pk = [p for p in (K.offer_package(s, apps) for s in placed) if p]
        progressed = [s for s in cohort if s["id"] in verified_hs]
        both = {s["id"] for s in placed} | {s["id"] for s in progressed}
        branches: Dict[str, Dict[str, Any]] = {}
        for s in cohort:
            b = branches.setdefault(s.get("branch") or "Not recorded", {"branch": s.get("branch") or "Not recorded", "outgoing": 0, "placed": 0, "higherStudies": 0, "_pk": []})
            b["outgoing"] += 1
            if s.get("placement_status") == "placed":
                b["placed"] += 1
                p = K.offer_package(s, apps)
                if p:
                    b["_pk"].append(p)
            if s["id"] in verified_hs:
                b["higherStudies"] += 1
        brs = []
        for b in sorted(branches.values(), key=lambda x: x["branch"]):
            p = b.pop("_pk")
            b["placementPct"] = _pct(b["placed"], b["outgoing"])
            b["medianSalaryRupees"] = round(statistics.median(p) * LPA) if p else None
            brs.append(b)
        rows.append({
            "year": y, "outgoing": len(cohort), "placed": len(placed), "placementPct": _pct(len(placed), len(cohort)),
            "placedWithOfferOnFile": sum(1 for s in placed if s["id"] in offer_on_file),
            "placedWithoutOffer": sum(1 for s in placed if s["id"] not in offer_on_file),
            "packagesRecorded": len(pk), "placedWithoutPackage": len(placed) - len(pk),
            "medianSalaryRupees": round(statistics.median(pk) * LPA) if pk else None,
            "maxSalaryRupees": round(max(pk) * LPA) if pk else None,
            "higherStudies": len(progressed), "progressionPct": _pct(len(progressed), len(cohort)),
            "placedOrProgressed": len(both), "placedOrProgressedPct": _pct(len(both), len(cohort)), "branches": brs,
        })
        for s in placed:
            placed_list.append({"year": y, "rollNo": s.get("roll_no"), "name": s["name"], "branch": s.get("branch"), "employer": s.get("placed_company"),
                                "packageLpa": K.offer_package(s, apps), "offerOnFile": s["id"] in offer_on_file})
        for s in progressed:
            for h in verified_hs[s["id"]]:
                hs_list.append({"year": y, "rollNo": s.get("roll_no"), "name": s["name"], "branch": s.get("branch"), "programme": h.get("programme"),
                                "institution": h.get("institution"), "proof": h.get("proof_url") or ("on file" if h.get("proof_file_url") else None)})
    shown_total = sum(r["outgoing"] for r in rows)
    problems = []

    def add(key: str, label: str, n: int, action: str):
        problems.append({"key": key, "label": label, "count": n, "action": action})
    add("placedWithoutOffer", "Placed students with no Offered or Joined application on file", sum(r["placedWithoutOffer"] for r in rows), "Record the offer on the drive application, or correct the placement status.")
    add("placedWithoutPackage", "Placed students with no package recorded (left out of the median salary)", sum(r["placedWithoutPackage"] for r in rows), "Record the package on the offer.")
    add("pendingHigherStudies", "Higher-studies entries awaiting verification (not counted)", pending_hs, "Verify each entry against its proof.")
    add("noBatchYear", "Students with no batch year (cannot be placed in any year)", len(no_year), "Set the batch (passing-out) year on the student record.")
    add("noHigherStudiesRecorded", "No higher-studies entries recorded at all", 0 if hs else 1, "Record progression to higher education; without it that line reads zero because nothing was captured, not because nobody progressed.")
    return {"college": college, "years": rows, "shownYears": [r["year"] for r in rows], "studentsInReport": shown_total, "studentsOutsideReport": len(students) - shown_total,
            "placedList": placed_list, "higherStudiesList": hs_list, "dataIssues": [p for p in problems if p["count"]],
            "ready": not [p for p in problems if p["count"]], "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "definitions": __doc__.split("Definitions (all stated on the report):")[1].strip().splitlines(),
            "templateNote": "Follows the structure of NAAC Criterion 5.2 and the NIRF Graduation Outcomes tables. Metric numbers and columns change between cycles: check against the current official template before submission."}


def sections(r: Dict[str, Any]) -> List[Dict[str, Any]]:
    yrs = r["years"]
    naac1 = {"title": "NAAC 5.2.1 Placement", "headers": ["Year", "Outgoing students", "Placed", "Placement %", "Offer on file", "Needs evidence"],
             "rows": [[y["year"], y["outgoing"], y["placed"], y["placementPct"], y["placedWithOfferOnFile"], y["placedWithoutOffer"]] for y in yrs],
             "note": "Placement of outgoing students, year-wise. Outgoing = students whose batch year is the year shown."}
    naac2 = {"title": "NAAC 5.2.2 Progression", "headers": ["Year", "Outgoing students", "Progressed to higher education", "Progression %", "Placed or progressed", "Placed or progressed %"],
             "rows": [[y["year"], y["outgoing"], y["higherStudies"], y["progressionPct"], y["placedOrProgressed"], y["placedOrProgressedPct"]] for y in yrs],
             "note": "Only verified higher-studies entries are counted."}
    nirf = {"title": "NIRF Graduation Outcomes", "headers": ["Year", "Students graduating", "Placed", "Median salary of placed (Rs per annum)", "Max salary (Rs per annum)",
                                                           "Packages recorded", "Selected for higher studies"],
            "rows": [[y["year"], y["outgoing"], y["placed"], y["medianSalaryRupees"], y["maxSalaryRupees"], y["packagesRecorded"], y["higherStudies"]] for y in yrs],
            "note": "Median over placed students with a recorded package."}
    br = {"title": "Branch outcomes", "headers": ["Year", "Branch", "Outgoing", "Placed", "Placement %", "Median salary (Rs per annum)", "Higher studies"],
          "rows": [[y["year"], b["branch"], b["outgoing"], b["placed"], b["placementPct"], b["medianSalaryRupees"], b["higherStudies"]] for y in yrs for b in y["branches"]]}
    pl = {"title": "Placed students (evidence list)", "headers": ["Year", "Roll no", "Name", "Branch", "Employer", "Package (LPA)", "Offer on file"],
          "rows": [[p["year"], p["rollNo"], p["name"], p["branch"], p["employer"], p["packageLpa"], p["offerOnFile"]] for p in r["placedList"]]}
    hl = {"title": "Higher studies (evidence list)", "headers": ["Year", "Roll no", "Name", "Branch", "Programme", "Institution", "Proof"],
          "rows": [[h["year"], h["rollNo"], h["name"], h["branch"], h["programme"], h["institution"], h["proof"]] for h in r["higherStudiesList"]]}
    dq = {"title": "Data completeness", "headers": ["Issue", "Count", "What to do"], "rows": [[p["label"], p["count"], p["action"]] for p in r["dataIssues"]] or [["No open issues", 0, ""]]}
    df = {"title": "Definitions", "headers": ["How the figures are counted"], "rows": [[d.strip()] for d in r["definitions"] if d.strip()] + [[r["templateNote"]]]}
    return [naac1, naac2, nirf, br, pl, hl, dq, df]
