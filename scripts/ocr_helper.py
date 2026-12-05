"""OCR fallback utility for scanned or image-rendered GATE PDF pages."""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from typing import Any


def is_winrt_ocr_available() -> bool:
    return sys.platform == "win32"


def is_tesseract_available() -> bool:
    return shutil.which("tesseract") is not None


def run_ocr_on_images(image_paths: list[Path]) -> dict[str, str]:
    """Return {str(resolved_path): joined_text} using Windows WinRT OCR or Tesseract."""
    boxed = run_ocr_with_boxes_on_images(image_paths)
    return {
        path: "\n".join(line.get("text", "") for line in lines).strip()
        for path, lines in boxed.items()
    }


def run_ocr_with_boxes_on_images(image_paths: list[Path]) -> dict[str, list[dict[str, Any]]]:
    """
    Run local OCR on a batch of PNG/JPEG image paths and return:
    {str(resolved_path): [{"text": str, "x": float, "y": float, "r": float, "b": float}, ...]}.
    """
    if not image_paths:
        return {}

    existing = [str(p.resolve()) for p in image_paths if p.exists()]
    if not existing:
        return {}

    if is_winrt_ocr_available():
        return _run_winrt_ocr_batch(existing)

    if is_tesseract_available():
        results: dict[str, list[dict[str, Any]]] = {}
        for img_path in existing:
            try:
                proc = subprocess.run(
                    ["tesseract", img_path, "stdout", "--psm", "6"],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                if proc.returncode == 0:
                    lines = [
                        {"text": ln.strip(), "x": 0.0, "y": idx * 24.0, "r": 1000.0, "b": (idx + 1) * 24.0}
                        for idx, ln in enumerate(proc.stdout.splitlines())
                        if ln.strip()
                    ]
                    results[img_path] = lines
            except OSError:
                pass
        return results

    return {}


def _run_winrt_ocr_batch(image_paths: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Invoke Windows.Media.Ocr once across a batch of images via FileStream + WinRT IRandomAccessStream."""
    ps_script = r"""
param([string]$InputJsonPath, [string]$OutputJsonPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
    $lang = New-Object Windows.Globalization.Language("en-US")
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}

$raw = Get-Content -Raw -Encoding UTF8 $InputJsonPath | ConvertFrom-Json
$paths = @($raw)
$results = @{}

foreach ($p in $paths) {
    try {
        $fs = [System.IO.File]::OpenRead($p)
        $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
        $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $ocrResult = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $lines = @()
        foreach ($line in $ocrResult.Lines) {
            $minX = 999999.0; $minY = 999999.0; $maxR = 0.0; $maxB = 0.0
            foreach ($w in $line.Words) {
                $br = $w.BoundingRect
                if ($br.X -lt $minX) { $minX = $br.X }
                if ($br.Y -lt $minY) { $minY = $br.Y }
                if (($br.X + $br.Width) -gt $maxR) { $maxR = $br.X + $br.Width }
                if (($br.Y + $br.Height) -gt $maxB) { $maxB = $br.Y + $br.Height }
            }
            if ($maxB -le $minY) { $minX = 0.0; $minY = 0.0; $maxR = 0.0; $maxB = 0.0 }
            $lines += @{
                text = $line.Text
                x = [math]::Round($minX, 1)
                y = [math]::Round($minY, 1)
                r = [math]::Round($maxR, 1)
                b = [math]::Round($maxB, 1)
            }
        }
        $results[$p] = $lines
        $stream.Dispose()
        $fs.Dispose()
    } catch {
        $results[$p] = @()
    }
}

$results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 $OutputJsonPath
"""
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        in_file = tmp / "paths.json"
        out_file = tmp / "ocr.json"
        ps_file = tmp / "run_ocr.ps1"

        in_file.write_text(json.dumps(image_paths), encoding="utf-8")
        ps_file.write_text(ps_script, encoding="utf-8")

        proc = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(ps_file),
                "-InputJsonPath",
                str(in_file),
                "-OutputJsonPath",
                str(out_file),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0 or not out_file.exists():
            return {}
        try:
            raw = out_file.read_text(encoding="utf-8-sig")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                return {}
            normalized: dict[str, list[dict[str, Any]]] = {}
            for k, v in parsed.items():
                if isinstance(v, list):
                    normalized[k] = v
                elif isinstance(v, dict):
                    normalized[k] = [v]
                else:
                    normalized[k] = []
            return normalized
        except Exception:
            return {}
