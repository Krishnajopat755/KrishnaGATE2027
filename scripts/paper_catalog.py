"""Verified catalog and folder discovery for GATE question papers and answer keys.

Supports:
1. Folder-based & explicit verified entries across `CS GATE papers/`, `CS GATE KEYS/`,
   `EC GATE papers/`, and `EE GATE papers/` (including multi-session PDFs and
   embedded answer-key page ranges, plus unkeyed papers flagged with `ak_path=None`).
2. Structured `/papers/<PAPER>/<YEAR>/question-paper.pdf` (+ optional `answer-key.pdf`)
   so adding future papers remains a drop-in operation.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class PaperSourceSpec:
    paper_id: str
    paper: str
    year: int
    set_label: str | None
    qp_path: Path
    ak_path: Path | None
    expected_qp_header: str = ""
    expected_ak_header: str = ""
    booklet_code: str = "A"
    # Preferred layout hint: "auto" | "two_col_scan" | "hybrid_markers" | "response_2015" | "two_sec_scan"
    layout_hint: str = "auto"
    # Optional 0-based [start, end) page ranges within compendium / combined PDFs
    qp_pages: tuple[int, int] | None = None
    ak_pages: tuple[int, int] | None = None
    # Key parsing mode: "auto" | "2015_response" | "verified_rows"
    key_mode: str = "auto"


# Explicitly audited 1-to-1 pairings across CS GATE papers/ (38 files) and CS GATE KEYS/ (29 files; 28 matched + DA 2024 key without QP).
_VERIFIED_ENTRIES: list[tuple[str, str, int, str | None, str, str | None, str, str, str]] = [
    # (paper_id, paper, year, set_label, qp_filename, ak_filename, qp_guard_substr, ak_guard_substr, layout_hint)
    ("DA-2026", "DA", 2026, None, "DA.pdf", "DA_Keys.pdf", "Data Science", "Data Science", "auto"),
    ("DA-2025", "DA", 2025, None, "GATE-DA-2025-Master-Question-Paper.pdf", "GATE-DA-2025-Answer-Key.pdf", "Data Science", "Data Science", "auto"),

    ("CS-2026-S1", "CS", 2026, "Set 1", "CS1.pdf", "CS1_Keys.pdf", "CS1", "CS-1", "auto"),
    ("CS-2026-S2", "CS", 2026, "Set 2", "CS2.pdf", "CS2_Keys.pdf", "CS2", "CS-2", "auto"),
    ("CS-2025-S1", "CS", 2025, "Set 1", "GATE-CS-2025-Set-1-Master-Question-Paper.pdf", "GATE-CS-2025-Set-1-Answer-Key.pdf", "CS1", "CS1", "auto"),
    ("CS-2025-S2", "CS", 2025, "Set 2", "GATE-CS-2025-Set-2-Master-Question-Paper.pdf", "GATE-CS-2025-Set-2-Answer-Key.pdf", "CS2", "CS2", "auto"),
    ("CS-2024-S1", "CS", 2024, "Set 1", "CS124S5.pdf", "CS1FinalAnswerKey.pdf", "Set 1", "CS1", "auto"),
    ("CS-2024-S2", "CS", 2024, "Set 2", "CS224S6.pdf", "CS2FinalAnswerKey.pdf", "Set 2", "CS2", "auto"),
    ("CS-2023", "CS", 2023, None, "GATE-20231.pdf", "gate-2023-Answer-Key1.pdf", "Computer Science", "2023", "auto"),
    ("CS-2022", "CS", 2022, None, "GATE-2022-part-1.pdf", "GATE-2022-part-2.pdf", "GATE 2022", "GA", "auto"),
    ("CS-2021-S1", "CS", 2021, "Set 1", "GATE2021_QP_CS-1.pdf", "2021-CS1-S5-Keys.pdf", "Set-1", "CS ‐ 1", "auto"),
    ("CS-2021-S2", "CS", 2021, "Set 2", "GATE2021_QP_CS-2.pdf", "2021-CS2-S6-Keys.pdf", "Set-2", "CS ‐ 2", "auto"),
    ("CS-2020", "CS", 2020, None, "GATE-CS-2020-Original-Paper.pdf", "GATE-CS-2020-Official-Keys.pdf", "GATE 2020", "GATE 2020", "hybrid_markers"),
    ("CS-2019", "CS", 2019, None, "2019_CS_Paper1.pdf", "2019-Keys1.pdf", "GATE 2019", "GA", "auto"),
    ("CS-2018", "CS", 2018, None, "GATE2018.pdf", "Keys2018.pdf", "GATE 2018", "GA", "auto"),
    ("CS-2017-S1", "CS", 2017, "Set 1", "GATE2017-Set-1_compressed1.pdf", "GATE2017-Set-1.pdf", "Session 1", "CS-1", "hybrid_markers"),
    ("CS-2017-S2", "CS", 2017, "Set 2", "GATE2017-Set-2_compressed.pdf", "GATE2017-Set-2.pdf", "session 2", "CS-2", "hybrid_markers"),
    ("CS-2016-S1", "CS", 2016, "Set 1", "GATE2016-Set-1.pdf", "2016CS-1_AnsKey.pdf", "GA Set-5", "CS-1", "auto"),
    ("CS-2016-S2", "CS", 2016, "Set 2", "GATE2016-Set-2.pdf", "2016CS-2_AnsKey.pdf", "GA Set-6", "CS-2", "auto"),
    ("CS-2015-S1", "CS", 2015, "Set 1", "GATE2015-Set-1.pdf", "2015CS_S05_compressed.pdf", "Set 1", "7th Feb Shift1", "hybrid_markers"),
    ("CS-2015-S2", "CS", 2015, "Set 2", "GATE2015-Set-2.pdf", "2015CS_S06_compressed.pdf", "Set 2", "7th Feb Shift2", "hybrid_markers"),
    ("CS-2015-S3", "CS", 2015, "Set 3", "GATE2015-Set-3.pdf", "2015CS_S07_compressed.pdf", "Set 3", "8th Feb Shift1", "hybrid_markers"),
    ("CS-2014-S1", "CS", 2014, "Set 1 (Session 7)", "GATE2014-Set-1.pdf", "2014Key_CS_01.pdf", "GATE 2014", "SESSION ‐ 7", "auto"),
    ("CS-2014-S2", "CS", 2014, "Set 2 (Session 8)", "GATE2014-Set-2.pdf", "2014Key_CS_02.pdf", "GATE 2014", "SESSION ‐ 8", "auto"),
    ("CS-2014-S3", "CS", 2014, "Set 3 (Session 9)", "GATE2014-Set-3.pdf", "2014Key_CS_03.pdf", "GATE 2014", "SESSION ‐ 9", "auto"),
    ("CS-2013", "CS", 2013, "Code A", "GATE2013.pdf", "Key_CS_2013.pdf", "2013", "GATE 2013", "auto"),
    ("CS-2012", "CS", 2012, "Code A", "GATE2012.pdf", "Key_CS_2012.pdf", "2012", "GATE 2012", "auto"),
    ("CS-2011", "CS", 2011, "Code A", "GATE2011.pdf", "Key2011.pdf", "", "GATE 2011", "auto"),

    # Unkeyed historical CS & IT papers (2004-2010)
    ("CS-2010", "CS", 2010, None, "GATE2010.pdf", None, "", "", "auto"),
    ("CS-2009", "CS", 2009, None, "GATE2009.pdf", None, "", "", "auto"),
    ("CS-2008", "CS", 2008, None, "GATE2008.pdf", None, "", "", "auto"),
    ("IT-2008", "IT", 2008, None, "GATE2008IT.pdf", None, "", "", "two_col_scan"),
    ("CS-2007", "CS", 2007, None, "GATE2007.pdf", None, "", "", "auto"),
    ("IT-2007", "IT", 2007, None, "GATE2007IT.pdf", None, "", "", "two_col_scan"),
    ("CS-2006", "CS", 2006, None, "GATE2006.pdf", None, "", "", "two_col_scan"),
    ("IT-2006", "IT", 2006, None, "GATE2006IT.pdf", None, "", "", "two_col_scan"),
    ("CS-2005", "CS", 2005, None, "GATE2005.pdf", None, "", "", "two_col_scan"),
    ("CS-2004", "CS", 2004, None, "GATE2004.pdf", None, "", "", "two_col_scan"),
]


# EC GATE papers/ (20 readable files -> 28 papers; EC1-2017.pdf is corrupt / unreadable)
# and EE GATE papers/ (21 readable files -> 26 papers).
# Columns: (paper_id, paper, year, set_label, rel_folder, filename, ak_filename, qp_pages, ak_pages, layout_hint, key_mode, qp_guard, ak_guard)
_ECEE_ENTRIES: list[
    tuple[
        str,
        str,
        int,
        str | None,
        str,
        str,
        str | None,
        tuple[int, int] | None,
        tuple[int, int] | None,
        str,
        str,
        str,
        str,
    ]
] = [
    # --- EC ---
    ("EC-2026", "EC", 2026, None, "EC GATE papers", "EC 2026.pdf", "EC_Keys 2026.pdf", None, None, "auto", "auto", "Electronics & Communication", "Electronics & Communication Engineering (EC)"),
    ("EC-2025", "EC", 2025, None, "EC GATE papers", "EC2025.pdf", "EC_Keys 2025.pdf", None, None, "auto", "auto", "Electronics and Communication", "Electronics and Communication Engineering (EC)"),
    ("EC-2024", "EC", 2024, None, "EC GATE papers", "EC2024.pdf", "EC_keys 2024.pdf", None, None, "auto", "auto", "Electronics and Communication", "Electronics & Communication Engineering (EC)"),
    ("EC-2023", "EC", 2023, None, "EC GATE papers", "EC2023.pdf", "EC_keys 2023.pdf", None, None, "auto", "auto", "Electronics and Communication", "GATE 2023 Electronics and Communication Engineering (EC)"),
    ("EC-2022", "EC", 2022, None, "EC GATE papers", "EC2022.pdf", "EC_keys 2022.pdf", None, None, "auto", "auto", "GATE 2022", "MCQ EC"),
    ("EC-2021", "EC", 2021, "Session 4", "EC GATE papers", "EC2021.pdf", "EC2021.pdf", (0, 36), (36, 39), "two_sec_scan", "verified_rows", "", ""),
    ("EC-2020", "EC", 2020, None, "EC GATE papers", "EC2020.pdf", "EC2020.pdf", (0, 18), (18, 20), "hybrid_markers", "auto", "GATE 2020", "GATE 2020"),
    ("EC-2019", "EC", 2019, None, "EC GATE papers", "EC2019.pdf", "EC2019.pdf", (0, 28), (28, 31), "two_sec_scan", "verified_rows", "", ""),
    ("EC-2018", "EC", 2018, "GA Set-5", "EC GATE papers", "EC2018.pdf", "EC2018.pdf", (0, 20), (20, 23), "auto", "auto", "Set-5", "Q.No."),
    ("EC-2017-S2", "EC", 2017, "Set 2", "EC GATE papers", "EC2-2017.pdf", "EC2-2017.pdf", (0, 30), (30, 32), "hybrid_markers", "auto", "session 2", "EC-2"),
    ("EC-2016-S1", "EC", 2016, "Set 1", "EC GATE papers", "EC2016.pdf", "EC2016.pdf", (0, 19), (19, 21), "auto", "auto", "Set-1", "EC-1"),
    ("EC-2016-S2", "EC", 2016, "Set 2", "EC GATE papers", "EC2016.pdf", "EC2016.pdf", (21, 38), (38, 40), "auto", "auto", "Set-3", "EC-2"),
    ("EC-2016-S3", "EC", 2016, "Set 3", "EC GATE papers", "EC2016.pdf", "EC2016.pdf", (40, 62), (62, 64), "auto", "auto", "Set-4", "EC-3"),
    ("EC-2015-S1", "EC", 2015, "Session 1", "EC GATE papers", "EC2015.pdf", "EC2015.pdf", (0, 25), (0, 25), "response_2015", "2015_response", "SESSION", "SESSION"),
    ("EC-2015-S2", "EC", 2015, "Session 2", "EC GATE papers", "EC2015.pdf", "EC2015.pdf", (25, 52), (25, 52), "response_2015", "2015_response", "SESSION", "SESSION"),
    ("EC-2015-S3", "EC", 2015, "Session 3", "EC GATE papers", "EC2015.pdf", "EC2015.pdf", (52, 77), (52, 77), "response_2015", "2015_response", "SESSION", "SESSION"),
    ("EC-2014-S1", "EC", 2014, "Set 1 (Session 1)", "EC GATE papers", "EC2014.pdf", "EC2014.pdf", (0, 18), (18, 19), "auto", "auto", "SESSION", "Answer Keys for EC"),
    ("EC-2014-S2", "EC", 2014, "Set 2 (Session 2)", "EC GATE papers", "EC2014.pdf", "EC2014.pdf", (19, 38), (38, 39), "auto", "auto", "SESSION", "Answer Keys for EC"),
    ("EC-2014-S3", "EC", 2014, "Set 3 (Session 3)", "EC GATE papers", "EC2014.pdf", "EC2014.pdf", (39, 61), (61, 62), "auto", "auto", "SESSION", "Answer Keys for EC"),
    ("EC-2014-S4", "EC", 2014, "Set 4 (Session 4)", "EC GATE papers", "EC2014.pdf", "EC2014.pdf", (62, 82), (82, 83), "auto", "auto", "SESSION", "Answer Keys for EC"),
    ("EC-2013", "EC", 2013, "Code A", "EC GATE papers", "EC2013.pdf", None, (0, 19), None, "auto", "auto", "SESSION", ""),
    ("EC-2012", "EC", 2012, "Code A", "EC GATE papers", "EC2012.pdf", "EC2012.pdf", (0, 14), (14, 16), "auto", "auto", "Booklet Code", "Answer Key"),
    ("EC-2011", "EC", 2011, "Code A", "EC GATE papers", "EC2011.pdf", None, None, None, "auto", "auto", "", ""),
    ("EC-2010", "EC", 2010, None, "EC GATE papers", "EC2010.pdf", None, None, None, "auto", "auto", "", ""),
    ("EC-2009", "EC", 2009, None, "EC GATE papers", "EC2009.pdf", None, None, None, "auto", "auto", "", ""),
    ("EC-2008", "EC", 2008, None, "EC GATE papers", "EC2008.pdf", None, None, None, "auto", "auto", "", ""),
    ("EC-2007", "EC", 2007, None, "EC GATE papers", "EC2007.pdf", None, None, None, "auto", "auto", "", ""),

    # --- EE ---
    ("EE-2026", "EE", 2026, None, "EE GATE papers", "EE 2026.pdf", "EE_Keys 2026.pdf", None, None, "auto", "auto", "Electrical Engineering", "Electrical Engineering (EE)"),
    ("EE-2025", "EE", 2025, None, "EE GATE papers", "EE2025.pdf", "EE_Keys 2025.pdf", (0, 45), None, "auto", "auto", "Electrical Engineering", "Electrical Engineering (EE)"),
    ("EE-2024", "EE", 2024, None, "EE GATE papers", "EE2024.pdf", "EE_keys 2024.pdf", None, None, "auto", "auto", "Electrical Engineering", "Electrical Engineering (EE)"),
    ("EE-2023", "EE", 2023, None, "EE GATE papers", "EE2023.pdf", "EE_keys 2023.pdf", None, None, "auto", "auto", "Electrical Engineering", "GATE 2023 Electrical Engineering (EE)"),
    ("EE-2022", "EE", 2022, None, "EE GATE papers", "EE2022.pdf", "EE_keys 2022.pdf", None, None, "auto", "auto", "GATE 2022", "MCQ EE"),
    ("EE-2021", "EE", 2021, "Session 3", "EE GATE papers", "EE2021.pdf", "EE2021.pdf", (0, 30), (30, 33), "two_sec_scan", "verified_rows", "", ""),
    ("EE-2020", "EE", 2020, None, "EE GATE papers", "EE2020.pdf", "EE2020.pdf", (0, 18), (18, 20), "hybrid_markers", "auto", "GATE 2020", "GATE 2020"),
    ("EE-2019", "EE", 2019, None, "EE GATE papers", "EE2019.pdf", "EE2019.pdf", (0, 13), (13, 16), "two_sec_scan", "verified_rows", "", ""),
    ("EE-2018", "EE", 2018, "GA Set-6", "EE GATE papers", "EE2018.pdf", "EE2018.pdf", (0, 17), (17, 20), "auto", "auto", "Set-6", "Q.No."),
    ("EE-2017-S1", "EE", 2017, "Set 1", "EE GATE papers", "EE1-2017.pdf", "EE1-2017.pdf", (0, 25), (25, 27), "hybrid_markers", "auto", "Session 1", "EE-1"),
    ("EE-2017-S2", "EE", 2017, "Set 2", "EE GATE papers", "EE2-2017.pdf", "EE2-2017.pdf", (0, 24), (24, 26), "hybrid_markers", "auto", "session 2", "EE-2"),
    ("EE-2016-S1", "EE", 2016, "Set 1", "EE GATE papers", "EE2016.pdf", "EE2016.pdf", (0, 18), (18, 20), "auto", "auto", "Set-6", "EE-1"),
    ("EE-2016-S2", "EE", 2016, "Set 2", "EE GATE papers", "EE2016.pdf", "EE2016.pdf", (20, 35), (35, 37), "auto", "auto", "Set-8", "EE-2"),
    ("EE-2015-S1", "EE", 2015, "Session 1", "EE GATE papers", "EE2015.pdf", "EE2015.pdf", (0, 28), (0, 28), "response_2015", "2015_response", "SESSION", "SESSION"),
    ("EE-2015-S2", "EE", 2015, "Session 2", "EE GATE papers", "EE2015.pdf", "EE2015.pdf", (28, 57), (28, 57), "response_2015", "2015_response", "SESSION", "SESSION"),
    ("EE-2014-S1", "EE", 2014, "Set 1 (Session 1)", "EE GATE papers", "EE2014.pdf", "EE2014.pdf", (0, 22), (22, 23), "auto", "auto", "SESSION", "Answer Keys for EE"),
    ("EE-2014-S2", "EE", 2014, "Set 2 (Session 2)", "EE GATE papers", "EE2014.pdf", "EE2014.pdf", (23, 41), (41, 42), "auto", "auto", "SESSION", "Answer Keys for EE"),
    ("EE-2014-S3", "EE", 2014, "Set 3 (Session 3)", "EE GATE papers", "EE2014.pdf", "EE2014.pdf", (42, 64), (64, 65), "auto", "auto", "SESSION", "Answer Keys for EE"),
    ("EE-2013", "EE", 2013, "Code A", "EE GATE papers", "EE2013.pdf", None, (0, 17), None, "auto", "auto", "SESSION", ""),
    ("EE-2012", "EE", 2012, "Code A", "EE GATE papers", "EE2012.pdf", "EE2012.pdf", (0, 14), (14, 16), "auto", "auto", "Booklet Code", "Answer Key"),
    ("EE-2011", "EE", 2011, "Code A", "EE GATE papers", "EE2011.pdf", None, None, None, "auto", "auto", "", ""),
    ("EE-2010", "EE", 2010, None, "EE GATE papers", "EE2010.pdf", None, None, None, "auto", "auto", "", ""),
    ("EE-2009", "EE", 2009, None, "EE GATE papers", "EE2009.pdf", None, None, None, "auto", "auto", "", ""),
    ("EE-2008", "EE", 2008, None, "EE GATE papers", "EE2008.pdf", None, None, None, "auto", "auto", "", ""),
    ("EE-2007", "EE", 2007, None, "EE GATE papers", "EE2007.pdf", None, None, None, "auto", "auto", "", ""),
]


def discover_all_sources(
    root_dir: Path,
    paper_filter: str | None = None,
    year_filter: int | None = None,
    id_filter: str | None = None,
) -> list[PaperSourceSpec]:
    """Collect verified sources from `CS GATE papers/` + `CS GATE KEYS/` plus any extra `/papers/<PAPER>/<YEAR>/` folders."""
    qp_dir = root_dir / "CS GATE papers"
    ak_dir = root_dir / "CS GATE KEYS"
    specs: list[PaperSourceSpec] = []
    seen_ids: set[str] = set()

    if qp_dir.exists():
        for pid, paper, year, set_label, qp_name, ak_name, qp_guard, ak_guard, hint in _VERIFIED_ENTRIES:
            qp_path = qp_dir / qp_name
            if not qp_path.exists():
                continue
            ak_path = (ak_dir / ak_name) if ak_name else None
            if ak_path and not ak_path.exists():
                raise FileNotFoundError(
                    f"Expected matched answer key {ak_path} for {qp_path}, but file is missing!"
                )
            specs.append(
                PaperSourceSpec(
                    paper_id=pid,
                    paper=paper,
                    year=year,
                    set_label=set_label,
                    qp_path=qp_path,
                    ak_path=ak_path,
                    expected_qp_header=qp_guard,
                    expected_ak_header=ak_guard,
                    layout_hint=hint,
                )
            )
            seen_ids.add(pid)

    for (
        pid,
        paper,
        year,
        set_label,
        rel_dir,
        fname,
        ak_fname,
        qp_pgs,
        ak_pgs,
        hint,
        k_mode,
        qp_guard,
        ak_guard,
    ) in _ECEE_ENTRIES:
        qp_path = root_dir / rel_dir / fname
        if not qp_path.exists():
            continue
        ak_path = (root_dir / rel_dir / ak_fname) if ak_fname else None
        if ak_path and not ak_path.exists():
            raise FileNotFoundError(
                f"Expected matched answer key {ak_path} for {qp_path}, but file is missing!"
            )
        specs.append(
            PaperSourceSpec(
                paper_id=pid,
                paper=paper,
                year=year,
                set_label=set_label,
                qp_path=qp_path,
                ak_path=ak_path,
                expected_qp_header=qp_guard,
                expected_ak_header=ak_guard,
                layout_hint=hint,
                qp_pages=qp_pgs,
                ak_pages=ak_pgs,
                key_mode=k_mode,
            )
        )
        seen_ids.add(pid)

    # Also scan structured /papers/<PAPER>/<YEAR>/ directories for any additional user-added papers
    structured_dir = root_dir / "papers"
    if structured_dir.exists():
        for paper_sub in sorted(structured_dir.iterdir()):
            if not paper_sub.is_dir():
                continue
            p_code = paper_sub.name.upper()
            for year_sub in sorted(paper_sub.iterdir()):
                if not year_sub.is_dir() or not year_sub.name.isdigit():
                    continue
                yr = int(year_sub.name)
                pid = f"{p_code}-{yr}"
                if pid in seen_ids:
                    continue
                qp_path = year_sub / "question-paper.pdf"
                if not qp_path.exists():
                    continue
                ak_path = year_sub / "answer-key.pdf"
                specs.append(
                    PaperSourceSpec(
                        paper_id=pid,
                        paper=p_code,
                        year=yr,
                        set_label=None,
                        qp_path=qp_path,
                        ak_path=ak_path if ak_path.exists() else None,
                    )
                )
                seen_ids.add(pid)

    filtered: list[PaperSourceSpec] = []
    for spec in specs:
        if paper_filter and spec.paper.upper() != paper_filter.upper():
            continue
        if year_filter and spec.year != year_filter:
            continue
        if id_filter and spec.paper_id.upper() != id_filter.upper():
            continue
        filtered.append(spec)

    return filtered
