"""Parser for GATE answer-key PDFs across modern (2016-2026), 2014, 2015 shift HTML/PDF, and 2011-2013 booklet-code formats."""

from __future__ import annotations

from dataclasses import dataclass
import re
from verified_scanned_keys import VERIFIED_KEY_TABLES

from typing import Any

import numpy as np
import pdfplumber
import pypdfium2 as pdfium

from verified_scanned_keys import VERIFIED_KEY_TABLES


@dataclass
class ParsedAnswerRow:
    number: int
    section: str
    q_type: str  # MCQ | MSQ | NAT
    marks: int
    answer: dict[str, Any]
    session: str = ""


def _normalize_section(raw_sec: str, paper: str) -> str:
    cleaned = re.sub(r"\s+", "", raw_sec or "").upper()
    if cleaned.startswith("GA"):
        return "GA"
    if cleaned.startswith("DA"):
        return "DA"
    if cleaned.startswith("CS"):
        return "CS"
    if cleaned.startswith("IT"):
        return "IT"
    return cleaned or paper.upper()


def parse_key_value(q_type: str, key_text: str) -> dict[str, Any]:
    """Parse Key/Range string into structured AnswerKey matching src/types/gate.ts."""
    raw = re.sub(r"\s+", " ", (key_text or "").strip())
    upper = raw.upper()

    if upper == "MTA" or re.search(r"\bMARKS?\s+TO\s+ALL\b", upper):
        return {"isMTA": True, "raw": "MTA"}

    qt = q_type.upper().strip()

    if qt == "MCQ":
        opts = [
            tok.strip().upper()
            for tok in re.split(r"\s+(?:OR|or)\s+|[/,;]", raw)
            if tok.strip().upper() in {"A", "B", "C", "D"}
        ]
        if not opts:
            opts = re.findall(r"\b([A-D])\b", upper)
        return {"isMTA": False, "raw": raw, "mcq": sorted(set(opts))}

    if qt == "MSQ":
        groups: list[list[str]] = []
        for group_str in re.split(r"\s+OR\s+", raw, flags=re.IGNORECASE):
            letters = sorted(
                {
                    ch.upper()
                    for ch in re.split(r"[,;\s]+", group_str.strip())
                    if ch.upper() in {"A", "B", "C", "D"}
                }
            )
            if letters:
                groups.append(letters)
        return {"isMTA": False, "raw": raw, "msq": groups}

    # NAT: "8.90 to 9.10", "-2.1 to -1.9", "13.0 : 13.0", "2 to 2 OR 4 to 4", "790 : 810 ; -810 : -790"
    ranges: list[dict[str, float]] = []
    for part in re.split(r"\s+(?:OR|or)\s+|;", raw):
        part_clean = part.strip()
        m = re.match(
            r"^(-?\d+(?:\.\d+)?)\s*(?:to|:|-|–)\s*(-?\d+(?:\.\d+)?)$",
            part_clean,
            flags=re.IGNORECASE,
        )
        if m:
            v1, v2 = float(m.group(1)), float(m.group(2))
            ranges.append({"min": min(v1, v2), "max": max(v1, v2)})
        else:
            nums = re.findall(r"-?\d+(?:\.\d+)?", part_clean)
            if len(nums) >= 2:
                v1, v2 = float(nums[0]), float(nums[1])
                ranges.append({"min": min(v1, v2), "max": max(v1, v2)})
            elif len(nums) == 1:
                v = float(nums[0])
                ranges.append({"min": v, "max": v})
    return {"isMTA": False, "raw": raw, "nat": ranges}


def _infer_type_from_key_text(key_str: str) -> str:
    clean = (key_str or "").strip().upper()
    if clean in {"A", "B", "C", "D"}:
        return "MCQ"
    if clean == "MTA" or re.search(r"\bMARKS?\s+TO\s+ALL\b", clean):
        return "MCQ"
    if re.match(r"^[A-D](?:\s+OR\s+[A-D])+$", clean):
        return "MCQ"
    if re.search(r"[;,]", clean) and all(t.strip() in {"A", "B", "C", "D"} for t in re.split(r"[;,\s]+", clean) if t.strip()):
        return "MSQ"
    return "NAT"


def _parse_standard_row_tokens(cells: list[str], paper: str) -> ParsedAnswerRow | None:
    """Interpret modern 5-col, 6-col, or 7-col GATE answer key rows."""
    cleaned = [re.sub(r"\s+", " ", c.replace("\n", " ")).strip() for c in cells if c and c.strip()]
    if not cleaned:
        return None
    if not re.match(r"^\d{1,3}$", cleaned[0]):
        return None

    q_num = int(cleaned[0])
    type_idx = next(
        (i for i, c in enumerate(cleaned[1:], start=1) if c.upper() in {"MCQ", "MSQ", "NAT"}),
        None,
    )
    if type_idx is None:
        return None

    q_type = cleaned[type_idx].upper()
    session = cleaned[1] if type_idx >= 2 else ""

    if type_idx + 2 >= len(cleaned):
        return None

    section = _normalize_section(cleaned[type_idx + 1], paper)
    rest = cleaned[type_idx + 2 :]
    if not rest:
        return None

    marks = 1
    key_parts: list[str] = []
    if len(rest) >= 3 and rest[-2] in {"1", "2"} and (
        rest[-1] in {"0", "1/3", "2/3"} or re.match(r"^\d+/\d+$", rest[-1])
    ):
        marks = int(rest[-2])
        key_parts = rest[:-2]
    elif len(rest) >= 2 and rest[-1] in {"1", "2"}:
        marks = int(rest[-1])
        key_parts = rest[:-1]
    else:
        key_parts = rest

    key_str = " ".join(key_parts).strip()
    if not key_str:
        return None

    return ParsedAnswerRow(
        number=q_num,
        section=section,
        q_type=q_type,
        marks=marks,
        answer=parse_key_value(q_type, key_str),
        session=session,
    )


def _parse_booklet_code_pdf(
    pdf: pdfplumber.PDF,
    paper: str,
    booklet_code: str = "A",
    page_range: tuple[int, int] | None = None,
) -> list[ParsedAnswerRow]:
    """Parse 2011/2012/2013 booklet-code key tables (Code A/B/C/D)."""
    code_idx = {"A": 2, "B": 3, "C": 4, "D": 5}.get(booklet_code.upper(), 2)
    rows: list[ParsedAnswerRow] = []
    start_p, end_p = page_range if page_range else (0, len(pdf.pages))

    for pi in range(start_p, min(end_p, len(pdf.pages))):
        page = pdf.pages[pi]
        for table in (page.extract_tables() or []):
            for raw_row in table:
                cells = [re.sub(r"\s+", " ", (c or "")).strip() for c in raw_row]
                if len(cells) < 6:
                    continue
                if cells[0].upper() not in {"EC", "EE", "CS", "IT", "GA", paper.upper()}:
                    continue
                if not re.match(r"^\d{1,3}$", cells[1]):
                    continue
                q_num = int(cells[1])
                raw_key = cells[code_idx]
                if not raw_key:
                    continue

                # 2011-2013 historical GATE: Q1-25 (1M), Q26-55 (2M), Q56-60 (1M GA), Q61-65 (2M GA)
                if q_num >= 56:
                    sec = "GA"
                    marks = 1 if q_num <= 60 else 2
                else:
                    sec = _normalize_section(cells[0], paper)
                    marks = 1 if q_num <= 25 else 2

                q_type = _infer_type_from_key_text(raw_key)
                rows.append(
                    ParsedAnswerRow(
                        number=q_num,
                        section=sec,
                        q_type=q_type,
                        marks=marks,
                        answer=parse_key_value(q_type, raw_key),
                    )
                )
    return rows


def _parse_2014_tables_pdf(
    pdf: pdfplumber.PDF,
    paper: str,
    page_range: tuple[int, int] | None = None,
) -> list[ParsedAnswerRow]:
    """Parse 2014 two-table-per-page format: [Section, Q. No., Key / Range, Marks]."""
    rows: list[ParsedAnswerRow] = []
    seen_order: list[tuple[str, int]] = []
    start_p, end_p = page_range if page_range else (0, len(pdf.pages))

    for pi in range(start_p, min(end_p, len(pdf.pages))):
        page = pdf.pages[pi]
        for table in (page.extract_tables() or []):
            for raw_row in table:
                cells = [re.sub(r"\s+", " ", (c or "")).strip() for c in raw_row]
                if len(cells) < 4:
                    continue
                sec_raw, qno_raw, key_raw, marks_raw = cells[0], cells[1], cells[2], cells[3]
                if sec_raw.upper() not in {"GA", "CS", "DA", "IT", "EC", "EE"}:
                    continue
                if not re.match(r"^\d{1,3}$", qno_raw):
                    continue
                q_num = int(qno_raw)
                sec = _normalize_section(sec_raw, paper)
                if (sec, q_num) in seen_order:
                    continue
                seen_order.append((sec, q_num))
                marks = int(marks_raw) if marks_raw in {"1", "2"} else (1 if (sec == "GA" and q_num <= 5) or (sec != "GA" and q_num <= 25) else 2)
                q_type = _infer_type_from_key_text(key_raw)
                rows.append(
                    ParsedAnswerRow(
                        number=q_num,
                        section=sec,
                        q_type=q_type,
                        marks=marks,
                        answer=parse_key_value(q_type, key_raw),
                    )
                )
    return rows


def _parse_2015_shift_response_pdf(
    pdf_path: str,
    pdf: pdfplumber.PDF,
    paper: str,
    page_range: tuple[int, int] | None = None,
) -> list[ParsedAnswerRow]:
    """Parse GATE 2015 response-style official key PDFs using green checkmark icon detection + Correct Answer text."""
    doc = pdfium.PdfDocument(pdf_path)
    events: list[tuple[int, float, str, Any]] = []
    scale = 150.0 / 72.0
    start_p, end_p = page_range if page_range else (0, len(pdf.pages))

    for pi in range(start_p, min(end_p, len(pdf.pages))):
        page = pdf.pages[pi]
        pil = doc[pi].render(scale=scale).to_pil().convert("RGB")
        arr = np.array(pil, dtype=np.int16)

        for line in page.extract_text_lines():
            txt = re.sub(r"\s+", " ", line["text"]).strip()
            mq = re.match(r"^Question Number\s*:\s*(\d{1,2})\s+Question Type\s*:\s*(MCQ|MSQ|NAT)", txt, flags=re.IGNORECASE)
            if mq:
                events.append((pi, float(line["top"]), "q_header", (int(mq.group(1)), mq.group(2).upper())))
                continue
            if txt.startswith("Correct Answer"):
                after = txt.split(":", 1)[1].strip() if ":" in txt else ""
                events.append((pi, float(line["top"]), "nat_label", after))
                continue
            # Standalone numeric line shortly after Correct Answer :
            if re.match(r"^-?\d+(?:\.\d+)?(?:\s*(?:to|:)\s*-?\d+(?:\.\d+)?)?$", txt, flags=re.IGNORECASE):
                if line["x0"] < 90 and float(line["top"]) > 4:
                    events.append((pi, float(line["top"]), "nat_value", txt))

        # Locate option strips (x0 ~ 10.0, height 15..25)
        for im in page.images:
            if abs(im["x0"] - 10.0) < 3.0 and 14.0 < (im["bottom"] - im["top"]) < 26.0:
                y0 = max(0, int(im["top"] * scale))
                y1 = min(arr.shape[0], int(im["bottom"] * scale))
                x0 = max(0, int(im["x0"] * scale))
                x1 = min(arr.shape[1], int(im["x1"] * scale))
                patch = arr[y0:y1, x0:x1]
                g_cnt = int(((patch[:, :, 1] - patch[:, :, 0] > 25) & (patch[:, :, 1] - patch[:, :, 2] > 15)).sum()) if patch.size else 0
                events.append((pi, float(im["top"]), "opt_strip", g_cnt > 80))

    events.sort(key=lambda e: (e[0], e[1]))

    rows: list[ParsedAnswerRow] = []
    cur_num: int | None = None
    cur_type: str | None = None
    opt_flags: list[bool] = []
    expecting_nat_val = False
    nat_val: str | None = None

    def flush() -> None:
        nonlocal cur_num, cur_type, opt_flags, expecting_nat_val, nat_val
        if cur_num is None or cur_type is None:
            return
        sec = "GA" if cur_num <= 10 else _normalize_section("", paper)
        marks = 1 if (1 <= cur_num <= 5 or 11 <= cur_num <= 35) else 2

        if cur_type == "MCQ":
            winners = [chr(ord("A") + i) for i, is_green in enumerate(opt_flags[:4]) if is_green]
            raw_key = " OR ".join(winners) if winners else ""
            ans = parse_key_value("MCQ", raw_key)
        else:
            raw_key = nat_val or ""
            ans = parse_key_value("NAT", raw_key)

        rows.append(
            ParsedAnswerRow(
                number=cur_num,
                section=sec,
                q_type=cur_type,
                marks=marks,
                answer=ans,
            )
        )
        cur_num = None
        cur_type = None
        opt_flags = []
        expecting_nat_val = False
        nat_val = None

    for _pi, _y, kind, payload in events:
        if kind == "q_header":
            flush()
            cur_num, cur_type = payload
            opt_flags = []
            expecting_nat_val = False
            nat_val = None
        elif cur_num is not None:
            if kind == "opt_strip" and cur_type in {"MCQ", "MSQ"}:
                opt_flags.append(bool(payload))
            elif kind == "nat_label" and cur_type == "NAT":
                if payload:
                    nat_val = payload
                    expecting_nat_val = False
                else:
                    expecting_nat_val = True
            elif kind == "nat_value" and expecting_nat_val and cur_type == "NAT":
                nat_val = str(payload)
                expecting_nat_val = False

    flush()
    return rows


def parse_answer_key_pdf(
    pdf_path: str,
    paper: str,
    booklet_code: str = "A",
    page_range: tuple[int, int] | None = None,
    key_mode: str = "auto",
    paper_id: str = "",
) -> list[ParsedAnswerRow]:
    """Extract all answer key rows from an official GATE answer key PDF (or verified table)."""
    if key_mode == "verified_rows" and paper_id in VERIFIED_KEY_TABLES:
        return [
            ParsedAnswerRow(
                number=num,
                section=_normalize_section(sec, paper),
                q_type=q_type,
                marks=marks,
                answer=parse_key_value(q_type, key_str),
            )
            for num, sec, q_type, marks, key_str in VERIFIED_KEY_TABLES[paper_id]
        ]

    with pdfplumber.open(pdf_path) as pdf:
        start_p, end_p = page_range if page_range else (0, len(pdf.pages))
        end_p = min(end_p, len(pdf.pages))
        slice_preview = "\n".join(
            (pdf.pages[pi].extract_text() or "")
            for pi in range(start_p, min(start_p + 3, end_p))
        )

        if key_mode == "2015_response" or (
            "Question Paper Name:" in slice_preview and ("Shift" in slice_preview or "Question Number :" in slice_preview)
        ):
            return _parse_2015_shift_response_pdf(pdf_path, pdf, paper, page_range=(start_p, end_p))

        if "Question Number :" in slice_preview and "Question Type :" in slice_preview:
            return _parse_2015_shift_response_pdf(pdf_path, pdf, paper, page_range=(start_p, end_p))

        first_page_txt = pdf.pages[start_p].extract_text() or ""

        if "Code : A" in first_page_txt or "ORS code A" in first_page_txt:
            return _parse_booklet_code_pdf(pdf, paper, booklet_code=booklet_code, page_range=(start_p, end_p))

        if (
            "SESSION ‐" in first_page_txt
            or "SESSION -" in first_page_txt
            or "Answer Keys for" in first_page_txt
            or ("Key / Range" in first_page_txt and "Q. No." in first_page_txt and "Type" not in first_page_txt)
        ):
            parsed_2014 = _parse_2014_tables_pdf(pdf, paper, page_range=(start_p, end_p))
            if len(parsed_2014) >= 60:
                return parsed_2014

        rows: list[ParsedAnswerRow] = []
        seen_signatures: set[tuple[str, int]] = set()

        for pi in range(start_p, end_p):
            page = pdf.pages[pi]
            tables = page.extract_tables() or []
            for table in tables:
                for raw_row in table:
                    if not raw_row:
                        continue
                    # Split multi-line concatenated cells (such as GATE 2020 P2 Q.29)
                    non_empty = [c or "" for c in raw_row if c and c.strip()]
                    if len(non_empty) == 1 and "\n" in non_empty[0]:
                        for subline in non_empty[0].splitlines():
                            m = re.match(
                                r"^\s*(\d{1,3})\s+(?:(\d+)\s+)?(MCQ|MSQ|NAT)\s+([A-Za-z0-9-]+)\s+(.+?)\s+(1|2)(?:\s+(?:0|1/3|2/3))?\s*$",
                                subline.strip(),
                                flags=re.IGNORECASE,
                            )
                            if m:
                                sec = _normalize_section(m.group(4), paper)
                                qn = int(m.group(1))
                                if (sec, qn) not in seen_signatures:
                                    seen_signatures.add((sec, qn))
                                    rows.append(
                                        ParsedAnswerRow(
                                            number=qn,
                                            session=m.group(2) or "",
                                            q_type=m.group(3).upper(),
                                            section=sec,
                                            answer=parse_key_value(m.group(3), m.group(5)),
                                            marks=int(m.group(6)),
                                        )
                                    )
                        continue

                    parsed = _parse_standard_row_tokens([c or "" for c in raw_row], paper)
                    if parsed is not None and (parsed.section, parsed.number) not in seen_signatures:
                        seen_signatures.add((parsed.section, parsed.number))
                        rows.append(parsed)

            # Fallback line-based scan for any missed rows on the page
            text = page.extract_text() or ""
            for line in text.splitlines():
                m = re.match(
                    r"^\s*(\d{1,3})\s+(?:(\d+)\s+)?(MCQ|MSQ|NAT)\s+([A-Za-z0-9-]+)\s+(.+?)\s+(1|2)(?:\s+(?:0|1/3|2/3))?\s*$",
                    line.strip(),
                    flags=re.IGNORECASE,
                )
                if m:
                    sec = _normalize_section(m.group(4), paper)
                    qn = int(m.group(1))
                    if (sec, qn) not in seen_signatures:
                        seen_signatures.add((sec, qn))
                        rows.append(
                            ParsedAnswerRow(
                                number=qn,
                                session=m.group(2) or "",
                                q_type=m.group(3).upper(),
                                section=sec,
                                answer=parse_key_value(m.group(3), m.group(5)),
                                marks=int(m.group(6)),
                            )
                        )

        return rows
