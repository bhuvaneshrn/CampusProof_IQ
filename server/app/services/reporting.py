"""Report documents: one report = a title, a subtitle (the filters it was built with) and sections of tables.

PDF uses reportlab (already a dependency). Excel output is a real .xlsx workbook (Office Open XML, one worksheet per
section) written with the standard library, so no spreadsheet package is needed on the server.
"""
import io
import re
import zipfile
from datetime import datetime, timezone
from typing import Any, Dict, List
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

Section = Dict[str, Any]          # {"title": str, "headers": [str], "rows": [[Any]], "note": optional str}


def _cell(v: Any) -> str:
    if v is None or v == "":
        return "—"
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, float):
        return f"{v:g}"
    if isinstance(v, (list, tuple)):
        return ", ".join(str(x) for x in v) or "—"
    return str(v)


def build_pdf(title: str, subtitle: str, sections: List[Section]) -> bytes:
    buf = io.BytesIO()
    wide = any(len(s["headers"]) > 7 for s in sections)
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4) if wide else A4, leftMargin=24, rightMargin=24, topMargin=28, bottomMargin=28,
                            title=title)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("T", parent=styles["Heading1"], fontSize=15, textColor=colors.HexColor("#17151B"))
    sub_st = ParagraphStyle("S", parent=styles["Normal"], fontSize=8.5, textColor=colors.HexColor("#6A6158"), spaceAfter=6)
    sec_st = ParagraphStyle("H", parent=styles["Heading3"], fontSize=10.5, textColor=colors.HexColor("#BF3B0B"), spaceBefore=10, spaceAfter=4)
    cell_st = ParagraphStyle("C", parent=styles["Normal"], fontSize=7.2, leading=8.6)
    head_st = ParagraphStyle("CH", parent=cell_st, textColor=colors.white, fontName="Helvetica-Bold")
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    story = [Paragraph(escape(title), title_st), Paragraph(escape(subtitle) + f"<br/>Generated {generated}", sub_st)]
    for s in sections:
        story.append(Paragraph(escape(s["title"]), sec_st))
        if s.get("note"):
            story.append(Paragraph(escape(s["note"]), sub_st))
        rows = s["rows"] or [["No records match the selected filters."] + [""] * (len(s["headers"]) - 1)]
        data = [[Paragraph(escape(str(h)), head_st) for h in s["headers"]]] + \
               [[Paragraph(escape(_cell(v)), cell_st) for v in r] for r in rows]
        t = Table(data, repeatRows=1)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#17151B")),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CFC4B2")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F6F2")]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        story.append(t)
        story.append(Spacer(1, 4))
    doc.build(story)
    return buf.getvalue()


# ----------------------------------------------------------------------------------------------------------------
# minimal .xlsx writer
# ----------------------------------------------------------------------------------------------------------------
def _col(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


_ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _xml_cell(ref: str, v: Any, style: int = 0) -> str:
    st = f' s="{style}"' if style else ""
    if isinstance(v, bool):
        return f'<c r="{ref}" t="inlineStr"{st}><is><t>{"Yes" if v else "No"}</t></is></c>'
    if isinstance(v, (int, float)):
        return f'<c r="{ref}"{st}><v>{v}</v></c>'
    text = _ILLEGAL.sub("", _cell(v) if v not in (None, "") else "")
    return f'<c r="{ref}" t="inlineStr"{st}><is><t xml:space="preserve">{escape(text)}</t></is></c>'


def _sheet_name(title: str, used: set) -> str:
    base = re.sub(r"[\[\]\*\?/\\:]", " ", title).strip()[:28] or "Sheet"
    name, n = base, 2
    while name.lower() in used:
        name = f"{base[:25]} {n}"
        n += 1
    used.add(name.lower())
    return name


def build_xlsx(title: str, subtitle: str, sections: List[Section]) -> bytes:
    used: set = set()
    sheets = []
    for s in sections or [{"title": "Report", "headers": ["Note"], "rows": []}]:
        rows_xml = []
        r = 1
        rows_xml.append(f'<row r="{r}">{_xml_cell("A1", title, 1)}</row>')
        r += 1
        rows_xml.append(f'<row r="{r}">{_xml_cell(f"A{r}", subtitle)}</row>')
        r += 2
        rows_xml.append(f'<row r="{r}">' + "".join(_xml_cell(f"{_col(i)}{r}", h, 2) for i, h in enumerate(s["headers"])) + "</row>")
        header_row = r
        for row in s["rows"]:
            r += 1
            rows_xml.append(f'<row r="{r}">' + "".join(_xml_cell(f"{_col(i)}{r}", v) for i, v in enumerate(row)) + "</row>")
        if not s["rows"]:
            r += 1
            rows_xml.append(f'<row r="{r}">{_xml_cell(f"A{r}", "No records match the selected filters.")}</row>')
        widths = "".join(f'<col min="{i + 1}" max="{i + 1}" width="{min(48, max(10, len(str(h)) + 4))}" customWidth="1"/>'
                         for i, h in enumerate(s["headers"]))
        last = _col(max(0, len(s["headers"]) - 1))
        sheet = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                 '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                 f'<sheetViews><sheetView workbookViewId="0"><pane ySplit="{header_row}" topLeftCell="A{header_row + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
                 f'<cols>{widths}</cols><sheetData>{"".join(rows_xml)}</sheetData>'
                 + (f'<autoFilter ref="A{header_row}:{last}{max(header_row, r)}"/>' if s["rows"] else "")
                 + '</worksheet>')
        sheets.append((_sheet_name(s["title"], used), sheet))

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                   + "".join(f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                             for i in range(len(sheets)))
                   + '</Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                   '</Relationships>')
        z.writestr("xl/workbook.xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                   + "".join(f'<sheet name="{escape(n)}" sheetId="{i + 1}" r:id="rId{i + 1}"/>' for i, (n, _) in enumerate(sheets))
                   + '</sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>'
                             for i in range(len(sheets)))
                   + f'<Relationship Id="rId{len(sheets) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                   '</Relationships>')
        z.writestr("xl/styles.xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<fonts count="3"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="13"/><name val="Calibri"/></font>'
                   '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
                   '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
                   '<fill><patternFill patternType="solid"><fgColor rgb="FF17151B"/><bgColor indexed="64"/></patternFill></fill></fills>'
                   '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
                   '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                   '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
                   '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
                   '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>'
                   '</styleSheet>')
        for i, (_, xml) in enumerate(sheets):
            z.writestr(f"xl/worksheets/sheet{i + 1}.xml", xml)
    return out.getvalue()


XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
