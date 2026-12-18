from html import escape
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.graphics.shapes import Drawing, Rect, String


OUT = Path(__file__).with_name("CampusProof_IQ_Requirement_Analysis_and_Launch_Readiness.pdf")
PAGE = landscape(A4)
NAVY = colors.HexColor("#18375B")
BLUE = colors.HexColor("#2D6699")
TEAL = colors.HexColor("#138A76")
AMBER = colors.HexColor("#C98724")
RED = colors.HexColor("#B74444")
INK = colors.HexColor("#233247")
MUTED = colors.HexColor("#637184")
PALE = colors.HexColor("#F2F5F9")
GRID = colors.HexColor("#D7DFE8")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(
    name="ReportTitle", parent=styles["Title"], fontName="Helvetica-Bold",
    fontSize=25, leading=29, textColor=NAVY, alignment=TA_LEFT, spaceAfter=5,
))
styles.add(ParagraphStyle(
    name="Subtitle", parent=styles["Normal"], fontSize=11, leading=15,
    textColor=MUTED, spaceAfter=8,
))
styles.add(ParagraphStyle(
    name="Section", parent=styles["Heading1"], fontName="Helvetica-Bold",
    fontSize=16, leading=19, textColor=NAVY, spaceBefore=4, spaceAfter=7,
))
styles.add(ParagraphStyle(
    name="Subsection", parent=styles["Heading2"], fontName="Helvetica-Bold",
    fontSize=10.5, leading=13, textColor=BLUE, spaceBefore=5, spaceAfter=4,
))
styles.add(ParagraphStyle(
    name="BodySmall", parent=styles["BodyText"], fontSize=8.5, leading=11.2,
    textColor=INK, spaceAfter=4,
))
styles.add(ParagraphStyle(
    name="Cell", parent=styles["BodyText"], fontSize=7.1, leading=8.5,
    textColor=INK, spaceAfter=0,
))
styles.add(ParagraphStyle(
    name="CellBold", parent=styles["BodyText"], fontName="Helvetica-Bold",
    fontSize=7.2, leading=8.6, textColor=INK, spaceAfter=0,
))
styles.add(ParagraphStyle(
    name="CellHeader", parent=styles["BodyText"], fontName="Helvetica-Bold",
    fontSize=7.1, leading=8.2, textColor=colors.white, spaceAfter=0,
))
styles.add(ParagraphStyle(
    name="KPI", parent=styles["Normal"], fontName="Helvetica-Bold",
    fontSize=24, leading=27, textColor=NAVY, alignment=TA_CENTER,
))
styles.add(ParagraphStyle(
    name="KPILabel", parent=styles["Normal"], fontSize=8, leading=10,
    textColor=MUTED, alignment=TA_CENTER,
))
styles.add(ParagraphStyle(
    name="StatusMet", parent=styles["Normal"], fontName="Helvetica-Bold",
    fontSize=7.1, leading=8.5, textColor=TEAL,
))
styles.add(ParagraphStyle(
    name="StatusPart", parent=styles["Normal"], fontName="Helvetica-Bold",
    fontSize=7.1, leading=8.5, textColor=AMBER,
))
styles.add(ParagraphStyle(
    name="StatusNot", parent=styles["Normal"], fontName="Helvetica-Bold",
    fontSize=7.1, leading=8.5, textColor=RED,
))


def p(text, style="BodySmall"):
    return Paragraph(escape(str(text)), styles[style])


def rich(text, style="BodySmall"):
    return Paragraph(text, styles[style])


def status_p(status):
    return Paragraph(escape(status), styles[
        "StatusMet" if status == "Met" else "StatusPart" if status == "Partly met" else "StatusNot"
    ])


def on_page(canvas, doc):
    canvas.saveState()
    w, h = PAGE
    canvas.setStrokeColor(GRID)
    canvas.setLineWidth(0.5)
    canvas.line(24, 27, w - 24, 27)
    canvas.setFont("Helvetica", 7)
    canvas.setFillColor(MUTED)
    canvas.drawString(26, 15, "CampusProof IQ | Requirement analysis & launch readiness | Repository snapshot: e6aa9f2")
    canvas.drawRightString(w - 26, 15, f"Page {doc.page}")
    canvas.restoreState()


def kpi_card(value, label, color=NAVY):
    value_style = ParagraphStyle(
        name=f"kpi_{value}_{label}", parent=styles["KPI"], textColor=color
    )
    return Table(
        [[Paragraph(escape(value), value_style)], [p(label, "KPILabel")]],
        colWidths=[(PAGE[0] - 68) / 4],
        style=TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), PALE),
            ("BOX", (0, 0), (-1, -1), 0.6, GRID),
            ("TOPPADDING", (0, 0), (-1, 0), 8),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 0),
            ("TOPPADDING", (0, 1), (-1, 1), 0),
            ("BOTTOMPADDING", (0, 1), (-1, 1), 8),
        ]),
    )


def section_chart():
    d = Drawing(570, 112)
    items = [
        ("Student dashboard", 100.0, TEAL),
        ("Admin dashboard", 83.3, AMBER),
        ("Essential requirements", 90.0, BLUE),
        ("Business requirements", 92.9, BLUE),
        ("Overall weighted coverage", 91.5, NAVY),
    ]
    x0, width, row_h = 175, 315, 19
    for i, (label, value, color) in enumerate(items):
        y = 96 - i * row_h
        d.add(String(0, y + 3, label, fontName="Helvetica", fontSize=8, fillColor=INK))
        d.add(Rect(x0, y, width, 11, fillColor=GRID, strokeColor=None))
        d.add(Rect(x0, y, width * value / 100, 11, fillColor=color, strokeColor=None))
        d.add(String(x0 + width + 10, y + 2, f"{value:.1f}%", fontName="Helvetica-Bold", fontSize=8, fillColor=INK))
    return d


def status_chart():
    d = Drawing(570, 52)
    x0, y, w, h = 16, 25, 510, 18
    segments = [(34, TEAL, "34 Met"), (7, AMBER, "7 Partly met")]
    cursor = x0
    for n, col, label in segments:
        sw = w * n / 41
        d.add(Rect(cursor, y, sw, h, fillColor=col, strokeColor=colors.white, strokeWidth=1))
        if sw > 50:
            d.add(String(cursor + 8, y + 5, label, fontName="Helvetica-Bold", fontSize=8, fillColor=colors.white))
        cursor += sw
    d.add(Rect(cursor, y, max(1, w * 0.001), h, fillColor=RED, strokeColor=colors.white, strokeWidth=1))
    d.add(String(x0, 7, "0 not met", fontName="Helvetica", fontSize=8, fillColor=MUTED))
    d.add(String(x0 + w - 138, 7, "41 requirement rows reviewed", fontName="Helvetica", fontSize=8, fillColor=MUTED))
    return d


def table(rows, widths, header=True, font_size=7.1):
    converted = []
    for ri, row in enumerate(rows):
        cells = []
        for ci, value in enumerate(row):
            if ri == 0 and header:
                cells.append(p(value, "CellHeader"))
            elif ci == 2 and header and value in ("Met", "Partly met", "Not met"):
                cells.append(status_p(value))
            else:
                cells.append(p(value, "CellBold" if ci == 0 else "Cell"))
        converted.append(cells)
    ts = [
        ("GRID", (0, 0), (-1, -1), 0.35, GRID),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    if header:
        ts += [
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, PALE]),
            ("REPEATROWS", (0, 0), (-1, 0), 1),
        ]
    return Table(converted, colWidths=widths, repeatRows=1 if header else 0, style=TableStyle(ts), hAlign="LEFT")


essential = [
    ("Student", "Student Skill Profile", "Met", "GitHub, LeetCode, projects and certificates feed a student profile; one-click resume generation/PDF exists. Upload remains available."),
    ("Student", "Safe Code Import", "Met", "Consent-gated, read-only GitHub; revocation and public LeetCode solved-count integration; non-repository evidence is accepted."),
    ("Student", "Skill Proof Check", "Met", "Claimed/evidence-linked/verified/expired lifecycle, expiry warning, re-verification and mentor assessment paths."),
    ("Student", "Target Companies + Skill Gap", "Met", "Per-company gaps are generated from the student's skills; retain consent/provenance checks in regression tests."),
    ("Student", "Mock Drive + Personal Report", "Met", "Aptitude, coding/interview rounds and per-round feedback; builder now defaults aptitude count to 30."),
    ("Student", "Personal Learning Path", "Met", "Tasks connect skill gaps/mock weaknesses to evidence and progress/outcome measurement."),
    ("Student", "My Drives + Eligibility", "Met", "Eligibility and failed rule are shown; appeal records support review and policy traceability."),
    ("Student", "My Privacy + Consent", "Met", "Consent, access/erasure and guardian workflow exist; minor camera gating requires correction (see blocker)."),
    ("Admin", "Cohort Skill Dashboard + Reports", "Met", "Cohort heatmaps/KPIs and PDF/CSV/XLSX reporting paths are present."),
    ("Admin", "Industry Skill-Gap Profiler Agent", "Partly met", "Registered JD sources can be scanned and demand aggregated; sources still require staff registration and source coverage is limited."),
    ("Admin", "Predictive Placement Analytics Agent", "Partly met", "At-risk flags/reasons and a batch projection exist; projection is heuristic and its interval is not historically calibrated."),
    ("Admin", "Mock Drive Setup", "Met", "Question bank and AI-drafted questions support officer review before use."),
    ("Admin", "Bulk Mailing", "Met", "Templates, consent/opt-out, campaign sending and reply/bounce tracking are present."),
    ("Admin", "Drive Management + Auto Allocation", "Partly met", "Calendar clash checks and direct IMAP polling/proposals exist; poll is on-demand and a human confirms proposed slots."),
    ("Admin", "Eligibility Rules", "Met", "Versioned policy definitions with preview/replayable eligibility decisions."),
    ("Admin", "Recruiter Candidate Search", "Met", "Officer-mediated talent search with match reasons and consent-aware controls."),
    ("Admin", "AI Helps, Human Decides", "Met", "Agent action ledger and human approval gates for consequential actions."),
    ("Admin", "Fairness Check", "Met", "Selection-rate/impact-ratio views and review flags across cohort dimensions."),
    ("Admin", "Accreditation Reporting Suite", "Met", "NAAC/NIRF-oriented placement, salary and higher-study reporting."),
    ("Admin", "Roles + College-Separate Data", "Partly met", "RLS migration code exists, but Alembic reports duplicate revision 0015/two heads; PostgreSQL isolation is not validated."),
]

business = [
    ("1. Competency profiling", "Student-owned dynamic profile; resume generated on demand", "Met", "Profile and generated resume are supported; uploads remain as optional input."),
    ("1. Competency profiling", "Evidence-gated verification (state, evidence, confidence, expiry)", "Met", "Evidence lifecycle and expiry/re-verification workflows are implemented."),
    ("1. Competency profiling", "Consent-based, revocable, read-only repository ingestion; non-repo evidence", "Met", "Consent/revocation paths and alternate evidence exist."),
    ("1. Competency profiling", "ESCO / O*NET / NSQF taxonomy and Open Badges / W3C VC", "Met", "Taxonomy mappings and signed verifiable credential code are present."),
    ("2. Gap bridging", "Industry-demand alignment (live in-demand skill view)", "Partly met", "Scheduled refresh exists for registered JD sources; no broad autonomous source discovery and data quality is unproven."),
    ("2. Gap bridging", "Personalized AI learning paths producing new evidence", "Met", "Student-specific tasks and evidence lifecycle are connected."),
    ("2. Gap bridging", "Proactive training planning and measured post-intervention gain", "Met", "Intervention planning/outcome measurement services and portal workflows exist."),
    ("3. Hiring workflow", "Declarative, versioned, reproducible eligibility engine", "Met", "Versioned policies and stored/replayable decisions exist."),
    ("3. Hiring workflow", "Coordinated drive management with clash prevention", "Met", "Scheduling and date/room clash prevention are present; inbound email slot automation remains partial."),
    ("3. Hiring workflow", "Recruiter talent discovery with reason codes", "Met", "Recruiter search/matching includes reason codes and officer access."),
    ("3. Hiring workflow", "Agentic automation with officer oversight; every action logged", "Met", "Agent-action ledger and approval workflow are present."),
    ("4. Trust and compliance", "Explainable scoring in plain language", "Met", "Score explanations and reason-code UI are present."),
    ("4. Trust and compliance", "DPDP privacy, consent, retention, rights and parental consent", "Partly met", "Privacy rights and guardian workflow exist; camera permission derives age inconsistently and needs an end-to-end fix."),
    ("4. Trust and compliance", "Fairness monitoring with impact-ratio analysis", "Met", "Fairness analysis and review flags are present."),
    ("4. Trust and compliance", "Integrity without AI-detection penalties", "Met", "Integrity workflow emphasizes evidence/proctoring; confirm policy and UX during pilot."),
    ("4. Trust and compliance", "Append-only, tamper-evident audit trail", "Met", "Hash-chain verification and append-only controls exist; external anchoring is still needed for stronger assurance."),
    ("5. Multi-tenancy", "Tenant isolation enforced at DB level (e.g. RLS)", "Partly met", "RLS policies/role are added, but migration graph is ambiguous and no real PostgreSQL leak test was completed."),
    ("5. Multi-tenancy", "Hierarchical roles and staged rollout", "Met", "Role hierarchy, college/dept portals and rollout-readiness features exist."),
    ("5. Multi-tenancy", "Per-tenant config, rate limits and encryption keys", "Met", "Per-college rate limit/quota settings and derived per-college keys are implemented; validate key rotation/configuration."),
    ("5. Multi-tenancy", "Unified KPI reporting (six named KPIs)", "Met", "KPI definitions are centralized and reused by report/export paths."),
    ("6. Experience", "Central student and recruiter workspace, structured submissions", "Met", "Role portals, applications and structured workflow submissions are present."),
]


story = []
story.append(Spacer(1, 4 * mm))
story.append(p("CAMPUSPROOF IQ", "ReportTitle"))
story.append(p("Requirement coverage, implementation status and launch-readiness assessment", "Subtitle"))
story.append(p("Evidence-based re-audit against the supplied 41-row hackathon requirement coverage PDF", "BodySmall"))
story.append(Spacer(1, 2 * mm))
story.append(table([
    ["Review date", "Repository snapshot", "Input report snapshot", "Scope"],
    ["15 December 2026", "main | e6aa9f2 | 14 Dec 2026 commit", "11 Dec 2026 | mentor-portal-upgrade", "Static code, migrations, tests and docs; no live deployment audit"],
], [125, 225, 215, 220]))
story.append(Spacer(1, 3 * mm))
story.append(rich("<b>Executive finding</b><br/>CampusProof IQ has unusually broad placement workflow coverage: student profiling, evidence/skills, learning paths, eligibility, recruiter workflows, fairness, privacy workflows, reports and multiple role portals. The follow-up commit implements several items called out in the supplied report, but production readiness is held back by a broken/ambiguous migration graph, a likely minor-camera consent bypass, unvalidated PostgreSQL isolation, disabled MFA, and no commercial validation evidence."))
story.append(Spacer(1, 2 * mm))
story.append(Table([[
    kpi_card("91.5%", "Weighted requirement coverage"),
    kpi_card("82.9%", "Strict fully-met coverage"),
    kpi_card("34 / 7 / 0", "Met / partly met / not met"),
    kpi_card("6.0 / 10", "Launch readiness (judgment)"),
]], colWidths=[(PAGE[0] - 68) / 4] * 4, style=TableStyle([
    ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 4),
    ("RIGHTPADDING", (0, 0), (-1, -1), 4), ("TOPPADDING", (0, 0), (-1, -1), 0),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
])))
story.append(Spacer(1, 2 * mm))
story.append(p("Coverage by requirement area", "Subsection"))
story.append(section_chart())
story.append(status_chart())
story.append(rich("<b>Scoring:</b> Met = 1, Partly met = 0.5, Not met = 0. The score mirrors the supplied report's equal weighting across 41 items. It is a code-presence estimate, not a judge score or proof of end-to-end correctness. The revised status assignments keep the total at 34/7/0: some earlier gaps are implemented, while the new review found unresolved implementation/validation concerns in overlapping rows."))

story.append(PageBreak())
story.append(p("1. Essential requirements — student and admin dashboards", "Section"))
story.append(p("Statuses below are reassessed against the current main branch, not copied blindly from the December 11 audit.", "BodySmall"))
story.append(table([["Area", "Requirement", "Status", "Current evidence / qualification"]] + essential[:8], [72, 165, 64, 484]))
story.append(Spacer(1, 2 * mm))
story.append(p("Student dashboard: 8/8 met | weighted 100% | strict 100%", "Subsection"))
story.append(rich("Strong student-facing scope includes provenance-aware skill profiles, company-specific gaps, mock drives, learning tasks, eligibility/appeals and privacy controls. Residual concern: the minor camera restriction must be validated against the canonical date-of-birth record, not only a derived flag."))
story.append(Spacer(1, 4 * mm))
story.append(p("Admin requirements — first half", "Subsection"))
story.append(table([["Area", "Requirement", "Status", "Current evidence / qualification"]] + essential[8:14], [72, 165, 64, 484]))

story.append(PageBreak())
story.append(p("1. Essential requirements — admin dashboard (continued)", "Section"))
story.append(table([["Area", "Requirement", "Status", "Current evidence / qualification"]] + essential[14:], [72, 165, 64, 484]))
story.append(Spacer(1, 7 * mm))
story.append(p("Admin dashboard: 8/12 fully met | weighted 83.3% | strict 66.7%", "Subsection"))
story.append(rich("The three recently added capabilities—scheduled refresh of registered job-description sources, batch-level projection, and direct IMAP polling—are meaningful upgrades. They remain partial because the source catalog is manually curated, the forecast is not empirically calibrated, and mail polling creates proposals rather than completing a hands-off allocation."))
story.append(Spacer(1, 5 * mm))
story.append(p("Current-snapshot summary", "Subsection"))
story.append(table([
    ["Area", "Rows", "Met", "Partly", "Not met", "Weighted", "Strict"],
    ["Student dashboard", "8", "8", "0", "0", "100.0%", "100.0%"],
    ["Admin dashboard", "12", "8", "4", "0", "83.3%", "66.7%"],
    ["Essential requirements", "20", "16", "4", "0", "90.0%", "80.0%"],
    ["Business requirements", "21", "18", "3", "0", "92.9%", "85.7%"],
    ["Overall", "41", "34", "7", "0", "91.5%", "82.9%"],
], [155, 48, 48, 52, 55, 75, 65]))

story.append(PageBreak())
story.append(p("2. Business requirements — competency, gap bridging and hiring", "Section"))
story.append(table([["Section", "Requirement", "Status", "Current evidence / qualification"]] + business[:11], [118, 230, 64, 417]))
story.append(Spacer(1, 5 * mm))
story.append(p("3. Business requirements — trust, tenancy and experience", "Section"))
story.append(table([["Section", "Requirement", "Status", "Current evidence / qualification"]] + business[11:], [118, 230, 64, 417]))
story.append(Spacer(1, 4 * mm))
story.append(rich("<b>Business requirements:</b> 18/21 fully met (92.9% weighted; 85.7% strict). Partial rows are live industry-demand alignment, DPDP/parental safeguards (camera age gate needs a fix), and database-level tenant isolation (migration and PostgreSQL proof incomplete). Per-college quotas/rate limits and derived keys are now present in code, unlike the supplied December 11 audit."))

story.append(PageBreak())
story.append(p("4. Completed capabilities and unresolved work", "Section"))
story.append(p("Implemented product capabilities", "Subsection"))
story.append(table([
    ["Capability group", "What is present in the current repository"],
    ["Student experience", "Student dashboard/profile; evidence-linked skills and expiry; target-company gap analysis; generated ATS resume; mock-drive attempts/reports; learning tasks; eligibility and appeals; privacy and consent pages."],
    ["Placement operations", "Drive setup/scheduling, clash checks, application stages, bulk mail, recruiter discovery, question bank, eligibility policies, risk flags, cohort analytics, accreditation and exports."],
    ["Governance and trust", "Human-reviewed agent actions, reason-coded recommendations, fairness views, consent/erasure workflows, audit hash chain, role/college portals and integration/admin health views."],
    ["New coverage upgrades", "Alembic RLS policy/role source; batch forecast API; six-hour JD refresh loop and source registration; on-demand IMAP inbox polling; tenant rate-limit/quota settings and derived keys; minor camera eligibility flag; aptitude builder default of 30."],
    ["Beyond the requirement PDF", "Mentor and department portals; coding runner integration; proctored mock interview; browser telemetry/compatibility dashboard; college branding; support tickets; rollout-readiness and observability."],
], [142, 647]))
story.append(Spacer(1, 6 * mm))
story.append(p("Prioritized pending list (release gate first)", "Subsection"))
story.append(table([
    ["Priority", "Pending item", "Why it matters / acceptance test"],
    ["P0 — block release", "Repair migration history: both `0015_credentials_taxonomy.py` and `0015_requirement_coverage_gaps.py` declare revision `0015`; Alembic reports heads `0015` and `0028`.", "Create a single linear/merged revision chain, run `alembic upgrade head` on an empty PostgreSQL database and a copy of an existing deployment, and verify migration-head startup guard."],
    ["P0 — block release", "Correct minor-camera gate using one canonical age/guardian-consent computation.", "`/privacy/age` stores DOB while the profile flag reads `is_minor`/`consent_json.isMinor`; test that a DOB-only minor has cameraProctoringAllowed=false, is never asked for webcam permission, and becomes eligible only after verified guardian consent."],
    ["P1 — pilot gate", "Run real PostgreSQL tenant-isolation tests after migration repair.", "Exercise every tenant-scoped route, transaction, background task and database role across two colleges; prove cross-tenant reads/writes are denied and privileged access is deliberate."],
    ["P1 — pilot gate", "Resolve privileged-account MFA gap and credential recovery.", "README explicitly says sign-in is password-only. Implement and test enrollment, challenge, recovery and session revocation, or restrict sensitive pilot accounts with documented compensating controls."],
    ["P1 — pilot gate", "Make CI and regression suite green; run end-to-end browser checks.", "Current report run: frontend production build passed; backend suite did not complete successfully in this environment. Add/verify automated client build, backend, PostgreSQL and browser smoke jobs."],
    ["P1 — pilot gate", "Stage production operations and data governance.", "Verify secrets, backups/restore, migration rollback/forward plan, monitoring/alerts, incident response, retention, support ownership and live integration health."],
    ["P2 — product quality", "Calibrate batch forecasts and publish limitations.", "Backtest by institution/cohort/time split; measure calibration/error, define uncertainty method, compare against baseline, monitor drift and avoid presenting heuristic scores as probabilities."],
    ["P2 — product quality", "Strengthen job/email ingestion.", "Add controlled source onboarding, freshness/quality indicators, retries/deduplication, poll scheduling/webhook coverage and human review before slot confirmation."],
    ["P3 — commercialization", "Validate buyer, ROI, pricing and adoption before scaling.", "Secure design partners; measure placement-team time saved, student engagement, placement outcomes, renewal intent and willingness to pay."],
], [90, 245, 454]))
story.append(Spacer(1, 4 * mm))
story.append(rich("<b>Lower-priority carryovers:</b> No producer for the “Observed” skill state was confirmed in static search; resume upload/Drive import still exist (may be intentional); scheduled scans refresh registered sources rather than discovering the whole job market."))

story.append(PageBreak())
story.append(p("5. Production validation and launch assessment", "Section"))
story.append(p("Verification performed for this assessment", "Subsection"))
story.append(table([
    ["Check", "Result", "Interpretation"],
    ["Client production build: `npm run build --prefix client`", "PASS", "Next.js compilation, TypeScript validation and static generation completed."],
    ["Backend suite: `python -m pytest server/test -q`", "FAIL: 357 passed, 8 failed, 22 skipped, 65 errors", "The run required explicit server import-path setup. Failures included KPI, consent, SQLite schema, secret validation and tenant-isolation cases; many setup errors came from test fixtures importing app.db without set_rls_college_id. Triage in a reproducible environment before attributing each failure."],
    ["Alembic migration graph: `python -m alembic -c server\\alembic.ini heads`", "FAIL / BLOCKER", "Warning: revision 0015 is present more than once; reports two heads: 0015 and 0028."],
    ["PostgreSQL RLS / production deployment", "NOT RUN", "No live PostgreSQL instance or production deployment was available for this review."],
    ["Playwright E2E/browser matrix", "NOT RUN", "E2E test files and reporter are present; this review did not execute browsers."],
    ["Market/customer validation", "NO EVIDENCE IN REPOSITORY", "No paid pilot, renewal, conversion, retention, pricing or outcome data was supplied."],
], [220, 110, 459]))
story.append(Spacer(1, 6 * mm))
story.append(p("Readiness scorecard (judgment, 1–10)", "Subsection"))
story.append(table([
    ["Dimension", "Rating", "Reason"],
    ["Requirement breadth", "9.0", "Broad mapping and substantial implemented workflows; 7/41 rows remain partial."],
    ["Product capability depth", "8.0", "Multi-role product and end-to-end concepts, but some automation is proposal/manual and optional integrations affect behavior."],
    ["Engineering validation", "5.0", "Frontend build passes; backend run incomplete; no verified Postgres, migration-upgrade or browser E2E evidence."],
    ["Security / production readiness", "4.5", "Migration ambiguity and minor camera gate are blockers; MFA intentionally disabled; RLS is not validated on PostgreSQL."],
    ["Commercial validation", "2.0", "No customer traction/pricing/retention proof was provided; buyer and ROI are unvalidated."],
    ["Overall launch readiness", "6.0 / 10", "Good pilot candidate after P0 fixes; not ready for unrestricted production launch on code evidence alone."],
], [220, 90, 479]))
story.append(Spacer(1, 6 * mm))
story.append(p("Launch recommendation", "Subsection"))
story.append(rich("<b>Proceed with a limited, supervised pilot only after both P0 blockers are fixed and the PostgreSQL suite passes.</b> Use synthetic or consented minimum data, restrict administrator access, keep human review on placement-affecting actions, and instrument support/incident response. Do not use the batch forecast as a placement promise until calibrated against historical outcomes."))

story.append(PageBreak())
story.append(p("6. Market outlook, assumptions and final rating", "Section"))
story.append(p("Market success estimate (explicitly low-confidence)", "Subsection"))
story.append(rich("<b>Planning estimate: 25–40% likelihood of reaching repeatable paid adoption (for this report, at least three paying institutions within 24 months) if launched in the current state.</b> This is a subjective product-readiness estimate—not a statistically derived probability, market-size forecast, investment opinion or guarantee. The repository contains no user interviews, competitor analysis, sales funnel, willingness-to-pay study, pilot outcomes or retention data."))
story.append(Spacer(1, 4 * mm))
story.append(table([
    ["Upside factors", "Downside factors"],
    ["Broad, differentiated workflow spanning student readiness, placement operations and governance; evidence-aware skill model; multiple institutional roles; reporting; visible attention to privacy/fairness and human oversight.", "Migration graph prevents confident clean deployment; under-18 camera policy may fail; MFA is disabled; real PostgreSQL and full backend verification are absent; forecasts lack empirical calibration; external integrations need setup; institutional procurement/sales cycle and ROI are unproven."],
], [394, 395]))
story.append(Spacer(1, 6 * mm))
story.append(p("What could move the estimate", "Subsection"))
story.append(table([
    ["Increase adoption odds", "Reduce adoption odds"],
    ["Fix P0 items; pass clean upgrade and tenant-isolation tests; enforce privileged MFA; run a security/privacy review; launch with 2–3 colleges as design partners; prove measurable T&P time savings and student outcomes; provide onboarding/support and a clear per-college price.", "Launch broadly before migration repair; advertise unvalidated placement probabilities; rely on manual data entry without freshness cues; skip procurement/privacy review; leave integrations unreliable; fail to demonstrate measurable ROI or ongoing support."],
], [394, 395]))
story.append(Spacer(1, 7 * mm))
story.append(p("Final rating", "Subsection"))
story.append(rich("<font color='#18375B'><b>Project concept/product breadth: 8/10. Current launch readiness: 6/10. Commercial success outlook: 25–40% (low-confidence planning range).</b></font> The product is a strong feature-complete prototype and promising supervised-pilot candidate, but it should not be represented as production-ready until database migrations, tenant isolation, minor safeguards, privileged authentication and test evidence are resolved."))
story.append(Spacer(1, 5 * mm))
story.append(p("Method and limitations", "Subsection"))
story.append(rich("This review compares the supplied PDF's 20 essential items and 21 business items with the current repository snapshot (`main`, `e6aa9f2`). A row is “Met” only when relevant implementation was found; “Partly met” means a meaningful implementation exists but a stated behavior, validation or scope remains incomplete. Equal item weights are retained for comparability. No live app, database, external provider, end-user workflow, security test, workload test or customer interview was performed. The 91.5% figure is requirement coverage, not an overall quality, security or market score."))
story.append(Spacer(1, 3 * mm))
story.append(p("Primary code evidence: `README.md`; `server/app/routes/placement_ops_routes.py`; `server/app/services/jd_scanner.py`; `server/app/services/inbound_mail.py`; `server/migrations/versions/0015_requirement_coverage_gaps.py`; `server/app/routes/privacy_routes.py`; `server/app/fastpaths.py`; `server/app/auth.py`; `server/test/test_privacy_lifecycle.py`; and the migration/test configuration.", "BodySmall"))

doc = SimpleDocTemplate(
    str(OUT), pagesize=PAGE, leftMargin=26, rightMargin=26,
    topMargin=27, bottomMargin=38, title="CampusProof IQ Requirement Analysis and Launch Readiness",
    author="CampusProof IQ project review",
)
doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
print(OUT)
