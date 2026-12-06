"""Unit tests for GATE ingestion answer-key parsing, math glyph decoding, and subject auto-tagging."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from answer_key_parser import _parse_standard_row_tokens, parse_answer_key_pdf, parse_key_value
from ingest import _parse_scanned_anchor_token, decode_pdf_char
from paper_catalog import discover_all_sources
from subject_tagger import tag_question

ROOT_DIR = Path(__file__).resolve().parent.parent


def test_parse_key_value_variants() -> None:
    assert parse_key_value("MCQ", "B") == {"isMTA": False, "raw": "B", "mcq": ["B"]}
    assert parse_key_value("MCQ", "C OR D") == {"isMTA": False, "raw": "C OR D", "mcq": ["C", "D"]}
    assert parse_key_value("MCQ", "MTA") == {"isMTA": True, "raw": "MTA"}
    assert parse_key_value("MCQ", "MTA*") == {"isMTA": True, "raw": "MTA"}
    assert parse_key_value("NAT", "MTA*") == {"isMTA": True, "raw": "MTA"}
    assert parse_key_value("MCQ", "Mark to all") == {"isMTA": True, "raw": "MTA"}

    assert parse_key_value("MSQ", "A;B;C") == {"isMTA": False, "raw": "A;B;C", "msq": [["A", "B", "C"]]}
    assert parse_key_value("MSQ", "A, C, D or C, D") == {
        "isMTA": False,
        "raw": "A, C, D or C, D",
        "msq": [["A", "C", "D"], ["C", "D"]],
    }

    assert parse_key_value("NAT", "-2.1 to -1.9") == {
        "isMTA": False,
        "raw": "-2.1 to -1.9",
        "nat": [{"min": -2.1, "max": -1.9}],
    }
    assert parse_key_value("NAT", "2 to 2 OR 4 to 4") == {
        "isMTA": False,
        "raw": "2 to 2 OR 4 to 4",
        "nat": [{"min": 2.0, "max": 2.0}, {"min": 4.0, "max": 4.0}],
    }
    assert parse_key_value("NAT", "790 : 810 ; -810 : -790") == {
        "isMTA": False,
        "raw": "790 : 810 ; -810 : -790",
        "nat": [{"min": 790.0, "max": 810.0}, {"min": -810.0, "max": -790.0}],
    }


def test_parse_row_tokens_modern_and_legacy() -> None:
    modern = _parse_standard_row_tokens(["59", "1", "MCQ", "DA", "MTA", "2"], "DA")
    assert modern is not None
    assert modern.number == 59
    assert modern.section == "DA"
    assert modern.marks == 2
    assert modern.answer["isMTA"] is True

    legacy = _parse_standard_row_tokens(["23", "5", "NAT", "CS", "819 to 820 OR 205 to 205", "1", "0"], "CS")
    assert legacy is not None
    assert legacy.number == 23
    assert legacy.section == "CS"
    assert legacy.q_type == "NAT"
    assert len(legacy.answer["nat"]) == 2


def test_tex_font_glyph_decoding() -> None:
    ch_in = {"text": "2", "fontname": "ABC+CMSY10"}
    ch_plain = {"text": "2", "fontname": "ABC+CMR12"}
    ch_theta = {"text": "(cid:18)", "fontname": "XYZ+CMMI12"}
    ch_real = {"text": "R", "fontname": "XYZ+MSBM10"}

    assert decode_pdf_char(ch_in)[0] == "∈"
    assert decode_pdf_char(ch_plain)[0] == "2"
    assert decode_pdf_char(ch_theta)[0] == "θ"
    assert decode_pdf_char(ch_real)[0] == "ℝ"


def test_subject_tagger_da_and_ga() -> None:
    sub_ga, top_ga = tag_question("DA", "GA", "Select the word most similar in meaning to Nadir")
    assert sub_ga == "General Aptitude"
    assert "Verbal" in top_ga

    sub_la, _ = tag_question("DA", "DA", "Find the eigenvalues of the symmetric matrix A^T A")
    assert sub_la == "Linear Algebra"

    sub_ml, _ = tag_question("DA", "DA", "In support vector machines with RBF kernel, regularization maximizes margin")
    assert sub_ml == "Machine Learning"

    sub_ai, _ = tag_question("DA", "DA", "Consider an A* search with admissible heuristic and alpha-beta pruning")
    assert sub_ai == "Artificial Intelligence"

    sub_ec, _ = tag_question("EC", "EC", "Find the reflection coefficient and VSWR on a quarter-wave transmission line")
    assert sub_ec == "Electromagnetics"

    sub_ee, _ = tag_question("EE", "EE", "A 3-phase squirrel cage induction motor runs at 5 percent slip")
    assert sub_ee == "Electrical Machines"


def test_scanned_anchor_token_normalization() -> None:
    assert _parse_scanned_anchor_token("Q.I", x=200.0, max_x=290.0) == (1, True)
    assert _parse_scanned_anchor_token("Q•41", x=146.0, max_x=290.0) == (41, True)
    assert _parse_scanned_anchor_token("(2.11", x=138.0, max_x=290.0) == (11, True)
    assert _parse_scanned_anchor_token("09", x=171.0, max_x=290.0) == (9, True)
    assert _parse_scanned_anchor_token("5,", x=68.0, max_x=290.0, allow_bare_digits=True) == (5, False)
    # Reject body text decimals and section instruction banners
    assert _parse_scanned_anchor_token("0.5", x=340.0, max_x=290.0) is None
    assert _parse_scanned_anchor_token("Q.1 - Q.25 carry one mark each", x=170.0, max_x=290.0) is None


def test_paper_catalog_and_verified_keys() -> None:
    specs = discover_all_sources(ROOT_DIR)
    assert len(specs) == 90
    ids = [s.paper_id for s in specs]
    assert len(set(ids)) == 90
    assert sum(1 for s in specs if s.ak_path is not None) == 68
    assert sum(1 for s in specs if s.ak_path is None) == 22

    for rel, code, page_range, key_mode, pid in (
        ("CS GATE KEYS/Key2011.pdf", "A", None, "auto", "CS-2011"),
        ("CS GATE KEYS/2014Key_CS_01.pdf", "A", None, "auto", "CS-2014-S1"),
        ("CS GATE KEYS/2015CS_S05_compressed.pdf", "A", None, "2015_response", "CS-2015-S1"),
        ("CS GATE KEYS/GATE-CS-2020-Official-Keys.pdf", "A", None, "auto", "CS-2020"),
        ("EC GATE papers/EC_keys 2022.pdf", "A", None, "auto", "EC-2022"),
        ("EC GATE papers/EC_Keys 2025.pdf", "A", None, "auto", "EC-2025"),
        ("EC GATE papers/EC_Keys 2026.pdf", "A", None, "auto", "EC-2026"),
        ("EE GATE papers/EE_Keys 2025.pdf", "A", None, "auto", "EE-2025"),
        ("EE GATE papers/EE_Keys 2026.pdf", "A", None, "auto", "EE-2026"),
        ("EC GATE papers/EC2015.pdf", "A", (0, 25), "2015_response", "EC-2015-S1"),
        ("EE GATE papers/EE1-2017.pdf", "A", (25, 27), "auto", "EE-2017-S1"),
        ("EC GATE papers/EC2021.pdf", "A", (36, 39), "verified_rows", "EC-2021"),
    ):
        ak = ROOT_DIR / rel
        if ak.exists():
            stream = "EC" if "EC" in rel else ("EE" if "EE" in rel else "CS")
            rows = parse_answer_key_pdf(
                str(ak), stream, booklet_code=code, page_range=page_range, key_mode=key_mode, paper_id=pid
            )
            assert len(rows) == 65
            assert all(
                r.answer.get("isMTA") or r.answer.get("mcq") or r.answer.get("msq") or r.answer.get("nat")
                for r in rows
            )
