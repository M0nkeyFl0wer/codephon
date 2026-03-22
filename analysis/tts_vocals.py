#!/usr/bin/env python3
"""
codephon/analysis/tts_vocals.py

Extract comments from source code, rewrite them as genre-appropriate lyrics
using Claude, then synthesize with open-source TTS (Kokoro, Piper, or Coqui).

The synthesized vocals are mixed over the codephon instrumental score as a WAV.

Pipeline:
    source.py → extract comments → Claude rewrites as lyrics (genre-aware)
              → TTS synthesis → mix with instrumental WAV → output.wav

Usage:
    # List available TTS backends
    python tts_vocals.py --list-backends

    # Narrate a file (auto-detect genre)
    python tts_vocals.py narrate source.py --instrumental score.wav --output mixed.wav

    # Just generate lyrics (no audio)
    python tts_vocals.py lyrics source.py --genre techno

    # Just synthesize (use pre-generated lyrics)
    python tts_vocals.py synth lyrics.txt --output vocals.wav --backend kokoro

Requirements:
    pip install anthropic numpy scipy

Optional TTS backends (install one):
    pip install kokoro-onnx           # Kokoro (recommended, Apache 2.0)
    pip install piper-tts             # Piper (fast, local)
    pip install TTS                   # Coqui XTTS-v2 (high quality, slower)
"""

import re
import sys
import json
import argparse
import textwrap
from pathlib import Path
from dataclasses import dataclass
from typing import Optional

try:
    import anthropic
    HAS_ANTHROPIC = True
except ImportError:
    HAS_ANTHROPIC = False

try:
    import numpy as np
    import scipy.io.wavfile as wavfile
    HAS_AUDIO = True
except ImportError:
    HAS_AUDIO = False


# ─── Comment extraction ───────────────────────────────────────────────────────

COMMENT_PATTERNS = {
    "python":     [r'#\s*(.+)$', r'"""([\s\S]*?)"""', r"'''([\s\S]*?)'''"],
    "rust":       [r'//\s*(.+)$', r'/\*\*([\s\S]*?)\*/'],
    "javascript": [r'//\s*(.+)$', r'/\*([\s\S]*?)\*/'],
    "go":         [r'//\s*(.+)$', r'/\*([\s\S]*?)\*/'],
    "bash":       [r'#\s*(.+)$'],
    "lua":        [r'--\s*(.+)$', r'--\[\[([\s\S]*?)\]\]'],
}

EXT_LANG = {
    ".py": "python", ".rs": "rust", ".js": "javascript",
    ".ts": "javascript", ".go": "go", ".sh": "bash",
    ".bash": "bash", ".lua": "lua",
}


@dataclass
class Comment:
    text: str
    line: int
    kind: str  # "inline" | "docstring" | "block"


def extract_comments(source: str, language: str) -> list[Comment]:
    comments = []
    patterns = COMMENT_PATTERNS.get(language, COMMENT_PATTERNS["python"])

    for i, line in enumerate(source.split("\n")):
        for pat in patterns[:1]:  # inline comments first
            m = re.search(pat, line)
            if m:
                text = m.group(1).strip()
                if text and len(text) > 3:  # skip trivial
                    comments.append(Comment(text=text, line=i+1, kind="inline"))

    # Block comments / docstrings
    for pat in patterns[1:]:
        for m in re.finditer(pat, source, re.MULTILINE):
            text = m.group(1).strip()
            if text and len(text) > 10:
                line = source[:m.start()].count("\n") + 1
                comments.append(Comment(text=text, line=line, kind="docstring"))

    # Deduplicate, sort by line
    seen = set()
    unique = []
    for c in sorted(comments, key=lambda c: c.line):
        if c.text not in seen:
            seen.add(c.text)
            unique.append(c)
    return unique


# ─── Genre-aware lyric rewriting via Claude ───────────────────────────────────

GENRE_LYRIC_PROMPTS = {
    "techno": """You are writing lyrics for a techno track. 
Short, terse, plosive. Maximum 8 words per line. 
Imperative mood. No metaphors — just hard declarative statements.
Example: 'fetch all items from the database' → 'pull. everything. now.'""",

    "ambient": """You are writing lyrics for an ambient/drone piece.
Long, flowing, meditative. Let syllables stretch. 
Make functional descriptions feel vast and timeless.
Example: 'initialize the connection pool' → 'reaching out / into the quiet / waiting for reply'""",

    "minimalist classical": """You are writing lyrics for a minimalist classical piece (Reich, Glass).
Repetitive, precise, slightly hypnotic. Short phrases that could repeat.
Example: 'merge channels into output' → 'merge / merge the channels / into / into the output'""",

    "jazz": """You are writing lyrics for a jazz vocal piece.
Syncopated feel, conversational, a little oblique.
Example: 'coroutine yields to transformer' → 'stepping back now / let the other one talk / I'll come back around'""",

    "dub": """You are writing lyrics for a dub/reggae piece.
Spacious, echo-friendly, philosophical.
Example: 'process each log file in parallel' → 'everything runs / at the same time / everywhere'""",

    "free jazz": """You are writing lyrics for a free jazz piece.
Fragmented, anxious, contradictory. The code is complex and so are you.
Example: 'nested conditional inside loop inside function' → 
'if yes then maybe / no wait check again / deeper deeper / is this right'""",

    "chamber music": """You are writing lyrics for a chamber music piece.
Elegant, slightly formal, precise but warm.
Example: 'parse configuration from input string' → 
'reading the instructions / line by careful line / building something / that will hold'""",

    "noise": """You are writing lyrics for a harsh noise piece.
Dissonant, fragmented, almost incomprehensible — because the code is too.
Very short bursts. Fragments only.
Example: 'global state mutation inside callback inside loop' → 'wrong / all wrong / again / why'""",
}


def rewrite_as_lyrics(comments: list[Comment], genre: str, language: str) -> list[dict]:
    """Use Claude to rewrite comments as genre-appropriate lyrics."""
    if not HAS_ANTHROPIC:
        # Fallback: return comments as-is
        return [{"original": c.text, "lyric": c.text, "line": c.line} for c in comments]

    client = anthropic.Anthropic()
    style = GENRE_LYRIC_PROMPTS.get(genre, GENRE_LYRIC_PROMPTS["chamber music"])

    # Batch comments into a single call
    comments_json = json.dumps([{"line": c.line, "text": c.text} for c in comments], indent=2)

    response = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=2000,
        system=f"""{style}

You will receive a JSON array of code comments from a {language} program.
Rewrite each as a lyric in the style above.
Return ONLY a JSON array with the same structure, adding a "lyric" field to each item.
No other output. No markdown fences.""",
        messages=[{"role": "user", "content": comments_json}],
    )

    try:
        text = response.content[0].text.strip()
        # Strip potential fences
        text = re.sub(r'^```json\s*|```\s*$', '', text, flags=re.MULTILINE).strip()
        return json.loads(text)
    except (json.JSONDecodeError, IndexError) as e:
        print(f"  warning: lyric rewrite failed ({e}), using originals", file=sys.stderr)
        return [{"original": c.text, "lyric": c.text, "line": c.line} for c in comments]


# ─── TTS backends ─────────────────────────────────────────────────────────────

def list_backends():
    backends = {
        "kokoro": "Kokoro ONNX (Apache 2.0) — recommended. pip install kokoro-onnx",
        "piper":  "Piper TTS (MIT) — fast, local. pip install piper-tts",
        "coqui":  "Coqui XTTS-v2 (CPML) — high quality. pip install TTS",
        "espeak": "eSpeak-NG (GPL) — robotic but zero-install. system package",
        "browser":"Web Speech API — browser only, no install",
    }
    print("\nAvailable TTS backends:\n")
    for name, desc in backends.items():
        try:
            if name == "kokoro":   import kokoro_onnx; status = "✓ installed"
            elif name == "piper":  import piper; status = "✓ installed"
            elif name == "coqui":  import TTS; status = "✓ installed"
            elif name == "espeak": import subprocess; subprocess.run(["espeak","--version"],
                capture_output=True, check=True); status = "✓ installed"
            else: status = "browser only"
        except Exception:
            status = "not installed"
        print(f"  {name:10} {status:20} {desc}")
    print()


def synthesize_kokoro(text: str, output_path: Path, voice: str = "af_bella") -> bool:
    try:
        from kokoro_onnx import Kokoro
        import soundfile as sf
        models_dir = Path(__file__).parent.parent / "models"
        k = Kokoro(str(models_dir / "kokoro-v0_19.onnx"), str(models_dir / "voices.bin"))
        samples, sr = k.create(text, voice=voice, speed=0.9, lang="en-us")
        sf.write(str(output_path), samples, sr)
        return True
    except Exception as e:
        print(f"  kokoro error: {e}", file=sys.stderr)
        return False


def synthesize_piper(text: str, output_path: Path, voice: str = "en_US-lessac-medium") -> bool:
    try:
        import subprocess
        result = subprocess.run(
            ["piper", "--model", voice, "--output_file", str(output_path)],
            input=text.encode(),
            capture_output=True,
        )
        return result.returncode == 0
    except Exception as e:
        print(f"  piper error: {e}", file=sys.stderr)
        return False


def synthesize_coqui(text: str, output_path: Path, model: str = "tts_models/en/ljspeech/tacotron2-DDC") -> bool:
    try:
        from TTS.api import TTS
        tts = TTS(model)
        tts.tts_to_file(text=text, file_path=str(output_path))
        return True
    except Exception as e:
        print(f"  coqui error: {e}", file=sys.stderr)
        return False


def synthesize_espeak(text: str, output_path: Path) -> bool:
    try:
        import subprocess
        result = subprocess.run(
            ["espeak", "-w", str(output_path), "--speed=130", text],
            capture_output=True,
        )
        return result.returncode == 0
    except Exception as e:
        print(f"  espeak error: {e}", file=sys.stderr)
        return False


def synthesize(text: str, output_path: Path, backend: str = "auto") -> bool:
    """Try backends in order of quality until one works."""
    if backend == "auto":
        for b in ["kokoro", "piper", "coqui", "espeak"]:
            if synthesize(text, output_path, b):
                return True
        print("  error: no TTS backend available", file=sys.stderr)
        return False

    dispatch = {
        "kokoro": synthesize_kokoro,
        "piper":  synthesize_piper,
        "coqui":  synthesize_coqui,
        "espeak": synthesize_espeak,
    }
    fn = dispatch.get(backend)
    if not fn:
        print(f"  unknown backend: {backend}", file=sys.stderr)
        return False
    return fn(text, output_path)


# ─── Audio mixing ─────────────────────────────────────────────────────────────

def mix_vocals_over_instrumental(
    instrumental_path: Path,
    vocals_path: Path,
    output_path: Path,
    vocals_gain: float = 0.7,
    instrumental_gain: float = 0.5,
):
    """
    Mix vocals WAV over instrumental WAV.
    Vocals are placed at evenly spaced intervals across the instrumental.
    """
    if not HAS_AUDIO:
        print("error: numpy+scipy required for mixing", file=sys.stderr)
        return False

    sr_i, inst = wavfile.read(str(instrumental_path))
    sr_v, vox  = wavfile.read(str(vocals_path))

    # Normalize to float
    inst = inst.astype(np.float32) / 32768.0
    vox  = vox.astype(np.float32)  / 32768.0

    # Mono → stereo if needed
    if inst.ndim == 1: inst = np.stack([inst, inst], axis=1)
    if vox.ndim  == 1: vox  = np.stack([vox,  vox],  axis=1)

    # Resample vocals to match instrumental sample rate if needed
    if sr_v != sr_i:
        from scipy.signal import resample
        new_len = int(len(vox) * sr_i / sr_v)
        vox = resample(vox, new_len)

    # Pad shorter to match longer
    max_len = max(len(inst), len(vox))
    if len(inst) < max_len:
        inst = np.pad(inst, ((0, max_len - len(inst)), (0, 0)))
    if len(vox) < max_len:
        vox  = np.pad(vox,  ((0, max_len - len(vox)),  (0, 0)))

    mixed = inst * instrumental_gain + vox * vocals_gain
    mixed = np.clip(mixed * 32768, -32768, 32767).astype(np.int16)

    wavfile.write(str(output_path), sr_i, mixed)
    print(f"  Mixed: {output_path}")
    return True


# ─── Main commands ────────────────────────────────────────────────────────────

def cmd_lyrics(args):
    source = Path(args.source)
    language = EXT_LANG.get(source.suffix, "python")
    text = source.read_text(errors="replace")
    comments = extract_comments(text, language)

    if not comments:
        print("  No comments found in source file.")
        return

    genre = args.genre or "chamber music"
    print(f"  Found {len(comments)} comments  language={language}  genre={genre}")

    lyrics = rewrite_as_lyrics(comments, genre, language)

    print(f"\n  {'─'*50}")
    for item in lyrics:
        print(f"\n  line {item.get('line',0):4}  original: {item.get('text','')[:60]}")
        print(f"           lyric:    {item.get('lyric','')}")

    if args.output:
        out = Path(args.output)
        out.write_text(
            "\n\n".join(item.get("lyric", "") for item in lyrics)
        )
        print(f"\n  Lyrics written: {out}")


def cmd_narrate(args):
    source = Path(args.source)
    language = EXT_LANG.get(source.suffix, "python")
    text = source.read_text(errors="replace")
    comments = extract_comments(text, language)

    if not comments:
        print("  No comments found.")
        return

    # Auto-detect genre from topology if not specified
    genre = args.genre
    if not genre:
        try:
            from topology_report import (
                extract_python, extract_generic, build_graph,
                topology_report, classify_genre
            )
            if language == "python":
                nodes, edges, _ = extract_python(text)
            else:
                nodes, edges, _ = extract_generic(text, language)
            G = build_graph(nodes, edges)
            topo = topology_report(G, nodes, edges)
            genre_info = classify_genre(topo, text, language)
            genre = genre_info["genre"]
            print(f"  Auto-detected genre: {genre}")
        except Exception:
            genre = "chamber music"

    lyrics = rewrite_as_lyrics(comments, genre, language)
    lyrics_text = "\n\n".join(item.get("lyric", "") for item in lyrics)

    # Synthesize
    vocals_path = Path("/tmp/codephon_vocals.wav")
    print(f"  Synthesizing vocals ({args.backend})...")
    ok = synthesize(lyrics_text, vocals_path, args.backend)
    if not ok:
        print("  TTS failed. Lyrics only:")
        print(lyrics_text)
        return

    if args.instrumental:
        print("  Mixing vocals over instrumental...")
        mix_vocals_over_instrumental(
            Path(args.instrumental), vocals_path, Path(args.output),
            vocals_gain=args.vocals_gain,
            instrumental_gain=args.instrumental_gain,
        )
    else:
        import shutil
        shutil.copy(vocals_path, args.output)
        print(f"  Vocals only: {args.output}")


def main():
    parser = argparse.ArgumentParser(description="codephon vocals: comments as lyrics")
    parser.add_argument("--list-backends", action="store_true")
    sub = parser.add_subparsers(dest="cmd")

    lyr = sub.add_parser("lyrics", help="Rewrite comments as genre-aware lyrics")
    lyr.add_argument("source")
    lyr.add_argument("--genre", help="Override genre detection")
    lyr.add_argument("--output", help="Save lyrics to file")

    nar = sub.add_parser("narrate", help="Full pipeline: comments → lyrics → TTS → mix")
    nar.add_argument("source")
    nar.add_argument("--instrumental", help="Instrumental WAV to mix over")
    nar.add_argument("--output", default="narrated.wav")
    nar.add_argument("--genre", help="Override genre detection")
    nar.add_argument("--backend", default="auto",
                     choices=["auto","kokoro","piper","coqui","espeak"])
    nar.add_argument("--vocals-gain", type=float, default=0.7)
    nar.add_argument("--instrumental-gain", type=float, default=0.5)

    args = parser.parse_args()

    if args.list_backends:
        list_backends()
        return

    if not args.cmd:
        parser.print_help()
        return

    print(f"\n{'═'*55}")
    print(f"  codephon vocals — {args.cmd}")
    print(f"{'═'*55}\n")

    if args.cmd == "lyrics":   cmd_lyrics(args)
    elif args.cmd == "narrate": cmd_narrate(args)


if __name__ == "__main__":
    main()
