#!/usr/bin/env python3
"""
codephon/analysis/composer.py

Composition planner for codebases. Analyzes a repository's source files,
selects a curated set, orders them into a narrative arc, and generates
liner notes — structured or poetic.

Usage:
    python analysis/composer.py /path/to/repo
    python analysis/composer.py /path/to/repo --liner-notes
    python analysis/composer.py /path/to/repo --format json
    python analysis/composer.py /path/to/repo --duration 300
"""

import sys
import os
import re
import json
import argparse
from pathlib import Path
from dataclasses import dataclass, field, asdict
from collections import Counter
from typing import Optional

# Allow imports from the same directory
sys.path.insert(0, str(Path(__file__).resolve().parent))

from topology_report import (
    extract_python, extract_generic, build_graph,
    topology_report, classify_genre, dissonance_score, detect_language,
)
from tts_vocals import extract_comments

try:
    import anthropic
    HAS_ANTHROPIC = True
except ImportError:
    HAS_ANTHROPIC = False


# ─── Data structures ─────────────────────────────────────────────────────────

@dataclass
class FileAnalysis:
    path: str
    language: str
    line_count: int
    comment_count: int
    node_count: int
    edge_count: int
    genre: str
    genre_confidence: float
    dissonance: float
    cyclomatic_complexity: int
    max_depth: int
    cycle_count: int
    bridge_count: int
    role: str  # "entry" | "core" | "utility" | "test" | "config"
    imports: list[str] = field(default_factory=list)


@dataclass
class Section:
    name: str  # "Overture", "Exposition", etc.
    files: list[FileAnalysis] = field(default_factory=list)
    duration_seconds: float = 0.0
    transition: str = ""


@dataclass
class CompositionPlan:
    title: str
    sections: list[Section] = field(default_factory=list)
    total_duration: float = 0.0
    dominant_genre: str = ""
    avg_dissonance: float = 0.0
    liner_notes: str = ""


# ─── Constants ────────────────────────────────────────────────────────────────

SOURCE_EXTENSIONS = {".py", ".rs", ".js", ".jsx", ".ts", ".tsx", ".go", ".sh", ".lua"}

SKIP_DIRS = {"node_modules", "vendor", ".git", "__pycache__", "dist", "build",
             ".venv", "venv", "env", ".tox", ".mypy_cache", ".pytest_cache"}

ENTRY_POINT_NAMES = {
    "main.py", "index.js", "index.ts", "index.jsx", "index.tsx",
    "main.go", "main.rs", "app.py", "app.js", "server.py", "server.js",
    "main.jsx", "main.tsx", "cli.py", "run.py",
}

# Patterns for src/main.rs style entry points
ENTRY_POINT_PATHS = {"src/main.rs", "src/lib.rs", "src/index.js", "src/index.ts",
                     "src/main.jsx", "src/main.tsx", "src/App.jsx", "src/App.tsx"}

IMPORT_PATTERNS = {
    "python": [
        r'^\s*import\s+([\w.]+)',
        r'^\s*from\s+([\w.]+)\s+import',
    ],
    "javascript": [
        r'''import\s+.*?from\s+['"](\.[\w./]+)['"]''',
        r'''require\s*\(\s*['"](\.[\w./]+)['"]\s*\)''',
    ],
    "rust": [
        r'^\s*use\s+(crate::[\w:]+)',
        r'^\s*mod\s+(\w+)',
    ],
    "go": [
        r'"(\.[\w/]+)"',
    ],
    "bash": [
        r'^\s*(?:source|\.)\s+([^\s;]+)',
    ],
    "lua": [
        r'require\s*\(\s*["\']([^"\']+)["\']\s*\)',
    ],
}


# ─── 1. Repo Analysis ────────────────────────────────────────────────────────

def _should_skip(path: Path, repo_root: Path) -> bool:
    """Check if a file should be skipped based on path components."""
    rel = path.relative_to(repo_root)
    parts = set(rel.parts)
    if parts & SKIP_DIRS:
        return True
    if ".min." in path.name:
        return True
    return False


def _detect_role(path: Path, repo_root: Path) -> str:
    """Classify a file's role in the codebase."""
    rel = str(path.relative_to(repo_root))
    name = path.name

    # Test files
    if name.startswith("test_") or name.endswith("_test.py") or name.endswith("_test.go"):
        return "test"
    if name.endswith(".test.js") or name.endswith(".test.ts") or name.endswith(".spec.js"):
        return "test"
    if "/test/" in rel or "/tests/" in rel or "/__tests__/" in rel:
        return "test"

    # Config files
    if name in ("config.py", "settings.py", "config.js", "config.ts"):
        return "config"
    if name.startswith("vite.config") or name.startswith("webpack.config"):
        return "config"

    # Entry points
    if name in ENTRY_POINT_NAMES:
        return "entry"
    if rel.replace(os.sep, "/") in ENTRY_POINT_PATHS:
        return "entry"

    # Utility files (heuristic: short, helper-like names)
    if any(kw in name.lower() for kw in ("util", "helper", "common", "shared", "lib")):
        return "utility"

    return "core"


def _extract_imports(source: str, language: str) -> list[str]:
    """Extract import/dependency references from source code."""
    patterns = IMPORT_PATTERNS.get(language, [])
    imports = []
    for pat in patterns:
        for m in re.finditer(pat, source, re.MULTILINE):
            imports.append(m.group(1))
    return imports


def _resolve_import_to_file(imp: str, language: str, file_paths: dict[str, Path]) -> Optional[str]:
    """Try to resolve an import string to a known file in the repo."""
    # Normalize the import to possible file stems
    candidates = []

    if language == "python":
        # "foo.bar" -> "foo/bar.py" or "bar.py"
        parts = imp.split(".")
        candidates.append("/".join(parts) + ".py")
        candidates.append(parts[-1] + ".py")
    elif language in ("javascript",):
        # "./foo/bar" -> "foo/bar.js", "foo/bar.jsx", "foo/bar.ts", "foo/bar.tsx", "foo/bar/index.js"
        clean = imp.lstrip("./")
        for ext in (".js", ".jsx", ".ts", ".tsx"):
            candidates.append(clean + ext)
        candidates.append(clean + "/index.js")
        candidates.append(clean + "/index.ts")
    elif language == "rust":
        parts = imp.replace("crate::", "").split("::")
        candidates.append("/".join(parts) + ".rs")
        candidates.append(parts[-1] + ".rs")
    elif language == "bash":
        candidates.append(imp.split("/")[-1])
    elif language == "lua":
        candidates.append(imp.replace(".", "/") + ".lua")

    # Match against known files
    for candidate in candidates:
        norm = candidate.lower()
        for stem, fpath in file_paths.items():
            if stem.lower().endswith(norm):
                return str(fpath)
    return None


def analyze_repo(path: str, max_files: int = 12) -> list[FileAnalysis]:
    """Walk a repository and analyze all source files."""
    repo_root = Path(path).resolve()
    if not repo_root.is_dir():
        print(f"error: {path} is not a directory", file=sys.stderr)
        return []

    # Collect all source files
    source_files = []
    for f in sorted(repo_root.rglob("*")):
        if f.is_file() and f.suffix in SOURCE_EXTENSIONS and not _should_skip(f, repo_root):
            source_files.append(f)

    if not source_files:
        print("  No source files found.", file=sys.stderr)
        return []

    # Build a lookup of relative paths for import resolution
    file_paths = {}
    for f in source_files:
        rel = str(f.relative_to(repo_root))
        file_paths[rel] = f

    analyses = []
    for f in source_files:
        try:
            source = f.read_text(errors="replace")
        except Exception:
            continue

        language = detect_language(str(f))
        lines = source.split("\n")
        line_count = len(lines)

        # Extract nodes/edges
        if language == "python":
            nodes, edges, err = extract_python(source)
            if err:
                nodes, edges, _ = extract_generic(source, language)
        else:
            nodes, edges, _ = extract_generic(source, language)

        # Build graph and run topology
        G = build_graph(nodes, edges)
        topo = topology_report(G, nodes, edges)
        genre_info = classify_genre(topo, source, language)
        diss = dissonance_score(topo)

        # Comments
        comments = extract_comments(source, language)

        # Imports
        raw_imports = _extract_imports(source, language)
        resolved = []
        for imp in raw_imports:
            resolved_path = _resolve_import_to_file(imp, language, file_paths)
            if resolved_path:
                resolved.append(resolved_path)

        role = _detect_role(f, repo_root)
        rel_path = str(f.relative_to(repo_root))

        analyses.append(FileAnalysis(
            path=rel_path,
            language=language,
            line_count=line_count,
            comment_count=len(comments),
            node_count=topo.get("node_count", 0),
            edge_count=topo.get("edge_count", 0),
            genre=genre_info["genre"],
            genre_confidence=genre_info["confidence"],
            dissonance=diss,
            cyclomatic_complexity=topo.get("cyclomatic_complexity", 1),
            max_depth=topo.get("max_depth", 0),
            cycle_count=topo.get("cycle_count", 0),
            bridge_count=topo.get("bridge_count", 0),
            role=role,
            imports=resolved,
        ))

    return analyses


# ─── 2. Composition Planning ─────────────────────────────────────────────────

def plan_composition(analyses: list[FileAnalysis], target_duration: float = 240.0) -> CompositionPlan:
    """Select and order files into a narrative arc."""
    if not analyses:
        return CompositionPlan(title="(empty)", liner_notes="No source files found.")

    # Derive title from the repo directory
    first_path = Path(analyses[0].path)
    # Use the repo root name (caller should provide relative paths)
    title = "Untitled"

    # ── Selection ──
    selected = []
    used_paths = set()

    # 1. Entry point (always first)
    entries = [a for a in analyses if a.role == "entry"]
    if entries:
        entry = max(entries, key=lambda a: a.node_count)
        selected.append(entry)
        used_paths.add(entry.path)

    # 2. Highest dissonance files (dramatic tension)
    by_dissonance = sorted(
        [a for a in analyses if a.path not in used_paths],
        key=lambda a: a.dissonance, reverse=True
    )
    for a in by_dissonance[:3]:
        if a.path not in used_paths:
            selected.append(a)
            used_paths.add(a.path)

    # 3. Most connected files (core)
    by_edges = sorted(
        [a for a in analyses if a.path not in used_paths],
        key=lambda a: a.edge_count + a.node_count, reverse=True
    )
    for a in by_edges[:3]:
        if a.path not in used_paths:
            selected.append(a)
            used_paths.add(a.path)

    # 4. Files with unique genres (variety)
    seen_genres = {a.genre for a in selected}
    for a in analyses:
        if a.path not in used_paths and a.genre not in seen_genres:
            selected.append(a)
            used_paths.add(a.path)
            seen_genres.add(a.genre)
            if len(selected) >= 10:
                break

    # 5. One test file for the coda
    tests = [a for a in analyses if a.role == "test" and a.path not in used_paths]
    if tests:
        selected.append(tests[0])
        used_paths.add(tests[0].path)

    # Fill remaining slots up to max
    remaining = [a for a in analyses if a.path not in used_paths]
    remaining.sort(key=lambda a: a.node_count + a.edge_count, reverse=True)
    for a in remaining:
        if len(selected) >= 12:
            break
        selected.append(a)

    # Small repo: just include everything
    if len(analyses) <= 3:
        selected = list(analyses)

    # ── Ordering into sections ──
    entries_sel = [a for a in selected if a.role == "entry"]
    tests_sel = [a for a in selected if a.role == "test"]
    utilities = [a for a in selected if a.role in ("utility", "config") and a not in entries_sel]
    core = [a for a in selected if a not in entries_sel and a not in tests_sel and a not in utilities]

    # Sort core by dissonance (rising action)
    core.sort(key=lambda a: a.dissonance)

    # Split core into exposition (low dissonance), development (mid), climax (highest)
    if len(core) >= 3:
        split1 = len(core) // 3
        split2 = 2 * len(core) // 3
        exposition_files = core[:split1]
        development_files = core[split1:split2]
        climax_files = core[split2:]
    elif len(core) == 2:
        exposition_files = [core[0]]
        development_files = []
        climax_files = [core[1]]
    elif len(core) == 1:
        exposition_files = []
        development_files = []
        climax_files = core
    else:
        exposition_files = []
        development_files = []
        climax_files = []

    # Build sections
    sections = []

    if entries_sel:
        sections.append(Section(name="Overture", files=entries_sel))

    if exposition_files or utilities:
        sections.append(Section(
            name="Exposition",
            files=utilities + exposition_files,
        ))

    if development_files:
        sections.append(Section(name="Development", files=development_files))

    if climax_files:
        sections.append(Section(name="Climax", files=climax_files))

    # Resolution: pick the lowest-dissonance utility or config not yet used
    resolution_candidates = [a for a in utilities if a not in (exposition_files + development_files + climax_files)]
    if resolution_candidates:
        sections.append(Section(name="Resolution", files=[resolution_candidates[0]]))

    if tests_sel:
        sections.append(Section(name="Coda", files=tests_sel))

    # ── Duration allocation ──
    # Weight each section by total complexity (cyclomatic_complexity * node_count)
    section_weights = {
        "Overture": 1.0,
        "Exposition": 1.2,
        "Development": 1.8,
        "Climax": 2.0,
        "Resolution": 0.8,
        "Coda": 0.5,
    }

    total_complexity = 0
    for sec in sections:
        weight = section_weights.get(sec.name, 1.0)
        sec_complexity = sum(max(a.cyclomatic_complexity, 1) * max(a.node_count, 1) for a in sec.files)
        sec._raw_weight = sec_complexity * weight  # type: ignore
        total_complexity += sec._raw_weight  # type: ignore

    if total_complexity == 0:
        total_complexity = 1

    for sec in sections:
        proportion = sec._raw_weight / total_complexity  # type: ignore
        sec.duration_seconds = round(max(proportion * target_duration, 15), 1)
        del sec._raw_weight  # type: ignore

    # Transitions
    for i, sec in enumerate(sections):
        if i < len(sections) - 1:
            next_sec = sections[i + 1]
            cur_genre = sec.files[-1].genre if sec.files else "unknown"
            next_genre = next_sec.files[0].genre if next_sec.files else "unknown"
            if cur_genre != next_genre:
                sec.transition = f"key change: {cur_genre} -> {next_genre}"
            else:
                cur_diss = sec.files[-1].dissonance if sec.files else 0
                next_diss = next_sec.files[0].dissonance if next_sec.files else 0
                if next_diss > cur_diss:
                    sec.transition = f"tension rises: {cur_diss:.2f} -> {next_diss:.2f}"
                elif next_diss < cur_diss:
                    sec.transition = f"tension resolves: {cur_diss:.2f} -> {next_diss:.2f}"
                else:
                    sec.transition = "steady"
        else:
            sec.transition = "fine."

    # Aggregate stats
    all_files = [a for sec in sections for a in sec.files]
    genre_counts = Counter(a.genre for a in all_files)
    dominant_genre = genre_counts.most_common(1)[0][0] if genre_counts else "unknown"
    avg_diss = sum(a.dissonance for a in all_files) / len(all_files) if all_files else 0

    plan = CompositionPlan(
        title=title,
        sections=sections,
        total_duration=sum(s.duration_seconds for s in sections),
        dominant_genre=dominant_genre,
        avg_dissonance=round(avg_diss, 3),
    )
    return plan


# ─── 3. Liner Notes ──────────────────────────────────────────────────────────

def _movement_label(index: int) -> str:
    """Roman numeral movement label."""
    numerals = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]
    return numerals[index] if index < len(numerals) else str(index + 1)


def _describe_file(fa: FileAnalysis) -> str:
    """One-line structured description of a file."""
    parts = [f"{fa.genre}, {fa.dissonance:.2f} dissonance"]
    parts.append(f"{fa.node_count} functions")
    if fa.cycle_count:
        parts.append(f"{fa.cycle_count} cycles")
    if fa.bridge_count:
        parts.append(f"{fa.bridge_count} bridges")
    if fa.max_depth > 2:
        parts.append(f"depth {fa.max_depth}")
    return ", ".join(parts)


def generate_liner_notes(plan: CompositionPlan, analyses: list[FileAnalysis]) -> str:
    """Generate liner notes for a composition plan.

    Always produces structured notes. If ANTHROPIC_API_KEY is set,
    also generates enhanced poetic liner notes via Claude.
    """
    lines = []
    movement_num = 0

    for sec in plan.sections:
        lines.append(f"\n--- {sec.name} ---")
        for fa in sec.files:
            movement_num += 1
            label = _movement_label(movement_num - 1)
            name = Path(fa.path).name
            desc = _describe_file(fa)
            lines.append(f"  Movement {label}: {name} ({desc})")

        if sec.transition and sec.transition != "fine.":
            lines.append(f"  >> {sec.transition}")

    lines.append(f"\n  Duration: {plan.total_duration:.0f}s")
    lines.append(f"  Dominant genre: {plan.dominant_genre}")
    lines.append(f"  Average dissonance: {plan.avg_dissonance:.3f}")

    structured_notes = "\n".join(lines)

    # Enhanced poetic notes via Claude
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if api_key and HAS_ANTHROPIC:
        try:
            notes = _generate_poetic_notes(plan, analyses, structured_notes)
            if notes:
                return notes
        except Exception as e:
            print(f"  warning: poetic notes generation failed ({e})", file=sys.stderr)

    return structured_notes


def _generate_poetic_notes(plan: CompositionPlan, analyses: list[FileAnalysis], structured: str) -> Optional[str]:
    """Use Claude to generate album-style liner notes."""
    client = anthropic.Anthropic()

    file_summaries = []
    for sec in plan.sections:
        for fa in sec.files:
            file_summaries.append(
                f"- {fa.path}: {fa.genre} ({fa.dissonance:.2f} dissonance), "
                f"{fa.node_count} nodes, {fa.edge_count} edges, role={fa.role}"
            )

    prompt = f"""You are writing album liner notes for a musical composition generated from source code.

Title: {plan.title}
Dominant genre: {plan.dominant_genre}
Duration: {plan.total_duration:.0f} seconds
Average dissonance: {plan.avg_dissonance:.3f}

Sections and movements:
{structured}

File summaries:
{chr(10).join(file_summaries)}

Write album-style liner notes. Include:
1. A poetic title for the album (keep the working title in parentheses)
2. A brief narrative description of the journey through the codebase
3. Track listing with one evocative sentence per movement
4. A closing note about the overall character

Style: literate, warm, technically aware but not dry. Think Eno writing about software.
Keep it under 400 words. No markdown headers — use plain text with spacing."""

    response = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=1500,
        messages=[{"role": "user", "content": prompt}],
    )

    text = response.content[0].text.strip()
    return text if text else None


# ─── 4. CLI ──────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description="codephon composer: plan a musical composition from a codebase"
    )
    parser.add_argument("repo", help="Path to repository root")
    parser.add_argument("--max-files", type=int, default=12,
                        help="Maximum files to include (default: 12)")
    parser.add_argument("--duration", type=float, default=240,
                        help="Target duration in seconds (default: 240)")
    parser.add_argument("--liner-notes", action="store_true",
                        help="Generate liner notes")
    parser.add_argument("--format", choices=["text", "json"], default="text",
                        help="Output format")
    args = parser.parse_args()

    repo_path = Path(args.repo).resolve()
    repo_name = repo_path.name

    print(f"\n{'='*60}", file=sys.stderr)
    print(f"  codephon composer: analyzing {repo_name}", file=sys.stderr)
    print(f"{'='*60}\n", file=sys.stderr)

    # Analyze
    print(f"  Scanning source files...", file=sys.stderr)
    analyses = analyze_repo(str(repo_path), max_files=args.max_files)
    if not analyses:
        print("  No source files found.", file=sys.stderr)
        sys.exit(1)
    print(f"  Found {len(analyses)} source files.", file=sys.stderr)

    # Plan
    print(f"  Planning composition (target {args.duration}s)...", file=sys.stderr)
    plan = plan_composition(analyses, target_duration=args.duration)
    plan.title = repo_name

    # Liner notes
    if args.liner_notes or args.format == "text":
        print(f"  Generating liner notes...", file=sys.stderr)
        plan.liner_notes = generate_liner_notes(plan, analyses)

    # Output
    if args.format == "json":
        output = {
            "title": plan.title,
            "total_duration": plan.total_duration,
            "dominant_genre": plan.dominant_genre,
            "avg_dissonance": plan.avg_dissonance,
            "sections": [
                {
                    "name": sec.name,
                    "duration_seconds": sec.duration_seconds,
                    "transition": sec.transition,
                    "files": [asdict(fa) for fa in sec.files],
                }
                for sec in plan.sections
            ],
            "all_files": [asdict(a) for a in analyses],
        }
        if plan.liner_notes:
            output["liner_notes"] = plan.liner_notes
        print(json.dumps(output, indent=2))
    else:
        _print_text(plan, analyses)


def _print_text(plan: CompositionPlan, analyses: list[FileAnalysis]):
    """Print a human-readable composition plan."""
    print(f"\n{'='*60}")
    print(f"  {plan.title}")
    print(f"  {plan.dominant_genre} | {plan.total_duration:.0f}s | "
          f"dissonance {plan.avg_dissonance:.3f}")
    print(f"{'='*60}")

    movement_num = 0
    for sec in plan.sections:
        print(f"\n  [{sec.name}]  ({sec.duration_seconds:.0f}s)")
        print(f"  {'─'*40}")
        for fa in sec.files:
            movement_num += 1
            label = _movement_label(movement_num - 1)
            name = Path(fa.path).name
            bar_len = int(fa.dissonance * 20)
            bar = "█" * bar_len + "░" * (20 - bar_len)
            print(f"    {label:>4}. {name:<25} {fa.genre:<20} [{bar}] {fa.dissonance:.2f}")
            print(f"          {fa.node_count} nodes, {fa.edge_count} edges, "
                  f"cc={fa.cyclomatic_complexity}, {fa.line_count} lines")

        if sec.transition and sec.transition != "fine.":
            print(f"    >> {sec.transition}")

    print(f"\n  All files analyzed ({len(analyses)}):")
    for a in sorted(analyses, key=lambda x: x.dissonance, reverse=True):
        marker = "*" if any(a in sec.files for sec in plan.sections) else " "
        print(f"    {marker} {a.path:<40} {a.genre:<18} d={a.dissonance:.2f}  [{a.role}]")

    if plan.liner_notes:
        print(f"\n{'='*60}")
        print("  LINER NOTES")
        print(f"{'='*60}")
        print(plan.liner_notes)

    print()


if __name__ == "__main__":
    main()
