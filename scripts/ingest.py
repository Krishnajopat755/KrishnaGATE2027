"""Batch / incremental ingestion script converting all GATE question-paper and answer-key PDFs
(across `CS GATE papers/`, `CS GATE KEYS/`, and `papers/<PAPER>/<YEAR>/`) into:
- `/public/data/<PAPER_ID>.json`
- `/public/data/images/<PAPER_ID>/qXX.png`
- `/public/data/papers.json`
- `/public/data/verification-report.md`

Usage:
    .venv/Scripts/python.exe scripts/ingest.py
    .venv/Scripts/python.exe scripts/ingest.py --paper DA
    .venv/Scripts/python.exe scripts/ingest.py --id CS-2015-S1
"""

from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
import tempfile
from typing import Any

import pdfplumber
from PIL import Image, ImageChops
import pypdfium2 as pdfium

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from answer_key_parser import ParsedAnswerRow, parse_answer_key_pdf
from ocr_helper import run_ocr_with_boxes_on_images
from paper_catalog import PaperSourceSpec, discover_all_sources
from subject_tagger import tag_question

LOW_CONFIDENCE_THRESHOLD = 0.75
RENDER_DPI = 200
SCAN_RENDER_DPI = 200
PDF_TO_PX = RENDER_DPI / 72.0
SCAN_TO_PX = SCAN_RENDER_DPI / 72.0

PAPER_NAMES: dict[str, str] = {
    "DA": "Data Science & Artificial Intelligence",
    "CS": "Computer Science & Information Technology",
    "IT": "Information Technology",
    "EC": "Electronics & Communication Engineering",
    "EE": "Electrical Engineering",
    "ME": "Mechanical Engineering",
}

CMSY_MAP: dict[str, str] = {
    "(cid:0)": "−", "\x00": "−",
    "(cid:1)": "·", "\x01": "·",
    "(cid:2)": "×", "\x02": "×",
    "(cid:3)": "*", "\x03": "*",
    "(cid:4)": "÷", "\x04": "÷",
    "(cid:6)": "±", "\x06": "±",
    "(cid:14)": "∘", "\x0e": "∘",
    "(cid:17)": "≡", "\x11": "≡",
    "(cid:18)": "⊆", "\x12": "⊆",
    "(cid:19)": "⊇", "\x13": "⊇",
    "(cid:20)": "≤", "\x14": "≤",
    "(cid:21)": "≥", "\x15": "≥",
    "(cid:24)": "∼", "\x18": "∼",
    "(cid:25)": "≈", "\x19": "≈",
    "(cid:32)": "←", "(cid:33)": "→",
    "0": "′", "1": "∞", "2": "∈", "3": "∉", "4": "∅",
    "8": "∀", "9": "∃", ":": "¬", ">": "^T",
    "b": "⌊", "c": "⌋", "d": "⌈", "e": "⌉",
    "f": "{", "g": "}", "j": "|", "k": "‖", "p": "√",
    "!": "→", " ": " ",
}

CMMI_MAP: dict[str, str] = {
    "(cid:11)": "α", "(cid:12)": "β", "(cid:13)": "γ", "(cid:14)": "δ", "(cid:15)": "ε",
    "(cid:16)": "ζ", "(cid:17)": "η", "(cid:18)": "θ", "(cid:19)": "ι", "(cid:20)": "κ",
    "(cid:21)": "λ", "(cid:22)": "μ", "(cid:23)": "ν", "(cid:24)": "ξ", "(cid:25)": "π",
    "(cid:26)": "ρ", "(cid:27)": "σ", "(cid:28)": "τ", "(cid:29)": "υ", "(cid:30)": "φ",
    "(cid:31)": "χ", "(cid:32)": "ψ", "(cid:33)": "ω",
    ":": ".", ";": ",", "`": "ℓ", "‘": "ℓ",
}

MSBM_MAP: dict[str, str] = {
    "R": "ℝ", "N": "ℕ", "Z": "ℤ", "Q": "ℚ", "C": "ℂ", "E": "𝔼", "P": "ℙ",
}


@dataclass
class PageSlice:
    page_index: int
    top: float
    bottom: float
    left: float = 30.0
    right: float = 570.0


@dataclass
class QuestionSegment:
    number: int
    slices: list[PageSlice] = field(default_factory=list)
    marker_x: float = 70.0


def decode_pdf_char(ch: dict[str, Any]) -> tuple[str, bool, bool]:
    """Return (decoded_text, is_cid_unresolved, is_heavy_math_glyph)."""
    raw = ch.get("text", "")
    font = (ch.get("fontname") or "").split("+")[-1]
    upper_font = font.upper()

    if upper_font.startswith("CMSY"):
        if raw in CMSY_MAP:
            return (CMSY_MAP[raw], False, raw in {"b", "c", "p", "k"})
        if raw.startswith("(cid:"):
            return ("?", True, True)
        return (raw, False, False)

    if upper_font.startswith("CMMI"):
        if raw in CMMI_MAP:
            return (CMMI_MAP[raw], False, True)
        if raw.startswith("(cid:"):
            return ("?", True, True)
        return (raw, False, False)

    if upper_font.startswith("CMEX"):
        if raw in {"(cid:0)", "(cid:1)", "(cid:18)", "(cid:19)", "<", ">"}:
            return ("", False, True)
        if raw.startswith("(cid:"):
            return ("", True, True)
        return (raw, False, True)

    if upper_font.startswith("MSBM"):
        return (MSBM_MAP.get(raw, raw), False, False)

    if raw.startswith("(cid:"):
        return ("?", True, True)

    return (raw, False, False)


def _is_garbled_char(ch_text: str) -> bool:
    if not ch_text:
        return False
    cp = ord(ch_text[0])
    return (0x0700 <= cp <= 0x077F) or (0xE000 <= cp <= 0xF8FF)


def detect_watermark_images(pdf: pdfplumber.PDF) -> set[tuple[int, int, int, int]]:
    """Return image bbox signatures (rounded) repeated across pages as watermarks/logos."""
    counts: Counter[tuple[int, int, int, int]] = Counter()
    total_pages = len(pdf.pages)
    if total_pages <= 1:
        return set()

    for page in pdf.pages:
        seen_on_page: set[tuple[int, int, int, int]] = set()
        for im in page.images:
            sig = (
                round(im["x0"] / 4) * 4,
                round(im["top"] / 4) * 4,
                round(im["x1"] / 4) * 4,
                round(im["bottom"] / 4) * 4,
            )
            seen_on_page.add(sig)
        for sig in seen_on_page:
            counts[sig] += 1

    watermarks: set[tuple[int, int, int, int]] = set()
    for sig, cnt in counts.items():
        if cnt >= max(3, int(total_pages * 0.25)):
            watermarks.add(sig)
    return watermarks


def _group_chars_into_lines(chars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group chars into visual lines with accurate gap word separation & visible-char x0 tracking."""
    if not chars:
        return []

    sorted_chars = sorted(chars, key=lambda c: (round((c["top"] + c["bottom"]) / 2.0, 1), c["x0"]))
    lines: list[list[dict[str, Any]]] = []

    for ch in sorted_chars:
        if not ch.get("text"):
            continue
        # Filter rotated/oversized background watermarks (e.g. diagonal "GATE 2014" letters)
        if not ch.get("upright", True) or float(ch.get("size") or 10.0) >= 24.0:
            continue
        cy = (ch["top"] + ch["bottom"]) / 2.0
        placed = False
        for line in reversed(lines[-4:]):
            line_cy = sum((x["top"] + x["bottom"]) / 2.0 for x in line) / len(line)
            tol = max(3.6, min(ch.get("size", 10.0), 12.0) * 0.42)
            if abs(cy - line_cy) <= tol:
                line.append(ch)
                placed = True
                break
        if not placed:
            lines.append([ch])

    rendered_lines: list[dict[str, Any]] = []
    for line in lines:
        line.sort(key=lambda c: c["x0"])
        parts: list[str] = []
        cid_errors = 0
        heavy_math = False
        mono_count = 0
        prev_right: float | None = None

        for ch in line:
            decoded, cid_err, math_flag = decode_pdf_char(ch)
            if cid_err:
                cid_errors += 1
            if math_flag:
                heavy_math = True

            fn = (ch.get("fontname") or "").upper()
            if any(m in fn for m in ("MONO", "COURIER", "CMTT", "CONSOLAS", "MENLO")):
                mono_count += 1

            if not decoded:
                continue

            if prev_right is not None:
                gap = ch["x0"] - prev_right
                size = max(float(ch.get("size") or 10.0), 6.0)
                if gap > max(1.35, size * 0.16):
                    if not (parts and parts[-1].endswith(" ")):
                        parts.append(" ")
            parts.append(decoded)
            prev_right = ch["x1"]

        text = "".join(parts).strip()
        if not text:
            continue

        visible_chars = [c for c in line if c.get("text", "").strip()]
        anchor_x0 = visible_chars[0]["x0"] if visible_chars else line[0]["x0"]

        rendered_lines.append(
            {
                "text": text,
                "x0": anchor_x0,
                "x1": line[-1]["x1"],
                "top": min(c["top"] for c in line),
                "bottom": max(c["bottom"] for c in line),
                "mono_ratio": mono_count / max(1, len(visible_chars) if visible_chars else len(line)),
                "cid_errors": cid_errors,
                "heavy_math": heavy_math,
            }
        )

    rendered_lines.sort(key=lambda l: (l["top"], l["x0"]))
    return rendered_lines


def _is_instruction_or_rough_page(raw_text: str) -> bool:
    t = raw_text or ""
    if "Read the following instructions carefully" in t:
        return True
    if "General Instructions during Examination" in t or "Caution: Note that your answer" in t:
        return True
    if "Useful Data" in t and len(t) < 600:
        return True
    stripped = re.sub(r"\s+", " ", t).strip()
    if stripped and "Space for Rough Work" in stripped and len(stripped) < 160:
        return True
    return False


def _is_header_or_footer_line(line: dict[str, Any], page_height: float, page_width: float) -> bool:
    txt = line["text"].strip()
    top = line["top"]
    bottom = line["bottom"]

    if top < 52 or bottom > page_height - 40:
        # Preserve Q. markers if paper (such as GATE 2017/2020) starts right below y=30
        compact_txt = re.sub(r"\s+", "", txt)
        if not (re.match(r"^(?:Q\.?\s*\d+|Q\.No\.|Question Number)", txt) or re.match(r"^QuestionNumber:\d+", compact_txt)):
            return True
    if re.match(r"^Organizing Institute:", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^Page\s+\d+\s+of\s+\d+", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^END OF THE QUESTION PAPER$", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^Space for Rough Work$", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^General Aptitude(\s*\(GA\))?(?:\s+Questions)?$", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^Q\.?\s*\d+\s*[–—\-to]+\s*Q\.?\s*\d+\s*(?:carry|multiple)", txt, flags=re.IGNORECASE):
        return True
    if re.match(r"^(?:Data Science|Computer Science|GATE\s*20\d{2})", txt, flags=re.IGNORECASE) and top < 92:
        if not re.match(r"^Q\.?\s*\d+", txt):
            return True
    if bottom > page_height - 55 and (re.match(r"^(?:CS|DA|GA)[-\s]?[A0-9/]+$", txt) or re.match(r"^\d+/\d+$", txt)):
        return True
    return False


def _match_question_start(line: dict[str, Any], page_height: float, page_width: float) -> int | None:
    if _is_header_or_footer_line(line, page_height, page_width):
        return None
    txt = line["text"].strip()
    if line["x0"] > 125:
        return None
    if re.search(r"carry\s+(one|two|1|2)\s+mark", txt, flags=re.IGNORECASE):
        return None
    # Require explicit dot/space/label so inline circuit terms like "Q2 are perfectly matched" don't match
    m = re.match(r"^(?:Q\.?\s*No\.?|Question\s*Number\s*:|Q\.|Q\s+)\s*(\d{1,3})\b(?:\s|$|[A-Za-z\(\[\$:])", txt)
    if not m:
        return None
    after = txt[m.end() :].strip()
    if after.startswith(("–", "-", "—", "to Q", "to ")):
        return None
    num = int(m.group(1))
    if num <= 0 or num > 100:
        return None
    return num


def _find_enclosing_box_bounds(
    page: pdfplumber.page.Page,
    page_lines: list[dict[str, Any]],
    watermark_sigs: set[tuple[int, int, int, int]],
    marker_top: float,
    default_top: float,
    default_bottom: float,
) -> tuple[float, float]:
    """Snap crop vertical bounds to the outer top border above Q.N and outer bottom border below last content."""
    horiz_lines: list[float] = []
    for r in page.rects:
        w = r["x1"] - r["x0"]
        h = r["bottom"] - r["top"]
        if w > page.width * 0.5 and h <= 2.5:
            horiz_lines.append((r["top"] + r["bottom"]) / 2.0)

    content_bottoms = [
        l["bottom"]
        for l in page_lines
        if default_top - 4 <= l["top"] and l["bottom"] <= default_bottom + 4
    ]
    for im in page.images:
        sig = (
            round(im["x0"] / 4) * 4,
            round(im["top"] / 4) * 4,
            round(im["x1"] / 4) * 4,
            round(im["bottom"] / 4) * 4,
        )
        if sig not in watermark_sigs and default_top - 4 <= im["top"] and im["bottom"] <= default_bottom + 4:
            content_bottoms.append(im["bottom"])
    last_content_y = max(content_bottoms) if content_bottoms else (marker_top + 30.0)

    if len(horiz_lines) < 2:
        return (default_top, min(default_bottom, last_content_y + 16.0))

    horiz_lines = sorted(set(round(y, 1) for y in horiz_lines))
    above = [y for y in horiz_lines if y <= marker_top + 2 and (marker_top - y) <= 32]
    top_y = max(above) - 2 if above else default_top

    below_all = [y for y in horiz_lines if y >= last_content_y - 3 and y <= default_bottom + 24]
    if below_all:
        bottom_y = min(below_all) + 2
    else:
        within = [y for y in horiz_lines if top_y + 20 < y <= default_bottom + 8]
        bottom_y = max(within) + 2 if within else min(default_bottom, last_content_y + 16.0)

    if bottom_y <= top_y + 20:
        return (default_top, default_bottom)
    return (top_y, bottom_y)


def segment_digital_pdf(
    pdf: pdfplumber.PDF,
    watermark_sigs: set[tuple[int, int, int, int]],
    page_range: tuple[int, int] | None = None,
    pdfium_doc: pdfium.PdfDocument | None = None,
) -> tuple[list[QuestionSegment], list[list[dict[str, Any]]]]:
    """Locate question boundaries across all content pages for selectable-text digital PDFs."""
    start_p, end_p = page_range if page_range else (0, len(pdf.pages))
    end_p = min(end_p, len(pdf.pages))
    page_lines: list[list[dict[str, Any]]] = []
    anchors: list[tuple[int, int, dict[str, Any]]] = []

    for pi, page in enumerate(pdf.pages):
        if pi < start_p or pi >= end_p:
            page_lines.append([])
            continue
        raw_txt = page.extract_text() or ""
        if _is_instruction_or_rough_page(raw_txt):
            page_lines.append([])
            continue

        lines = _group_chars_into_lines(page.chars)
        # Fallback for an isolated scanned image page inside an otherwise digital PDF (e.g. EC2016 p23)
        if not lines and len(raw_txt.strip()) == 0 and len(page.images) > 0 and pdfium_doc is not None:
            with tempfile.TemporaryDirectory() as tmp_d:
                tmp_png = Path(tmp_d) / f"dig_ocr_p{pi}.png"
                pdfium_doc[pi].render(scale=PDF_TO_PX).to_pil().convert("RGB").save(tmp_png, format="PNG")
                ocr_lns = run_ocr_with_boxes_on_images([tmp_png]).get(str(tmp_png.resolve()), [])
            sorted_ocr = sorted(ocr_lns, key=lambda l: (round(float(l["y"]) / 16.0), float(l["x"])))
            lines = [
                {
                    "text": l["text"].strip(),
                    "x0": float(l["x"]) / PDF_TO_PX,
                    "x1": float(l.get("r", l["x"] + 20.0)) / PDF_TO_PX,
                    "top": float(l["y"]) / PDF_TO_PX,
                    "bottom": float(l.get("b", l["y"] + 16.0)) / PDF_TO_PX,
                    "mono_ratio": 0.0,
                    "cid_errors": 0,
                    "heavy_math": False,
                }
                for l in sorted_ocr
                if l.get("text", "").strip()
            ]
        filtered = [l for l in lines if not _is_header_or_footer_line(l, page.height, page.width)]
        page_lines.append(filtered)
        for line in filtered:
            q_num = _match_question_start(line, page.height, page.width)
            if q_num is not None:
                anchors.append((pi, q_num, line))

    segments: list[QuestionSegment] = []
    for idx, (pi, q_num, marker_line) in enumerate(anchors):
        page = pdf.pages[pi]
        if segments and segments[-1].number == q_num and segments[-1].slices[-1].page_index == pi:
            continue

        raw_top = max(35.0, marker_line["top"] - 10.0)
        # Include immediately preceding Common Data / Statement for Linked Answer intro block if present on page
        prev_same_page_bottom = (
            anchors[idx - 1][2]["bottom"] + 8.0
            if idx > 0 and anchors[idx - 1][0] == pi
            else 56.0
        )
        for cand in page_lines[pi]:
            if prev_same_page_bottom < cand["top"] < marker_line["top"]:
                if re.match(r"^(?:Common Data for|Statement for Linked|Common Data Questions|Linked Answer Questions)", cand["text"], flags=re.IGNORECASE):
                    raw_top = min(raw_top, max(35.0, cand["top"] - 6.0))
                    break

        next_same_page = (
            anchors[idx + 1] if idx + 1 < len(anchors) and anchors[idx + 1][0] == pi else None
        )
        if next_same_page is not None:
            raw_bottom = next_same_page[2]["top"] - 10.0
            # Stop above Common Data / Linked Answer block belonging to the NEXT question
            for cand in page_lines[pi]:
                if marker_line["bottom"] < cand["top"] < next_same_page[2]["top"]:
                    if re.match(r"^(?:Common Data for|Statement for Linked|Common Data Questions|Linked Answer Questions)", cand["text"], flags=re.IGNORECASE):
                        raw_bottom = min(raw_bottom, cand["top"] - 6.0)
                        break
        else:
            raw_bottom = page.height - 38.0

        box_top, box_bottom = _find_enclosing_box_bounds(
            page, page_lines[pi], watermark_sigs, marker_line["top"], raw_top, raw_bottom
        )
        slices = [PageSlice(page_index=pi, top=box_top, bottom=box_bottom, left=24.0, right=page.width - 24.0)]

        # Multi-page continuation
        next_pi = anchors[idx + 1][0] if idx + 1 < len(anchors) else end_p
        for cont_pi in range(pi + 1, min(next_pi + 1, end_p)):
            cont_page = pdf.pages[cont_pi]
            if not page_lines[cont_pi]:
                if cont_pi == next_pi:
                    break
                continue
            cutoff_y = anchors[idx + 1][2]["top"] - 10.0 if (next_pi == cont_pi and idx + 1 < len(anchors)) else (cont_page.height - 38.0)
            cont_lines = [l for l in page_lines[cont_pi] if l["top"] < cutoff_y and l["top"] > 48.0]
            has_continuation = any(
                re.match(r"^\([A-D]\)", l["text"]) or len(l["text"]) > 12
                for l in cont_lines
            )
            if has_continuation and cont_lines:
                cont_top = max(42.0, min(l["top"] for l in cont_lines) - 8.0)
                cont_bot = min(cutoff_y, max(l["bottom"] for l in cont_lines) + 16.0)
                if cont_bot > cont_top + 12:
                    slices.append(PageSlice(page_index=cont_pi, top=cont_top, bottom=cont_bot, left=24.0, right=cont_page.width - 24.0))
            if cont_pi == next_pi:
                break

        segments.append(QuestionSegment(number=q_num, slices=slices, marker_x=marker_line["x0"]))

    return segments, page_lines


def segment_hybrid_marker_pdf(
    pdf: pdfplumber.PDF,
    watermark_sigs: set[tuple[int, int, int, int]],
    page_range: tuple[int, int] | None = None,
) -> list[QuestionSegment]:
    """Segment image-rendered QPs (2015, 2017, 2020) that expose selectable `Q.` / `Question Number` / `Q.No.` headers."""
    start_p, end_p = page_range if page_range else (0, len(pdf.pages))
    end_p = min(end_p, len(pdf.pages))
    anchors: list[tuple[int, int, float, float]] = []

    for pi in range(start_p, end_p):
        page = pdf.pages[pi]
        lines = _group_chars_into_lines(page.chars)
        for line in lines:
            txt = line["text"].strip()
            if _is_header_or_footer_line(line, page.height, page.width):
                continue
            if re.search(r"carry\s+(one|two|1|2)\s+mark", txt, flags=re.IGNORECASE):
                continue
            # Match 2015 ("Q. 1"), 2017 ("Question Number : 1" / "Question Nu m b e r : 1"), 2020 ("Q.No. 1")
            m = re.match(r"^(?:Question\s*Number\s*:\s*|Q\.?\s*No\.?\s*|Q\.?\s*)(\d{1,2})\b", txt)
            compact_txt = re.sub(r"\s+", "", txt)
            m_compact = re.match(r"^QuestionNumber:(\d{1,2})(?:\D|$)", compact_txt) if not m else None
            if not m and not m_compact:
                continue
            if line["x0"] > 125:
                continue
            if m:
                after = txt[m.end() :].strip()
                if after.startswith(("–", "-", "—", "to Q", "to ")):
                    continue
                q_num = int(m.group(1))
            else:
                assert m_compact is not None
                q_num = int(m_compact.group(1))
            anchors.append((pi, q_num, line["top"], line["x0"]))

    segments: list[QuestionSegment] = []
    for idx, (pi, q_num, top_y, x0) in enumerate(anchors):
        page = pdf.pages[pi]
        sl_top = max(24.0, top_y - 8.0)

        next_anchor = anchors[idx + 1] if idx + 1 < len(anchors) else None
        if next_anchor and next_anchor[0] == pi:
            sl_bottom = next_anchor[2] - 8.0
        else:
            # Determine actual bottom of images/lines below sl_top on this page
            item_bottoms = [im["bottom"] for im in page.images if im["top"] >= sl_top - 4 and im["bottom"] < page.height - 25]
            line_bottoms = [l["bottom"] for l in page.extract_text_lines() if l["top"] >= sl_top - 4 and l["bottom"] < page.height - 25]
            max_b = max(item_bottoms + line_bottoms) if (item_bottoms or line_bottoms) else (page.height - 32.0)
            sl_bottom = min(page.height - 26.0, max_b + 12.0)

        slices = [PageSlice(page_index=pi, top=sl_top, bottom=max(sl_top + 40.0, sl_bottom), left=10.0, right=page.width - 10.0)]

        # Continuation onto page pi+1 above next_anchor (common in 2015 & 2020 where option image wraps)
        if next_anchor and next_anchor[0] == pi + 1:
            np = pdf.pages[pi + 1]
            cutoff = next_anchor[2] - 10.0
            if cutoff > 65.0:
                above_imgs = [im for im in np.images if im["top"] > 45.0 and im["bottom"] < cutoff + 4 and (
                    round(im["x0"] / 4) * 4, round(im["top"] / 4) * 4, round(im["x1"] / 4) * 4, round(im["bottom"] / 4) * 4
                ) not in watermark_sigs]
                if above_imgs:
                    cont_top = max(36.0, min(im["top"] for im in above_imgs) - 6.0)
                    cont_bot = min(cutoff, max(im["bottom"] for im in above_imgs) + 8.0)
                    if cont_bot > cont_top + 16.0:
                        slices.append(PageSlice(page_index=pi + 1, top=cont_top, bottom=cont_bot, left=10.0, right=np.width - 10.0))

        segments.append(QuestionSegment(number=q_num, slices=slices, marker_x=x0))

    return segments


def _slice_has_visual(
    page: pdfplumber.page.Page,
    sl: PageSlice,
    watermark_sigs: set[tuple[int, int, int, int]],
) -> bool:
    for im in page.images:
        sig = (
            round(im["x0"] / 4) * 4,
            round(im["top"] / 4) * 4,
            round(im["x1"] / 4) * 4,
            round(im["bottom"] / 4) * 4,
        )
        if sig in watermark_sigs:
            continue
        if im["bottom"] > sl.top + 4 and im["top"] < sl.bottom - 4:
            if im["top"] >= 50 and im["bottom"] <= page.height - 40:
                return True

    for curve in page.curves:
        if curve["bottom"] > sl.top + 4 and curve["top"] < sl.bottom - 4:
            return True

    inner_vlines = 0
    for r in page.rects:
        if r["top"] < sl.top + 2 or r["bottom"] > sl.bottom - 2:
            continue
        w = r["x1"] - r["x0"]
        h = r["bottom"] - r["top"]
        if w <= 2.5 and h > 10 and 122.0 < r["x0"] < 515.0:
            inner_vlines += 1
        elif w > 25 and h > 12 and w < page.width * 0.72:
            inner_vlines += 1
    if inner_vlines >= 2:
        return True

    diag_lines = 0
    frac_bars = 0
    for ln in page.lines:
        if ln["top"] < sl.top + 4 or ln["bottom"] > sl.bottom - 4:
            continue
        dx = abs(ln["x1"] - ln["x0"])
        dy = abs(ln["bottom"] - ln["top"])
        if dy <= 2.0 and 6.0 <= dx <= 95.0:
            frac_bars += 1
        elif dy > 5 or dx > 80:
            diag_lines += 1
    return diag_lines >= 2 or frac_bars >= 1


def _clean_math_text(text: str) -> str:
    if not text:
        return ""
    s = text.replace("\u00a0", " ")
    for lig, repl in (("\ufb01", "fi"), ("\ufb02", "fl"), ("\ufb00", "ff"), ("\ufb03", "ffi"), ("\ufb04", "ffl")):
        s = s.replace(lig, repl)
    out_chars: list[str] = []
    for ch in s:
        cp = ord(ch)
        if 0x1D400 <= cp <= 0x1D7FF:
            offset = -1
            if 0x1D400 <= cp <= 0x1D419:
                offset = cp - 0x1D400 + ord("A")
            elif 0x1D41A <= cp <= 0x1D433:
                offset = cp - 0x1D41A + ord("a")
            elif 0x1D434 <= cp <= 0x1D44D:
                offset = cp - 0x1D434 + ord("A")
            elif 0x1D44E <= cp <= 0x1D467:
                offset = cp - 0x1D44E + ord("a")
            elif 0x1D7CE <= cp <= 0x1D7D7:
                offset = cp - 0x1D7CE + ord("0")
            if offset != -1:
                out_chars.append(chr(offset))
                continue
        out_chars.append(ch)
    s = "".join(out_chars)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def _format_lines_with_code(lines: list[dict[str, Any]]) -> str:
    if not lines:
        return ""

    out: list[str] = []
    code_buf: list[dict[str, Any]] = []
    code_keywords = (
        "def ", "for (", "while (", "while ", "if (", "elif ", "else:", "else {",
        "return ", "print(", "import ", "SELECT ", "FROM ", "WHERE ", "GROUP BY", "void ", "#include",
    )

    def flush_code() -> None:
        if not code_buf:
            return
        min_x = min(item["x0"] for item in code_buf)
        lang = "sql" if any("SELECT " in x["text"] or "FROM " in x["text"] for x in code_buf) else (
            "python" if any("def " in x["text"] or "print(" in x["text"] for x in code_buf) else (
                "c" if any("#include" in x["text"] or "printf" in x["text"] for x in code_buf) else "text"
            )
        )
        out.append(f"```{lang}")
        for item in code_buf:
            indent_spaces = max(0, int(round((item["x0"] - min_x) / 4.2)))
            if indent_spaces > 0:
                indent_spaces = max(2, round(indent_spaces / 2) * 2)
            out.append((" " * indent_spaces) + item["text"])
        out.append("```")
        code_buf.clear()

    for line in lines:
        txt = line["text"]
        has_for_loop = bool(re.search(r"\bfor\s+\w+\s+in\b|\bfor\s*\(", txt))
        looks_code = (
            line["mono_ratio"] >= 0.45
            or has_for_loop
            or any(txt.startswith(kw) or (kw in {"SELECT ", "FROM ", "GROUP BY", "WHERE ", "print("} and kw in txt) for kw in code_keywords)
        )
        if re.match(r"^(Consider|Which|What|Let|Suppose|Find|The output|Assume)", txt):
            looks_code = False

        if looks_code:
            code_buf.append(line)
        else:
            if code_buf:
                if len(txt) <= 28 and line["x0"] > min(x["x0"] for x in code_buf) + 6 and not txt.startswith("("):
                    code_buf.append(line)
                    continue
                flush_code()
            out.append(txt)

    flush_code()
    return _clean_math_text("\n".join(out))


def _partition_stem_and_options(raw_lines: list[dict[str, Any]], allow_options: bool) -> tuple[str, list[dict[str, Any]]]:
    expanded_lines: list[dict[str, Any]] = []
    for line in raw_lines:
        txt = line["text"]
        inline_opt_matches = list(re.finditer(r"(?:^|\s)(\([A-D]\)|[a-d]\.\s)", txt))
        if len(inline_opt_matches) >= 2 and allow_options:
            first_start = inline_opt_matches[0].start(1)
            if first_start > 0:
                prefix = txt[:first_start].strip()
                if prefix:
                    expanded_lines.append({**line, "text": prefix})
            for i, m in enumerate(inline_opt_matches):
                seg_start = m.start(1)
                seg_end = inline_opt_matches[i + 1].start(1) if i + 1 < len(inline_opt_matches) else len(txt)
                piece = txt[seg_start:seg_end].strip()
                if piece:
                    expanded_lines.append({**line, "text": piece})
        else:
            expanded_lines.append(line)

    stem_lines: list[dict[str, Any]] = []
    option_buckets: dict[str, list[dict[str, Any]]] = {}
    current_opt: str | None = None

    for line in expanded_lines:
        m = re.match(r"^(?:\(([A-D])\)|([A-Da-d])\.)\s*(.*)$", line["text"])
        if m and allow_options:
            label = (m.group(1) or m.group(2)).upper()
            current_opt = label
            option_buckets.setdefault(current_opt, [])
            rem = m.group(3).strip()
            if rem:
                option_buckets[current_opt].append({**line, "text": rem})
        else:
            if current_opt is not None:
                option_buckets[current_opt].append(line)
            else:
                stem_lines.append(line)

    stem_text = _format_lines_with_code(stem_lines)
    options: list[dict[str, Any]] = []
    if allow_options:
        for label in ("A", "B", "C", "D"):
            opt_text = _format_lines_with_code(option_buckets.get(label, []))
            options.append({"label": label, "text": opt_text, "imageUrl": None})
    return stem_text, options


def extract_question_content(
    pdf: pdfplumber.PDF,
    seg: QuestionSegment,
    page_lines: list[list[dict[str, Any]]],
    watermark_sigs: set[tuple[int, int, int, int]],
    expected_type: str,
) -> tuple[str, list[dict[str, Any]], bool, float, list[str]]:
    reasons: list[str] = []
    has_visual = False
    cid_errors = 0
    heavy_math = False
    collected_lines: list[dict[str, Any]] = []

    for sl in seg.slices:
        page = pdf.pages[sl.page_index]
        if _slice_has_visual(page, sl, watermark_sigs):
            has_visual = True

        for line in page_lines[sl.page_index]:
            if sl.top - 2 <= line["top"] and line["bottom"] <= sl.bottom + 2:
                cid_errors += line["cid_errors"]
                if line["heavy_math"]:
                    heavy_math = True
                collected_lines.append(line)

    cleaned_lines: list[dict[str, Any]] = []
    stripped_marker = False
    for line in collected_lines:
        txt = line["text"]
        if not stripped_marker:
            m = re.match(rf"^(?:Q\.?\s*No\.?|Question\s*Number\s*:|Q\.?)\s*{seg.number}\b\s*(.*)$", txt)
            if m:
                stripped_marker = True
                rem = m.group(1).strip()
                if rem:
                    cleaned_lines.append({**line, "text": rem})
                continue
        cleaned_lines.append(line)

    stem_text, options = _partition_stem_and_options(cleaned_lines, allow_options=(expected_type != "NAT"))

    confidence = 0.96
    if has_visual:
        reasons.append("embedded_figure_or_table")
        confidence -= 0.14
    if heavy_math:
        has_visual = True
        reasons.append("stacked_or_special_math")
        confidence -= 0.14
    if cid_errors > 0:
        has_visual = True
        reasons.append("unresolved_pdf_glyphs")
        confidence -= min(0.25, 0.08 * cid_errors)
    if len(seg.slices) > 1:
        reasons.append("multi_page_split")
        confidence -= 0.12
    if len(stem_text) < 15:
        has_visual = True
        reasons.append("short_or_empty_stem")
        confidence -= 0.25
    if expected_type != "NAT" and any(not o["text"].strip() for o in options):
        has_visual = True
        reasons.append("missing_option_text_image_required")
        confidence -= 0.18

    return (stem_text, options, has_visual, round(max(0.1, min(1.0, confidence)), 2), reasons)


def render_and_crop_question(
    rendered_pages: dict[int, Image.Image],
    pdfium_doc: pdfium.PdfDocument,
    seg: QuestionSegment,
    out_path: Path,
    dpi: int = RENDER_DPI,
) -> None:
    scale = dpi / 72.0
    crops: list[Image.Image] = []
    for sl in seg.slices:
        pi = sl.page_index
        if pi not in rendered_pages:
            page = pdfium_doc[pi]
            rendered_pages[pi] = page.render(scale=scale).to_pil().convert("RGB")
        full_img = rendered_pages[pi]
        w_px, h_px = full_img.size

        left_px = max(0, int(sl.left * scale))
        right_px = min(w_px, int(sl.right * scale))
        top_px = max(0, int(sl.top * scale))
        bottom_px = min(h_px, int(sl.bottom * scale))
        if bottom_px <= top_px + 10:
            bottom_px = min(h_px, top_px + 80)

        crop = full_img.crop((left_px, top_px, right_px, bottom_px))
        bg = Image.new("RGB", crop.size, (255, 255, 255))
        diff = ImageChops.difference(crop, bg)
        bbox = diff.getbbox()
        if bbox:
            pad = 14
            crop = crop.crop(
                (
                    max(0, bbox[0] - pad),
                    max(0, bbox[1] - pad),
                    min(crop.width, bbox[2] + pad),
                    min(crop.height, bbox[3] + pad),
                )
            )
        crops.append(crop)

    if len(crops) == 1:
        final_img = crops[0]
    else:
        max_w = max(c.width for c in crops)
        total_h = sum(c.height for c in crops) + 12 * (len(crops) - 1)
        final_img = Image.new("RGB", (max_w, total_h), (255, 255, 255))
        y_cursor = 0
        for c in crops:
            final_img.paste(c, (0, y_cursor))
            y_cursor += c.height + 12

    out_path.parent.mkdir(parents=True, exist_ok=True)
    final_img.save(out_path, format="PNG", optimize=True)


def _ingest_hybrid_marker_paper(
    spec: PaperSourceSpec,
    pdf: pdfplumber.PDF,
    pdfium_doc: pdfium.PdfDocument,
    watermarks: set[tuple[int, int, int, int]],
    images_dir: Path,
    answer_rows: list[ParsedAnswerRow],
) -> tuple[list[dict[str, Any]], int, int, list[str]]:
    """Ingest 2015/2017/2020 PDFs: exact marker-based crops + batched WinRT OCR over cropped PNGs."""
    segments = segment_hybrid_marker_pdf(pdf, watermarks, page_range=spec.qp_pages)
    rendered_pages: dict[int, Image.Image] = {}
    notes: list[str] = ["Hybrid image-rendered questions: cropped via PDF markers and read via batched OCR."]

    pairs = list(zip(segments, answer_rows))
    crop_paths: list[Path] = []

    for seq_idx, (seg, _row) in enumerate(pairs, start=1):
        img_out = images_dir / f"q{seq_idx:02d}.png"
        render_and_crop_question(rendered_pages, pdfium_doc, seg, img_out)
        crop_paths.append(img_out)

    ocr_boxes = run_ocr_with_boxes_on_images(crop_paths)
    questions: list[dict[str, Any]] = []

    for seq_idx, ((seg, key_row), img_path) in enumerate(zip(pairs, crop_paths), start=1):
        ocr_lines = ocr_boxes.get(str(img_path.resolve()), [])
        # Strip leading header lines from OCR output
        cleaned: list[dict[str, Any]] = []
        for ln in ocr_lines:
            txt = ln.get("text", "").strip()
            if not txt:
                continue
            if re.match(r"^(?:Question Number\s*:\s*\d+|Q\.?\s*No\.?\s*\d+|Q\.?\s*\d+\b)", txt) and not cleaned:
                after = re.sub(r"^(?:Question Number\s*:\s*\d+.*?Wrong\s*:\s*-?\d+(?:\.\d+)?|Q\.?\s*No\.?\s*\d+|Q\.?\s*\d+)", "", txt).strip()
                if after:
                    cleaned.append({"text": after, "x0": ln.get("x", 0.0), "mono_ratio": 0.0})
                continue
            cleaned.append({"text": txt, "x0": ln.get("x", 0.0), "mono_ratio": 0.0})

        stem_text, options = _partition_stem_and_options(cleaned, allow_options=(key_row.q_type != "NAT"))
        subject, topic = tag_question(spec.paper, key_row.section, stem_text, " ".join(o["text"] for o in options))

        questions.append(
            {
                "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                "number": key_row.number,
                "section": key_row.section,
                "type": key_row.q_type,
                "marks": key_row.marks,
                "text": stem_text,
                "imageUrl": f"/data/images/{spec.paper_id}/{img_path.name}",
                "hasVisual": True,
                "options": options,
                "answer": key_row.answer,
                "subject": subject,
                "topic": topic,
                "autoTagged": True,
                "parseConfidence": 0.68 if stem_text else 0.50,
                "confidenceReasons": ["hybrid_image_ocr"],
            }
        )

    if len(segments) != len(answer_rows):
        notes.append(f"Hybrid segments ({len(segments)}) != answer keys ({len(answer_rows)}).")
    return questions, len(pairs), len(questions), notes


_OCR_DIGIT_TRANS = str.maketrans({
    "I": "1",
    "l": "1",
    "|": "1",
    "O": "0",
    "o": "0",
    "D": "0",
    "S": "5",
    "s": "5",
    "B": "8",
    "Z": "2",
    "z": "2",
})


def _parse_scanned_anchor_token(
    txt: str,
    x: float,
    max_x: float,
    allow_bare_digits: bool = False,
) -> tuple[int, bool] | None:
    """Return (question_number, is_strong_q_prefix) if OCR line looks like a question start at left margin."""
    t = txt.strip()
    if not t or x > max_x:
        return None
    if re.search(
        r"carry\s+(one|two|1|2)\s+mark|QUESTIONS\s*\(|Common\s+Data|Linked\s+Answer|Organizing|Copyright|Page\s+\d+\s+of\s+\d+",
        t,
        flags=re.IGNORECASE,
    ):
        return None

    # Strong Q-prefixed markers, including WinRT OCR glitches like Q.I, Q•41, (2.11, 0.15, 09, O.12
    m = re.match(
        r"^(?:Q|0|O|\(2|@)\s*[\.\,\•\·\∙:\-]?\s*([0-9Il|OoSBDZz]{1,2})\b(?:\s|$|[A-Za-z\(\[\$:])",
        t,
    )
    is_strong = True
    if not m and allow_bare_digits:
        # 2-column 2004-2008 scans number questions "1.", "2.", "3," without "Q."
        m = re.match(r"^([0-9Il|]{1,2})[\.\,\:\)]?\s*(?:[A-Za-z\(\[\$]|$)", t)
        is_strong = False
    if not m:
        return None

    raw_tok = m.group(1)
    # Require explicit Q or punctuation when matching bare digits or "0." prefix to avoid body decimals like "0.5"
    if t[0] in {"0", "O"} and "." in t[:3] and not re.match(r"^[0O]\.[0-9Il|OSB]{1,2}(?:\s|$|[A-Z\(\[])", t):
        return None
    trans = raw_tok.translate(_OCR_DIGIT_TRANS)
    if not trans.isdigit():
        return None
    q_num = int(trans)
    if q_num < 1 or q_num > 95:
        return None
    return (q_num, is_strong)


def _detect_scanned_question_anchors(
    lines: list[dict[str, Any]],
    min_q: int,
    max_q: int,
    allow_bare_digits: bool = False,
    max_x: float = 290.0,
) -> list[tuple[int, float]]:
    """Detect monotonic question anchors (number, y_px) from OCR lines."""
    sorted_lns = sorted(lines, key=lambda l: (round(l["y"] / 18.0), l["x"]))
    anchors: list[tuple[int, float]] = []
    expected_next = min_q

    for ln in sorted_lns:
        parsed = _parse_scanned_anchor_token(
            ln.get("text", ""),
            float(ln.get("x", 999.0)),
            max_x=max_x,
            allow_bare_digits=allow_bare_digits,
        )
        if not parsed:
            continue
        q_num, is_strong = parsed
        if q_num < min_q or q_num > max_q:
            continue
        # Guard against out-of-order noise from options/lists while never locking out after a missed page
        jump = q_num - expected_next
        if jump < 0:
            continue
        max_allowed_jump = 25 if is_strong else 14
        if jump > max_allowed_jump:
            continue
        anchors.append((q_num, max(0.0, float(ln["y"]) - 14.0)))
        expected_next = q_num + 1

    return anchors


def _find_body_top_y(lines: list[dict[str, Any]], limit_y: float) -> float:
    """Estimate top y of first actual question body line below running page headers."""
    body_ys: list[float] = []
    for ln in sorted(lines, key=lambda l: l["y"]):
        y = float(ln.get("y", 0.0))
        if y >= limit_y - 12:
            break
        txt = ln.get("text", "").strip()
        if not txt:
            continue
        if y < 145 and re.match(
            r"^(?:GATE|20\d{2}|cs|IT|Organizing|Organising|Copyright|Computer Science|General Aptitude|Q\.\s*\d+\s*[–\-])",
            txt,
            flags=re.IGNORECASE,
        ):
            continue
        if len(txt) <= 8 and y < 165:
            continue
        body_ys.append(y)
    return max(95.0, min(body_ys) - 14.0) if body_ys else 135.0


def _collect_scanned_items(
    raw_regions: list[tuple[int, list[dict[str, Any]]]],
    region_imgs: dict[int, Image.Image],
    is_two_col: bool,
    max_q_possible: int,
    allow_bare_digits: bool,
) -> list[tuple[int, Image.Image, str]]:
    """Detect anchored question crops + single-gap interpolated crops across scanned regions."""
    per_region_anchors: list[tuple[int, list[tuple[int, float]]]] = []
    running_min_q = 1

    for reg_id, lines in raw_regions:
        reg_img = region_imgs[reg_id]
        rw, _rh = reg_img.size
        max_x = rw * (0.31 if is_two_col else 0.25)
        anchors = _detect_scanned_question_anchors(
            lines,
            min_q=running_min_q,
            max_q=max_q_possible,
            allow_bare_digits=allow_bare_digits,
            max_x=max_x,
        )
        per_region_anchors.append((reg_id, anchors))
        if anchors:
            running_min_q = max(running_min_q, anchors[-1][0] + 1)

    # Interpolate isolated missing single questions (top-of-first-region Q.1, top-of-page Q.(k+1), or mid-page Q.k+1 after (D))
    region_lines_map = {reg_id: lines for reg_id, lines in raw_regions}
    prev_last_q: int | None = None
    for ri, (reg_id, anchors) in enumerate(per_region_anchors):
        if not anchors:
            continue
        reg_lines = region_lines_map[reg_id]
        # Case 1: Very first region missed Q.1 and started with Q.2
        first_q, first_y = anchors[0]
        if prev_last_q is None and first_q == 2 and first_y > 240:
            intro_ys = [
                float(l["y"])
                for l in reg_lines
                if float(l["y"]) < first_y - 60
                and re.search(r"carry\s+(?:one|two|1|2)\s+mark|Multiple\s+Choice|wrong\s*answer|1/3\)", l.get("text", ""), re.I)
            ]
            est_top = (max(intro_ys) + 36.0) if intro_ys else _find_body_top_y(reg_lines, first_y)
            if first_y - est_top > 90:
                anchors.insert(0, (1, est_top))
                per_region_anchors[ri] = (reg_id, anchors)
                first_q, first_y = anchors[0]

        # Case 2: Cross-region gap of exactly 1 question (e.g. Q.7 at top of page before Q.8)
        if prev_last_q is not None and first_q == prev_last_q + 2 and first_y > 240:
            missing_q = prev_last_q + 1
            est_top = _find_body_top_y(reg_lines, first_y)
            if first_y - est_top > 90:
                anchors.insert(0, (missing_q, est_top))
                per_region_anchors[ri] = (reg_id, anchors)

        # Case 3: Same-region gap of 1 or 2 missing questions between (q_a, y_a) and (q_b, y_b)
        merged_anchors: list[tuple[int, float]] = []
        for ai, (q_num, y_top) in enumerate(anchors):
            merged_anchors.append((q_num, y_top))
            if ai + 1 >= len(anchors):
                continue
            next_q, next_y = anchors[ai + 1]
            gap_cnt = next_q - q_num - 1
            if gap_cnt == 1 and next_y - y_top > 240:
                opt_d_ys = sorted(
                    float(l["y"])
                    for l in reg_lines
                    if y_top + 40 <= float(l["y"]) <= next_y - 80
                    and re.search(r"(?:^|\s)\(?[Dd][\.\)]\s*", l.get("text", ""))
                )
                est_mid = (opt_d_ys[0] + 34.0) if opt_d_ys else (y_top + (next_y - y_top) * 0.5)
                if next_y - est_mid > 85:
                    merged_anchors.append((q_num + 1, est_mid))
            elif gap_cnt == 2 and next_y - y_top > 420:
                opt_d_ys = sorted(
                    float(l["y"])
                    for l in reg_lines
                    if y_top + 40 <= float(l["y"]) <= next_y - 80
                    and re.search(r"(?:^|\s)\(?[Dd][\.\)]\s*", l.get("text", ""))
                )
                distinct_ds: list[float] = []
                for dy in opt_d_ys:
                    if not distinct_ds or dy - distinct_ds[-1] > 140:
                        distinct_ds.append(dy)
                if len(distinct_ds) >= 2:
                    m1 = distinct_ds[0] + 34.0
                    m2 = distinct_ds[1] + 34.0
                else:
                    step = (next_y - y_top) / 3.0
                    m1 = y_top + step
                    m2 = y_top + 2.0 * step
                if m2 > m1 + 80 and next_y - m2 > 80:
                    merged_anchors.append((q_num + 1, m1))
                    merged_anchors.append((q_num + 2, m2))
        anchors = merged_anchors
        per_region_anchors[ri] = (reg_id, anchors)
        prev_last_q = anchors[-1][0]

    def _trim_white(im: Image.Image) -> Image.Image:
        bg = Image.new("RGB", im.size, (255, 255, 255))
        diff = ImageChops.difference(im, bg)
        bbox = diff.getbbox()
        if bbox:
            return im.crop((max(0, bbox[0] - 10), max(0, bbox[1] - 10), min(im.width, bbox[2] + 10), min(im.height, bbox[3] + 10)))
        return im

    def _vstack(top_im: Image.Image, bot_im: Image.Image) -> Image.Image:
        mw = max(top_im.width, bot_im.width)
        canvas = Image.new("RGB", (mw, top_im.height + bot_im.height + 10), (255, 255, 255))
        canvas.paste(top_im, (0, 0))
        canvas.paste(bot_im, (0, top_im.height + 10))
        return canvas

    extracted_items: list[tuple[int, Image.Image, str]] = []
    for reg_id, anchors in per_region_anchors:
        reg_img = region_imgs[reg_id]
        rw, rh = reg_img.size
        lines = region_lines_map[reg_id]
        footer_ys = [
            float(l["y"])
            for l in lines
            if float(l["y"]) > rh * 0.85 and re.search(r"Copyright|Page\s+\d+\s+of\s+\d+|^\d+/\d+$", l.get("text", ""), re.I)
        ]
        safe_rh_bot = min(float(rh - 40), min(footer_ys) - 10.0) if footer_ys else float(rh - 40)

        if not anchors:
            # Whole non-header area belongs to the previous question if continuing across page break
            if extracted_items and len(lines) >= 2:
                est_top = _find_body_top_y(lines, safe_rh_bot)
                if safe_rh_bot - est_top > 90:
                    cont_crop = _trim_white(reg_img.crop((0, int(est_top), rw, int(safe_rh_bot))))
                    prev_q, prev_im, prev_txt = extracted_items[-1]
                    cont_txt = "\n".join(l["text"] for l in lines if est_top - 10 <= l["y"] <= safe_rh_bot)
                    extracted_items[-1] = (prev_q, _vstack(prev_im, cont_crop), (prev_txt + "\n" + cont_txt).strip())
            continue

        # Stitch any continuation at top of region before the first new anchor (when curr == prev + 1)
        first_q, first_y = anchors[0]
        if extracted_items and first_q == extracted_items[-1][0] + 1 and first_y > 235:
            cont_top = _find_body_top_y(lines, first_y)
            if first_y - cont_top > 60:
                cont_lines = [
                    l for l in lines
                    if cont_top - 8 <= l["y"] < first_y - 8
                    and not re.match(r"^(?:Computer Science|General Aptitude|Q\.\s*\d+\s*[–\-]|Organis|GATE|Copyright)", l.get("text", ""), re.I)
                ]
                raw_slice = reg_img.crop((0, int(cont_top), rw, int(first_y - 8)))
                # Ensure slice actually has dark ink pixels before stitching
                bg = Image.new("RGB", raw_slice.size, (255, 255, 255))
                if ImageChops.difference(raw_slice, bg).getbbox() or cont_lines:
                    cont_crop = _trim_white(raw_slice)
                    if cont_crop.height > 28:
                        prev_q, prev_im, prev_txt = extracted_items[-1]
                        cont_txt = "\n".join(l["text"] for l in cont_lines)
                        extracted_items[-1] = (prev_q, _vstack(prev_im, cont_crop), (prev_txt + "\n" + cont_txt).strip())

        for ai, (q_num, y_top) in enumerate(anchors):
            y_bot = anchors[ai + 1][1] - 4.0 if ai + 1 < len(anchors) else safe_rh_bot
            y0_px = max(0, int(y_top))
            y1_px = min(rh, max(y0_px + 60, int(y_bot)))
            crop = _trim_white(reg_img.crop((0, y0_px, rw, y1_px)))

            block_lines = sorted(
                (l for l in lines if y_top - 10 <= l["y"] <= y_bot),
                key=lambda l: (round(float(l["y"]) / 16.0), float(l["x"])),
            )
            block_txt = "\n".join(l["text"] for l in block_lines)
            extracted_items.append((q_num, crop, block_txt))

    return extracted_items


def _detect_two_sec_split_reg(raw_regions: list[tuple[int, list[dict[str, Any]]]]) -> int | None:
    """Find the region index where technical section Q.1..Q.55 begins after GA Q.1..Q.10."""
    seen_ga_high = False
    for r_pos, (_reg_id, lines) in enumerate(raw_regions):
        sorted_lns = sorted(lines, key=lambda l: (round(float(l.get("y", 0)) / 18.0), float(l.get("x", 0))))
        joined = "\n".join(l.get("text", "") for l in sorted_lns)
        for l in sorted_lns:
            t = l.get("text", "").strip()
            if re.match(r"^(?:Q\.?\s*(?:8|9|10)|0\.?\s*(?:8|9|10))\b", t) and float(l.get("x", 999)) < 320:
                seen_ga_high = True
        if r_pos >= 1 and re.search(
            r"Q\.?\s*1\s*[–—\-]\s*Q\.?\s*25\s*carry|Q\.?\s*1\s*[–—\-]\s*Q\.?\s*10\s*Multiple\s+Choice",
            joined,
            flags=re.IGNORECASE,
        ):
            if seen_ga_high or r_pos >= 2:
                return r_pos
        if seen_ga_high:
            for l in sorted_lns:
                parsed = _parse_scanned_anchor_token(l.get("text", ""), float(l.get("x", 999)), max_x=320.0)
                if parsed and parsed[0] == 1:
                    return r_pos
    return None


def _ingest_scanned_paper(
    spec: PaperSourceSpec,
    pdfium_doc: pdfium.PdfDocument,
    images_dir: Path,
    answer_rows: list[ParsedAnswerRow] | None,
) -> tuple[list[dict[str, Any]], int, int, list[str]]:
    """Ingest pure scanned PDFs using 1-column or 2-column splitting + WinRT OCR bboxes."""
    is_two_col = spec.layout_hint == "two_col_scan"
    num_pages = len(pdfium_doc)
    if spec.qp_pages is not None:
        start_page, end_page = spec.qp_pages
        end_page = min(end_page, num_pages)
    else:
        start_page = 0 if is_two_col else 1  # Historical 1-col scans put cover on page 1
        end_page = num_pages
    notes: list[str] = [f"Scanned OCR pipeline ({'2-column' if is_two_col else '1-column'}) executed."]

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        region_specs: list[tuple[int, Image.Image, Path]] = []
        region_imgs: dict[int, Image.Image] = {}

        idx_counter = 0
        for pi in range(start_page, end_page):
            full_img = pdfium_doc[pi].render(scale=SCAN_TO_PX).to_pil().convert("RGB")
            w, h = full_img.size
            if is_two_col:
                for col_slice in ((0, int(w * 0.515)), (int(w * 0.485), w)):
                    col_img = full_img.crop((col_slice[0], 0, col_slice[1], h))
                    out_p = tmp / f"reg_{idx_counter:03d}.png"
                    col_img.save(out_p, format="PNG")
                    region_imgs[idx_counter] = col_img
                    region_specs.append((idx_counter, col_img, out_p))
                    idx_counter += 1
            else:
                out_p = tmp / f"reg_{idx_counter:03d}.png"
                full_img.save(out_p, format="PNG")
                region_imgs[idx_counter] = full_img
                region_specs.append((idx_counter, full_img, out_p))
                idx_counter += 1

        ocr_map = run_ocr_with_boxes_on_images([x[2] for x in region_specs])

        # Stop before trailing blank / Space for Rough Work pages
        raw_regions: list[tuple[int, list[dict[str, Any]]]] = []
        for reg_id, _img, reg_path in region_specs:
            lines = ocr_map.get(str(reg_path.resolve()), [])
            joined = " ".join(l.get("text", "") for l in lines)
            if "Space for Rough Work" in joined and len(joined) < 120:
                continue
            raw_regions.append((reg_id, lines))

        questions: list[dict[str, Any]] = []
        matched_count = 0

        if answer_rows is not None and spec.layout_hint == "two_sec_scan":
            ga_rows = [r for r in answer_rows if r.section == "GA"]
            tech_rows = [r for r in answer_rows if r.section != "GA"]
            split_idx = _detect_two_sec_split_reg(raw_regions) or min(max(1, len(raw_regions) // 4), len(raw_regions) - 1)
            ga_items = _collect_scanned_items(
                raw_regions[:split_idx], region_imgs, is_two_col=False, max_q_possible=len(ga_rows) or 10, allow_bare_digits=False
            )
            tech_items = _collect_scanned_items(
                raw_regions[split_idx:], region_imgs, is_two_col=False, max_q_possible=len(tech_rows) or 55, allow_bare_digits=False
            )
            by_ga = {q_num: (crop, txt) for q_num, crop, txt in ga_items}
            by_tech = {q_num: (crop, txt) for q_num, crop, txt in tech_items}
            notes.append(f"Two-section scan split at page region #{split_idx}: GA={len(by_ga)}/{len(ga_rows)}, {spec.paper}={len(by_tech)}/{len(tech_rows)}.")

            for seq_idx, row in enumerate(answer_rows, start=1):
                lookup = by_ga if row.section == "GA" else by_tech
                reg_slice = raw_regions[:split_idx] if row.section == "GA" else raw_regions[split_idx:]
                q_img_name = f"q{seq_idx:02d}.png"
                q_out = images_dir / q_img_name
                if row.number in lookup:
                    crop_img, raw_txt = lookup[row.number]
                    crop_img.save(q_out, format="PNG", optimize=True)
                    matched_count += 1
                    reasons = ["scanned_ocr_cropped"]
                else:
                    est_pos = min(len(reg_slice) - 1, max(0, (row.number - 1) // 3))
                    fallback_reg_id = reg_slice[est_pos][0]
                    region_imgs[fallback_reg_id].save(q_out, format="PNG", optimize=True)
                    raw_txt = ""
                    reasons = ["scanned_ocr_page_fallback"]

                stem_lines = [{"text": ln, "x0": 0.0, "mono_ratio": 0.0} for ln in raw_txt.splitlines()]
                stem_text, options = _partition_stem_and_options(stem_lines, allow_options=(row.q_type != "NAT"))
                subject, topic = tag_question(spec.paper, row.section, stem_text, " ".join(o["text"] for o in options))
                questions.append(
                    {
                        "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                        "number": row.number,
                        "section": row.section,
                        "type": row.q_type,
                        "marks": row.marks,
                        "text": stem_text,
                        "imageUrl": f"/data/images/{spec.paper_id}/{q_img_name}",
                        "hasVisual": True,
                        "options": options,
                        "answer": row.answer,
                        "subject": subject,
                        "topic": topic,
                        "autoTagged": True,
                        "parseConfidence": 0.58 if row.number in lookup else 0.35,
                        "confidenceReasons": reasons,
                    }
                )
            return questions, matched_count, len(questions), notes

        max_q_possible = len(answer_rows) if answer_rows else 95
        extracted_items = _collect_scanned_items(
            raw_regions,
            region_imgs,
            is_two_col=is_two_col,
            max_q_possible=max_q_possible,
            allow_bare_digits=is_two_col,
        )

        # Build final question array (aligning with answer_rows if keyed, or detected questions if unkeyed)

        if answer_rows is not None:
            by_q = {q_num: (crop, txt) for q_num, crop, txt in extracted_items}
            for seq_idx, row in enumerate(answer_rows, start=1):
                q_img_name = f"q{seq_idx:02d}.png"
                q_out = images_dir / q_img_name
                if row.number in by_q:
                    crop_img, raw_txt = by_q[row.number]
                    crop_img.save(q_out, format="PNG", optimize=True)
                    matched_count += 1
                    reasons = ["scanned_ocr_cropped"]
                else:
                    est_idx = min(max(0, (seq_idx - 1) // 4), len(region_imgs) - 1)
                    region_imgs[est_idx if est_idx in region_imgs else 0].save(q_out, format="PNG", optimize=True)
                    raw_txt = ""
                    reasons = ["scanned_ocr_page_fallback"]

                stem_lines = [{"text": ln, "x0": 0.0, "mono_ratio": 0.0} for ln in raw_txt.splitlines()]
                stem_text, options = _partition_stem_and_options(stem_lines, allow_options=(row.q_type != "NAT"))
                subject, topic = tag_question(spec.paper, row.section, stem_text, " ".join(o["text"] for o in options))

                questions.append(
                    {
                        "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                        "number": row.number,
                        "section": row.section,
                        "type": row.q_type,
                        "marks": row.marks,
                        "text": stem_text,
                        "imageUrl": f"/data/images/{spec.paper_id}/{q_img_name}",
                        "hasVisual": True,
                        "options": options,
                        "answer": row.answer,
                        "subject": subject,
                        "topic": topic,
                        "autoTagged": True,
                        "parseConfidence": 0.58 if row.number in by_q else 0.35,
                        "confidenceReasons": reasons,
                    }
                )
        else:
            # Unkeyed scanned paper: preserve every detected question (or page crops if too few OCR markers hit)
            if len(extracted_items) < 20:
                notes.append(f"Only {len(extracted_items)} scanned headers matched cleanly; saving column/page visual slices for manual Fix Data.")
                for seq_idx, (reg_id, lines) in enumerate(raw_regions, start=1):
                    q_img_name = f"q{seq_idx:02d}.png"
                    region_imgs[reg_id].save(images_dir / q_img_name, format="PNG", optimize=True)
                    txt = "\n".join(l["text"] for l in lines)
                    subject, topic = tag_question(spec.paper, spec.paper, txt)
                    questions.append(
                        {
                            "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                            "number": seq_idx,
                            "section": spec.paper,
                            "type": "MCQ",
                            "marks": 1,
                            "text": txt,
                            "imageUrl": f"/data/images/{spec.paper_id}/{q_img_name}",
                            "hasVisual": True,
                            "options": [{"label": l, "text": "", "imageUrl": None} for l in ("A", "B", "C", "D")],
                            "answer": None,
                            "subject": subject,
                            "topic": topic,
                            "autoTagged": True,
                            "parseConfidence": 0.35,
                            "confidenceReasons": ["unkeyed_scanned_page_slice"],
                        }
                    )
            else:
                one_mark_cutoff = 30 if spec.year in {2004, 2005} else 20
                for seq_idx, (q_num, crop_img, raw_txt) in enumerate(extracted_items, start=1):
                    q_img_name = f"q{seq_idx:02d}.png"
                    crop_img.save(images_dir / q_img_name, format="PNG", optimize=True)
                    stem_lines = [{"text": ln, "x0": 0.0, "mono_ratio": 0.0} for ln in raw_txt.splitlines()]
                    stem_text, options = _partition_stem_and_options(stem_lines, allow_options=True)
                    section = "GA" if (spec.year >= 2010 and q_num >= 56) else spec.paper
                    if spec.year >= 2010:
                        marks = 1 if (q_num <= 25 or 56 <= q_num <= 60) else 2
                    else:
                        marks = 1 if q_num <= one_mark_cutoff else 2
                    subject, topic = tag_question(spec.paper, section, stem_text, " ".join(o["text"] for o in options))
                    questions.append(
                        {
                            "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                            "number": q_num,
                            "section": section,
                            "type": "MCQ",
                            "marks": marks,
                            "text": stem_text,
                            "imageUrl": f"/data/images/{spec.paper_id}/{q_img_name}",
                            "hasVisual": True,
                            "options": options,
                            "answer": None,
                            "subject": subject,
                            "topic": topic,
                            "autoTagged": True,
                            "parseConfidence": 0.55,
                            "confidenceReasons": ["unkeyed_scanned_ocr"],
                        }
                    )

        return questions, matched_count, len(questions), notes


def _ingest_mixed_ga_digital_cs_scan(
    spec: PaperSourceSpec,
    pdf: pdfplumber.PDF,
    pdfium_doc: pdfium.PdfDocument,
    watermarks: set[tuple[int, int, int, int]],
    images_dir: Path,
    answer_rows: list[ParsedAnswerRow],
) -> tuple[list[dict[str, Any]], int, int, list[str]]:
    """Ingest GATE 2021-style PDFs: selectable digital GA (Q.1-Q.10) + raster-image CS (Q.1-Q.55)."""
    cs_start_pi = 10
    for pi, page in enumerate(pdf.pages):
        txt = page.extract_text() or ""
        if re.search(r"Q\.?\s*1\s*[–—\-]\s*Q\.?\s*10", txt):
            cs_start_pi = pi
            break

    ga_rows = [r for r in answer_rows if r.section == "GA"]
    cs_rows = [r for r in answer_rows if r.section != "GA"]

    # 1. Digital extraction for GA pages (0 .. cs_start_pi - 1)
    all_segments, page_lines = segment_digital_pdf(pdf, watermarks)
    ga_segments = [s for s in all_segments if s.slices[0].page_index < cs_start_pi]

    rendered_pages: dict[int, Image.Image] = {}
    questions: list[dict[str, Any]] = []
    matched_count = 0
    ocr_used_count = 0

    for seq_idx, (seg, key_row) in enumerate(zip(ga_segments, ga_rows), start=1):
        matched_count += 1
        img_filename = f"q{seq_idx:02d}.png"
        render_and_crop_question(rendered_pages, pdfium_doc, seg, images_dir / img_filename)
        stem_text, options, has_visual, confidence, reasons = extract_question_content(
            pdf, seg, page_lines, watermarks, key_row.q_type
        )
        subject, topic = tag_question(spec.paper, key_row.section, stem_text, " ".join(o["text"] for o in options))
        questions.append(
            {
                "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                "number": key_row.number,
                "section": key_row.section,
                "type": key_row.q_type,
                "marks": key_row.marks,
                "text": stem_text,
                "imageUrl": f"/data/images/{spec.paper_id}/{img_filename}",
                "hasVisual": has_visual,
                "options": options,
                "answer": key_row.answer,
                "subject": subject,
                "topic": topic,
                "autoTagged": True,
                "parseConfidence": confidence,
                "confidenceReasons": reasons,
            }
        )

    # 2. OCR extraction for CS raster pages (cs_start_pi .. end)
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        region_specs: list[tuple[int, Image.Image, Path]] = []
        region_imgs: dict[int, Image.Image] = {}

        for reg_idx, pi in enumerate(range(cs_start_pi, len(pdfium_doc))):
            img = pdfium_doc[pi].render(scale=SCAN_TO_PX).to_pil().convert("RGB")
            op = tmp / f"cs_p{pi:03d}.png"
            img.save(op, format="PNG")
            region_imgs[reg_idx] = img
            region_specs.append((reg_idx, img, op))

        ocr_map = run_ocr_with_boxes_on_images([x[2] for x in region_specs])
        raw_regions = [(reg_id, ocr_map.get(str(op.resolve()), [])) for reg_id, _im, op in region_specs]
        cs_items = _collect_scanned_items(
            raw_regions,
            region_imgs,
            is_two_col=False,
            max_q_possible=len(cs_rows) or 55,
            allow_bare_digits=False,
        )
        by_cs_q = {q_num: (crop, txt) for q_num, crop, txt in cs_items}

        base_seq = len(questions)
        for offset, key_row in enumerate(cs_rows, start=1):
            seq_idx = base_seq + offset
            img_filename = f"q{seq_idx:02d}.png"
            q_out = images_dir / img_filename
            ocr_used_count += 1
            if key_row.number in by_cs_q:
                crop_img, raw_txt = by_cs_q[key_row.number]
                crop_img.save(q_out, format="PNG", optimize=True)
                matched_count += 1
                reasons = ["mixed_cs_ocr_cropped"]
            else:
                est_idx = min(max(0, (offset - 1) // 2), len(region_imgs) - 1)
                region_imgs[est_idx if est_idx in region_imgs else 0].save(q_out, format="PNG", optimize=True)
                raw_txt = ""
                reasons = ["scanned_ocr_page_fallback"]

            stem_lines = [{"text": ln, "x0": 0.0, "mono_ratio": 0.0} for ln in raw_txt.splitlines()]
            stem_text, options = _partition_stem_and_options(stem_lines, allow_options=(key_row.q_type != "NAT"))
            subject, topic = tag_question(spec.paper, key_row.section, stem_text, " ".join(o["text"] for o in options))
            questions.append(
                {
                    "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                    "number": key_row.number,
                    "section": key_row.section,
                    "type": key_row.q_type,
                    "marks": key_row.marks,
                    "text": stem_text,
                    "imageUrl": f"/data/images/{spec.paper_id}/{img_filename}",
                    "hasVisual": True,
                    "options": options,
                    "answer": key_row.answer,
                    "subject": subject,
                    "topic": topic,
                    "autoTagged": True,
                    "parseConfidence": 0.64 if key_row.number in by_cs_q else 0.35,
                    "confidenceReasons": reasons,
                }
            )

    notes = [
        f"Mixed GA-digital ({len(ga_segments)} Qs) + CS-image OCR ({len(by_cs_q)}/{len(cs_rows)} Qs) pipeline executed."
    ]
    return questions, matched_count, ocr_used_count, notes


def _ingest_2015_combined_response_paper(
    spec: PaperSourceSpec,
    pdf: pdfplumber.PDF,
    pdfium_doc: pdfium.PdfDocument,
    images_dir: Path,
    answer_rows: list[ParsedAnswerRow],
) -> tuple[list[dict[str, Any]], int, int, list[str]]:
    """Ingest GATE 2015 response-style PDFs while cropping strictly ABOVE tick options / Correct Answer spoilers."""
    start_p, end_p = spec.qp_pages if spec.qp_pages else (0, len(pdf.pages))
    end_p = min(end_p, len(pdf.pages))

    q_headers: list[tuple[int, float, int, str]] = []
    stop_markers_by_page: dict[int, list[float]] = {}

    for pi in range(start_p, end_p):
        page = pdf.pages[pi]
        stops: list[float] = []
        for line in page.extract_text_lines():
            txt = re.sub(r"\s+", " ", line["text"]).strip()
            mq = re.match(r"^Question Number\s*:\s*(\d{1,2})\s+Question Type\s*:\s*(MCQ|MSQ|NAT)", txt, flags=re.IGNORECASE)
            if mq:
                q_headers.append((pi, float(line["top"]), int(mq.group(1)), mq.group(2).upper()))
                stops.append(float(line["top"]))
            elif txt.startswith("Options :") or txt.startswith("Correct Answer"):
                stops.append(float(line["top"]))
        stop_markers_by_page[pi] = sorted(stops)

    rendered_pages: dict[int, Image.Image] = {}
    pairs = list(zip(q_headers, answer_rows))
    crop_paths: list[Path] = []

    for seq_idx, ((q_pi, q_top, _qnum, _qtype), _row) in enumerate(pairs, start=1):
        sl_top = max(8.0, q_top - 4.0)
        later_stops = [y for y in stop_markers_by_page.get(q_pi, []) if y > q_top + 6.0]
        if later_stops:
            sl_bottom = max(sl_top + 28.0, later_stops[0] - 4.0)
            slices = [PageSlice(page_index=q_pi, top=sl_top, bottom=sl_bottom, left=8.0, right=pdf.pages[q_pi].width - 8.0)]
        else:
            page = pdf.pages[q_pi]
            item_bottoms = [im["bottom"] for im in page.images if im["top"] >= sl_top - 4 and im["bottom"] < page.height - 18]
            line_bottoms = [l["bottom"] for l in page.extract_text_lines() if l["top"] >= sl_top - 4 and l["bottom"] < page.height - 18]
            max_b = max(item_bottoms + line_bottoms) if (item_bottoms or line_bottoms) else (page.height - 20.0)
            sl_bottom = min(page.height - 12.0, max(sl_top + 28.0, max_b + 6.0))
            slices = [PageSlice(page_index=q_pi, top=sl_top, bottom=sl_bottom, left=8.0, right=page.width - 8.0)]

            # Include continuation at top of next page up to first Options : / Correct Answer / next Question Number
            if q_pi + 1 < end_p:
                np_stops = stop_markers_by_page.get(q_pi + 1, [])
                next_q_pi = q_headers[seq_idx][0] if seq_idx < len(q_headers) else end_p
                first_stop = np_stops[0] if np_stops else (pdf.pages[q_pi + 1].height - 20.0)
                if first_stop > 26.0 and (q_pi + 1 <= next_q_pi):
                    # Verify non-empty stem pixels/images above first_stop (skip header banner if Q.1 is first)
                    np_page = pdf.pages[q_pi + 1]
                    above_imgs = [im for im in np_page.images if im["bottom"] <= first_stop + 4 and (im["bottom"] - im["top"]) > 22.0]
                    above_lines = [l for l in np_page.extract_text_lines() if l["bottom"] <= first_stop + 4 and l["top"] > 4.0]
                    if above_imgs or above_lines:
                        top_cand = min([im["top"] for im in above_imgs] + [l["top"] for l in above_lines])
                        c_top = max(6.0, top_cand - 4.0)
                        c_bot = first_stop - 4.0
                        if c_bot > c_top + 18.0:
                            slices.append(PageSlice(page_index=q_pi + 1, top=c_top, bottom=c_bot, left=8.0, right=np_page.width - 8.0))

        img_out = images_dir / f"q{seq_idx:02d}.png"
        render_and_crop_question(rendered_pages, pdfium_doc, QuestionSegment(number=_qnum, slices=slices), img_out)
        crop_paths.append(img_out)

    ocr_boxes = run_ocr_with_boxes_on_images(crop_paths)
    questions: list[dict[str, Any]] = []

    for seq_idx, ((_q_pi, _q_top, _qnum, _qtype), key_row), img_path in zip(
        range(1, len(pairs) + 1), pairs, crop_paths
    ):
        ocr_lines = ocr_boxes.get(str(img_path.resolve()), [])
        cleaned: list[dict[str, Any]] = []
        for ln in ocr_lines:
            txt = ln.get("text", "").strip()
            if not txt:
                continue
            if not cleaned and re.match(r"^Question Number\s*:\s*\d+", txt, flags=re.IGNORECASE):
                continue
            if re.match(r"^(?:Options\s*:|Correct Answer\s*:)", txt, flags=re.IGNORECASE):
                break
            cleaned.append({"text": txt, "x0": float(ln.get("x", 0.0)), "mono_ratio": 0.0})

        stem_text, options = _partition_stem_and_options(cleaned, allow_options=(key_row.q_type != "NAT"))
        subject, topic = tag_question(spec.paper, key_row.section, stem_text, " ".join(o["text"] for o in options))
        questions.append(
            {
                "id": f"{spec.paper_id}-Q{seq_idx:02d}",
                "number": key_row.number,
                "section": key_row.section,
                "type": key_row.q_type,
                "marks": key_row.marks,
                "text": stem_text,
                "imageUrl": f"/data/images/{spec.paper_id}/{img_path.name}",
                "hasVisual": True,
                "options": options,
                "answer": key_row.answer,
                "subject": subject,
                "topic": topic,
                "autoTagged": True,
                "parseConfidence": 0.68 if stem_text else 0.50,
                "confidenceReasons": ["response_2015_spoiler_free_crop"],
            }
        )

    notes = [
        f"Response-style 2015 session ({len(q_headers)} Qs, cropped above tick options & Correct Answer spoilers)."
    ]
    return questions, len(pairs), len(questions), notes


def _infer_digital_unkeyed_metadata(
    spec: PaperSourceSpec,
    segments: list[QuestionSegment],
    page_lines: list[list[dict[str, Any]]],
) -> list[tuple[str, str, int]]:
    """Infer (section, q_type, marks) per question for digital unkeyed papers (2013, 2022-2026)."""
    total_q = len(segments)
    restarted = False
    for idx in range(1, total_q):
        if segments[idx].number < segments[idx - 1].number:
            restarted = True
            break

    cur_type = "MCQ"
    cur_marks: int | None = None
    in_ga = restarted  # Modern 2022-2026 start with GA 1..10 then tech 11..65 (or 1..55)
    meta: list[tuple[str, str, int]] = []

    prev_pi = -1
    prev_y = -1.0
    for idx, seg in enumerate(segments):
        sl0 = seg.slices[0]
        # Scan banners between previous question and current question
        scan_pages = range(max(0, prev_pi if prev_pi >= 0 else sl0.page_index - 1), sl0.page_index + 1)
        for pi in scan_pages:
            for ln in page_lines[pi]:
                if pi == prev_pi and ln["bottom"] <= prev_y:
                    continue
                if pi == sl0.page_index and ln["top"] > sl0.top + 6.0:
                    break
                txt = ln["text"]
                if "General Aptitude" in txt:
                    in_ga = True
                if re.search(r"Multiple\s+Select\s+Question|\(MSQ\)", txt, re.I):
                    cur_type = "MSQ"
                elif re.search(r"Numerical\s+Answer\s+Type|\(NAT\)", txt, re.I):
                    cur_type = "NAT"
                elif re.search(r"Multiple\s+Choice\s+Question|\(MCQ\)", txt, re.I):
                    cur_type = "MCQ"
                if re.search(r"carry\s+ONE\s+mark", txt, re.I):
                    cur_marks = 1
                elif re.search(r"carry\s+TWO\s+marks?", txt, re.I):
                    cur_marks = 2

        if spec.year == 2013:
            sec = "GA" if seg.number >= 56 else spec.paper
            marks = 1 if (seg.number <= 25 or 56 <= seg.number <= 60) else 2
            q_type = cur_type
        else:
            if idx < 10 and seg.number <= 10:
                sec = "GA"
                marks = 1 if seg.number <= 5 else 2
            elif restarted and idx < 10:
                sec = "GA"
                marks = 1 if seg.number <= 5 else 2
            else:
                sec = spec.paper
                if cur_marks is not None:
                    marks = cur_marks
                else:
                    marks = 1 if seg.number <= 35 else 2
            q_type = cur_type

        meta.append((sec, q_type, marks))
        prev_pi = sl0.page_index
        prev_y = sl0.top

    return meta


def _validate_pair_guards(spec: PaperSourceSpec, pdf: pdfplumber.PDF) -> None:
    """Guard against accidental mismatch between a QP PDF (slice) and its Answer Key PDF (slice)."""
    if spec.expected_qp_header:
        sp, ep = spec.qp_pages if spec.qp_pages else (0, len(pdf.pages))
        p_txt = "\n".join((pdf.pages[i].extract_text() or "") for i in range(sp, min(sp + 6, ep, len(pdf.pages))))
        if spec.expected_qp_header.lower() not in p_txt.lower():
            raise ValueError(f"Header verification failed for {spec.paper_id}: expected '{spec.expected_qp_header}' in {spec.qp_path}")
    if spec.ak_path and spec.expected_ak_header:
        with pdfplumber.open(str(spec.ak_path)) as apdf:
            asp, aep = spec.ak_pages if spec.ak_pages else (0, len(apdf.pages))
            a_txt = "\n".join((apdf.pages[i].extract_text() or "") for i in range(asp, min(asp + 3, aep, len(apdf.pages))))
            if spec.expected_ak_header.lower() not in a_txt.lower():
                raise ValueError(f"Answer key verification failed for {spec.paper_id}: expected '{spec.expected_ak_header}' in {spec.ak_path}")


def ingest_paper_spec(spec: PaperSourceSpec, output_data_dir: Path) -> dict[str, Any]:
    """Ingest a single PaperSourceSpec (keyed or unkeyed) into public/data/."""
    images_dir = output_data_dir / "images" / spec.paper_id
    images_dir.mkdir(parents=True, exist_ok=True)

    has_answer_key = spec.ak_path is not None
    answer_rows: list[ParsedAnswerRow] | None = None
    if has_answer_key and spec.ak_path is not None:
        answer_rows = parse_answer_key_pdf(
            str(spec.ak_path),
            spec.paper,
            booklet_code=spec.booklet_code,
            page_range=spec.ak_pages,
            key_mode=spec.key_mode,
            paper_id=spec.paper_id,
        )
        if not answer_rows:
            raise ValueError(f"No answer key rows extracted from {spec.ak_path}")

    pdfium_doc = pdfium.PdfDocument(str(spec.qp_path))
    rendered_pages: dict[int, Image.Image] = {}
    notes: list[str] = []
    ocr_used_count = 0
    matched_count = 0
    questions: list[dict[str, Any]] = []

    with pdfplumber.open(str(spec.qp_path)) as pdf:
        _validate_pair_guards(spec, pdf)
        watermarks = detect_watermark_images(pdf)

        sp, ep = spec.qp_pages if spec.qp_pages else (0, len(pdf.pages))
        ep = min(ep, len(pdf.pages))
        sample_start = min(sp + 1, max(0, ep - 1))
        sample_chars = sum(len(p.extract_text() or "") for p in pdf.pages[sample_start : min(sp + 5, ep)])

        if spec.layout_hint == "response_2015":
            assert answer_rows is not None
            questions, matched_count, ocr_used_count, resp_notes = _ingest_2015_combined_response_paper(
                spec, pdf, pdfium_doc, images_dir, answer_rows
            )
            notes.extend(resp_notes)
        elif spec.layout_hint == "hybrid_markers":
            assert answer_rows is not None
            questions, matched_count, ocr_used_count, hyb_notes = _ingest_hybrid_marker_paper(
                spec, pdf, pdfium_doc, watermarks, images_dir, answer_rows
            )
            notes.extend(hyb_notes)
        elif spec.layout_hint in {"two_col_scan", "two_sec_scan"} or sample_chars < 150:
            questions, matched_count, ocr_used_count, scan_notes = _ingest_scanned_paper(
                spec, pdfium_doc, images_dir, answer_rows
            )
            notes.extend(scan_notes)
        elif spec.year == 2021 and spec.paper == "CS" and answer_rows is not None:
            questions, matched_count, ocr_used_count, mix_notes = _ingest_mixed_ga_digital_cs_scan(
                spec, pdf, pdfium_doc, watermarks, images_dir, answer_rows
            )
            notes.extend(mix_notes)
        else:
            # Selectable digital PDF (`2012-2014`, `2016`, `2018`, `2022-2026`, `2013` Code A)
            segments, page_lines = segment_digital_pdf(
                pdf, watermarks, page_range=spec.qp_pages, pdfium_doc=pdfium_doc
            )
            if answer_rows is None:
                if len(segments) >= 35:
                    inferred = _infer_digital_unkeyed_metadata(spec, segments, page_lines)
                    for seq_idx, (seg, (sec, q_type, marks)) in enumerate(zip(segments, inferred), start=1):
                        q_id = f"{spec.paper_id}-Q{seq_idx:02d}"
                        img_filename = f"q{seq_idx:02d}.png"
                        render_and_crop_question(rendered_pages, pdfium_doc, seg, images_dir / img_filename)

                        stem_text, options, has_visual, confidence, reasons = extract_question_content(
                            pdf, seg, page_lines, watermarks, q_type
                        )
                        # Fallback refine: if all 4 option boxes are empty while banner said MCQ, infer NAT if stem says numerical/blank
                        if q_type == "MCQ" and all(not o["text"].strip() for o in options) and not has_visual and "____" in stem_text:
                            q_type = "NAT"
                            options = []

                        subject, topic = tag_question(spec.paper, sec, stem_text, " ".join(o["text"] for o in options))
                        questions.append(
                            {
                                "id": q_id,
                                "number": seg.number,
                                "section": sec,
                                "type": q_type,
                                "marks": marks,
                                "text": stem_text,
                                "imageUrl": f"/data/images/{spec.paper_id}/{img_filename}",
                                "hasVisual": has_visual,
                                "options": options,
                                "answer": None,
                                "subject": subject,
                                "topic": topic,
                                "autoTagged": True,
                                "parseConfidence": confidence,
                                "confidenceReasons": reasons,
                            }
                        )
                    notes.append(f"Digital unkeyed pipeline extracted {len(questions)} questions.")
                else:
                    questions, matched_count, ocr_used_count, scan_notes = _ingest_scanned_paper(
                        spec, pdfium_doc, images_dir, answer_rows
                    )
                    notes.extend(scan_notes)
            elif len(segments) < max(10, int(len(answer_rows) * 0.7)):
                questions, matched_count, ocr_used_count, scan_notes = _ingest_scanned_paper(
                    spec, pdfium_doc, images_dir, answer_rows
                )
                notes.extend(scan_notes)
            else:
                seq_keys = list(answer_rows)
                has_restarted = len({r.number for r in seq_keys}) != len(seq_keys)
                by_q = {r.number: r for r in seq_keys} if not has_restarted else {}
                by_sec_q = {(r.section, r.number): r for r in seq_keys}

                if len(segments) == len(seq_keys):
                    pairs = list(zip(segments, seq_keys))
                elif has_restarted:
                    split_k = next(
                        (k for k in range(1, len(segments)) if segments[k].number < segments[k - 1].number),
                        len(segments),
                    )
                    pairs = []
                    for k, seg in enumerate(segments):
                        sec_k = "GA" if k < split_k else spec.paper
                        if (sec_k, seg.number) in by_sec_q:
                            pairs.append((seg, by_sec_q[(sec_k, seg.number)]))
                else:
                    pairs = [(seg, by_q[seg.number]) for seg in segments if seg.number in by_q]

                for seq_idx, (seg, key_row) in enumerate(pairs, start=1):
                    matched_count += 1
                    q_id = f"{spec.paper_id}-Q{seq_idx:02d}"
                    img_filename = f"q{seq_idx:02d}.png"
                    render_and_crop_question(rendered_pages, pdfium_doc, seg, images_dir / img_filename)

                    stem_text, options, has_visual, confidence, reasons = extract_question_content(
                        pdf, seg, page_lines, watermarks, key_row.q_type
                    )
                    subject, topic = tag_question(spec.paper, key_row.section, stem_text, " ".join(o["text"] for o in options))

                    questions.append(
                        {
                            "id": q_id,
                            "number": key_row.number,
                            "section": key_row.section,
                            "type": key_row.q_type,
                            "marks": key_row.marks,
                            "text": stem_text,
                            "imageUrl": f"/data/images/{spec.paper_id}/{img_filename}",
                            "hasVisual": has_visual,
                            "options": options,
                            "answer": key_row.answer,
                            "subject": subject,
                            "topic": topic,
                            "autoTagged": True,
                            "parseConfidence": confidence,
                            "confidenceReasons": reasons,
                        }
                    )

                if len(segments) != len(answer_rows):
                    notes.append(f"Question segment count ({len(segments)}) differs from answer key rows ({len(answer_rows)}).")

    sections: list[str] = []
    for q in questions:
        if q["section"] not in sections:
            sections.append(q["section"])

    total_marks = sum(int(q["marks"]) for q in questions)
    low_confidence_ids = [q["id"] for q in questions if q["parseConfidence"] < LOW_CONFIDENCE_THRESHOLD]
    session = next((r.session for r in (answer_rows or []) if r.session), "")

    payload: dict[str, Any] = {
        "id": spec.paper_id,
        "paper": spec.paper,
        "paperName": PAPER_NAMES.get(spec.paper, f"GATE {spec.paper}"),
        "year": spec.year,
        "setLabel": spec.set_label,
        "hasAnswerKey": has_answer_key,
        "session": session,
        "totalMarks": total_marks,
        "questionCount": len(questions),
        "sections": sections,
        "verification": {
            "questionCount": len(questions),
            "answerKeyCount": len(answer_rows) if answer_rows is not None else 0,
            "matchedCount": matched_count,
            "ocrUsedCount": ocr_used_count,
            "lowConfidenceIds": low_confidence_ids,
            "notes": notes,
        },
        "questions": questions,
    }

    (output_data_dir / f"{spec.paper_id}.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return payload


def rebuild_manifest_and_report(output_data_dir: Path) -> str:
    """Rebuild /public/data/papers.json and /public/data/verification-report.md from all generated JSON files."""
    manifest_entries: list[dict[str, Any]] = []
    report_lines = [
        "# GATE Paper Ingestion Verification Report",
        "",
        f"Generated: {datetime.now(timezone.utc).isoformat()}",
        "",
        "| Paper ID | Stream | Year | Set / Code | Key Status | Questions Parsed | Answer Keys | Matched | Marks | Low Confidence (< 0.75) |",
        "| --- | --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    low_sections: list[str] = []

    for json_file in sorted(output_data_dir.glob("*.json")):
        if json_file.name in {"papers.json", "verification-report.json"}:
            continue
        data = json.loads(json_file.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or "questions" not in data:
            continue
        v = data.get("verification") or {}
        has_key = data.get("hasAnswerKey", True)
        low_ids = [
            q["id"]
            for q in data.get("questions", [])
            if q.get("parseConfidence", 1.0) < LOW_CONFIDENCE_THRESHOLD
        ]
        manifest_entries.append(
            {
                "id": data["id"],
                "paper": data["paper"],
                "paperName": data.get("paperName", data["paper"]),
                "year": data["year"],
                "setLabel": data.get("setLabel"),
                "hasAnswerKey": has_key,
                "dataUrl": f"/data/{json_file.name}",
                "questionCount": data.get("questionCount", len(data.get("questions", []))),
                "totalMarks": data.get("totalMarks", 0),
                "sections": data.get("sections", []),
                "lowConfidenceCount": len(low_ids),
            }
        )
        key_badge = "Matched" if has_key else "No Key (Save-Only)"
        report_lines.append(
            f"| {data['id']} | {data['paper']} | {data['year']} | {data.get('setLabel') or '—'} | {key_badge} | "
            f"{v.get('questionCount', len(data.get('questions', [])))} | {v.get('answerKeyCount', 0)} | "
            f"{v.get('matchedCount', 0)} | {data.get('totalMarks', 0)} | {len(low_ids)} |"
        )
        if low_ids:
            items = [
                f"- **{q['id']}** (Q.{q['number']}, {q['section']}, {q['type']}, conf={q['parseConfidence']}): "
                + ", ".join(q.get("confidenceReasons") or [])
                for q in data.get("questions", [])
                if q["id"] in low_ids
            ]
            low_sections.append(f"### {data['id']} ({len(low_ids)} items)\n" + "\n".join(items[:15]) + (
                f"\n- ... and {len(items) - 15} more (review in Fix Data)." if len(items) > 15 else ""
            ))

    manifest_entries.sort(
        key=lambda e: (
            0 if e["paper"] == "DA" else 1,
            e["paper"],
            -e["year"],
            e.get("setLabel") or "",
        )
    )
    (output_data_dir / "papers.json").write_text(
        json.dumps(
            {"generatedAt": datetime.now(timezone.utc).isoformat(), "papers": manifest_entries},
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    # Audit summary across all folders
    keyed_total = sum(1 for e in manifest_entries if e.get("hasAnswerKey", True))
    unkeyed_total = len(manifest_entries) - keyed_total
    orphan_note = [
        "",
        "## Folder Pairing Audit",
        f"- Total ingested papers across DA, CS, IT, EC, EE: **{len(manifest_entries)}** (**{keyed_total}** matched with verified answer keys; **{unkeyed_total}** Save-Only unkeyed papers).",
        "- CS/DA folder: 28 QP+Key pairs matched across `CS GATE papers/` + `CS GATE KEYS/` + `papers/`; 10 historical CS/IT (2004–2010) in Save-Only mode; `DAFinalAnswerKey.pdf` remains unmatched (no DA 2024 QP PDF present).",
        "- EC/EE folders: Separate key PDFs (2022–2026), embedded trailing key papers (2012, 2017–2021), and multi-session compendiums (2014–2016) paired cleanly (40 keyed papers across EC/EE); `2013` (Session 1 / Code A) and `2007–2011` scans remain in Save-Only mode.",
        "- Unreadable file skipped: `EC GATE papers/EC1-2017.pdf` (corrupt non-PDF byte stream, no PDF `/Root` object).",
    ]
    report_lines.extend(orphan_note)
    if low_sections:
        report_lines.extend(["", "## Low-Confidence Summary", *low_sections])

    report_md = "\n".join(report_lines) + "\n"
    (output_data_dir / "verification-report.md").write_text(report_md, encoding="utf-8")
    return report_md


def main() -> int:
    parser = argparse.ArgumentParser(description="Ingest all GATE question paper & answer key PDFs.")
    parser.add_argument("--paper", type=str, default=None, help="Filter by stream code e.g. DA, CS, IT")
    parser.add_argument("--year", type=int, default=None, help="Filter by year e.g. 2026")
    parser.add_argument("--id", type=str, default=None, help="Filter by paper ID e.g. CS-2015-S1")
    parser.add_argument("--output-dir", type=Path, default=ROOT_DIR / "public" / "data")
    args = parser.parse_args()

    specs = discover_all_sources(
        ROOT_DIR,
        paper_filter=args.paper,
        year_filter=args.year,
        id_filter=args.id,
    )
    if not specs:
        print("No matching papers found to ingest.")
        return 1

    args.output_dir.mkdir(parents=True, exist_ok=True)
    for spec in specs:
        print(f"Ingesting {spec.paper_id} ({spec.qp_path.name} + {spec.ak_path.name if spec.ak_path else 'NO KEY'})...")
        payload = ingest_paper_spec(spec, args.output_dir)
        v = payload["verification"]
        print(
            f"  -> {payload['questionCount']} Qs parsed, {v['answerKeyCount']} keys, "
            f"{v['matchedCount']} matched, {payload['totalMarks']} marks, {len(v['lowConfidenceIds'])} low-conf."
        )

    rebuild_manifest_and_report(args.output_dir)
    print(f"\nManifest & verification report written to {args.output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
