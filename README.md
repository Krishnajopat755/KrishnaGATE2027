# GATE Practice Portal

Offline-capable, zero-backend GATE practice & exam simulation web application built with **React + Vite + Tailwind CSS + KaTeX**. All exam data comes from static JSON + cropped PNG assets under `public/data/`, and all user attempts, bookmarks, and backups are stored in `localStorage`.

---

## Project Structure

- `CS GATE papers/` & `CS GATE KEYS/` — CS/IT/DA question-paper & answer-key PDFs (verified pairings in `scripts/paper_catalog.py`).
- `EC GATE papers/` & `EE GATE papers/` — EC (2007–2026) and EE (2007–2026) PDFs, including multi-session compendiums and embedded answer keys.
- `papers/<PAPER>/<YEAR>/` — Optional additional paper/key pairs (`question-paper.pdf` and `answer-key.pdf`, e.g. `papers/DA/2026/question-paper.pdf`).
- `scripts/paper_catalog.py` — Exact verified mapping between question papers and answer keys (and explicitly marks unkeyed papers as `ak_path=None`).
- `scripts/ingest.py` — Python ingestion pipeline (`pdfplumber`, `pypdfium2`, `Pillow`, plus batched Windows WinRT OCR for scanned/hybrid PDFs).
- `public/data/<PAPER_ID>.json` — Parsed questions, metadata, auto-tags, parse confidence scores, `hasAnswerKey`, and `answer` (or `null` for Save-Only papers).
- `public/data/images/<PAPER_ID>/` — High-DPI cropped PNG fallback/visual renders for every question.
- `public/data/papers.json` — Manifest index scanned by the web app (allows adding new streams/years/sets without editing React code).
- `public/data/verification-report.md` — Generated count parity, folder pairing audit, & low-confidence report.
- `src/config/scoring.ts` — Single editable constants file controlling 3-hour duration and negative marking rules.

---

## Run Locally

### 1. Install dependencies (first time only)

```bash
npm install
python -m venv --system-site-packages .venv
python -m pip install --target .venv/Lib/site-packages pdfplumber pypdfium2 pypdf pytest
```

### 2. Ingest PDFs into JSON + Question Crops

```bash
.venv/Scripts/python.exe scripts/ingest.py
```

Check `public/data/verification-report.md` afterwards to review question-to-key counts and any low-confidence questions.

### 3. Start the Local Dev Server

```bash
npm run dev
```

Open `http://localhost:5173`.

- While running locally (`npm run dev`), the **Fix Data** page (`#/fix-data`) lets you view each question's cropped PDF image beside its parsed fields (`text`, `options`, `answer`, `marks`, `section`, `subject`, `topic`, `hasVisual`) and click **Save Changes** to write directly back to `public/data/<PAPER_ID>.json`.
- Papers without an answer key (`hasAnswerKey: false`) run in **Save & Continue** practice mode with neutral saved-response tracking and no right/wrong/negative grading until an official key is added.

---

## Add New Papers (e.g., GATE DA 2024, EC, ME)

No frontend code changes are needed to add new papers or years:

1. Create folder `papers/<PAPER>/<YEAR>/` (for example `papers/DA/2024/` or `papers/EC/2026/`), or register custom filenames in `scripts/paper_catalog.py`.
2. Place `question-paper.pdf` (and `answer-key.pdf` if available — omit `answer-key.pdf` if adding a Save-Only practice paper) inside `papers/<PAPER>/<YEAR>/`.
3. Re-run ingestion (for a specific paper/ID or all papers):

```bash
.venv/Scripts/python.exe scripts/ingest.py --paper DA --year 2024
```

4. Inspect low-confidence items via `npm run dev` -> **Fix Data**, then commit the updated `public/data/` files.

---

## Customize Scoring Rules

Edit `src/config/scoring.ts` to adjust:
- `EXAM_DURATION_SECONDS` (default: `10800` / 3 hours)
- `SCORING_RULES.MCQ_NEGATIVE_PENALTY_BY_MARKS` (`1 -> 1/3`, `2 -> 2/3`)
- `SCORING_RULES.MSQ_NEGATIVE_PENALTY` (`0`)
- `SCORING_RULES.NAT_NEGATIVE_PENALTY` (`0`)
- `SCORING_RULES.MTA_AWARDS_FULL_MARKS_TO_ALL` (`true`)

---

## Tests & Production Build

```bash
# Python parser/tagger unit tests
.venv/Scripts/python.exe -m pytest scripts/test_ingest.py

# Frontend scoring, storage, KaTeX & exam UI tests
npm test

# Type-check & production static bundle (outputs to dist/)
npm run build
```

---

## Deploy for Free (Zero Backend Required)

Because the app is 100% static (`dist/`) with client-side `HashRouter`, you can deploy it for free on any static host:

### Option A: Cloudflare Pages (Free, Fast Global CDN)
1. Push your repository to GitHub (make sure `public/data/` JSONs and PNG images are committed, and keep heavy raw PDFs in `papers/` untracked if you want smaller git pushes).
2. In Cloudflare Dashboard -> **Workers & Pages** -> **Create application** -> **Pages** -> **Connect to Git**.
3. Build command: `npm run build`
4. Build output directory: `dist`
5. Click **Save and Deploy**.

### Option B: Vercel (Free Hobby Plan)
1. Run `npm run build` or connect your GitHub repo at `vercel.com/new`.
2. Framework preset: **Vite** | Build command: `npm run build` | Output directory: `dist`.
3. Click **Deploy**.

### Option C: GitHub Pages (Free)
1. Run `npm run build`.
2. Publish the generated `dist/` folder via GitHub Actions (`actions/deploy-pages`) or `npx gh-pages -d dist`.
   (`vite.config.ts` already sets `base: './'` and the app uses `HashRouter`, so relative `/data/...` asset paths and routes work on subpath URLs like `https://<user>.github.io/<repo>/` out of the box.)
