from ..db import query_one, safe_json_parse


STANDARD_DEFAULTS = {
    "defaultTaxonomy": "ESCO + O*NET + NSQF v2.4",
    "skillExpiryDays": 365,
    "fairnessThresholdRatio": 0.8,
}


def published_policies(raw: str | None) -> dict:
    policies = safe_json_parse(raw, {})
    return {**STANDARD_DEFAULTS, **(policies if isinstance(policies, dict) else {})}


def college_university_policies(college_id: int) -> dict:
    row = query_one(
        "SELECT u.policies_json FROM colleges c LEFT JOIN universities u ON u.id = c.university_id WHERE c.id = $1",
        [college_id],
    )
    return published_policies((row or {}).get("policies_json"))
