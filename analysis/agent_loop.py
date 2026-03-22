#!/usr/bin/env python3
"""
codephon/analysis/agent_loop.py

Agent editing loop: uses topology + dissonance as gradient signal,
sends to Claude for refactoring suggestions, re-evaluates.

Requires: anthropic, networkx
Optional: ripser, numpy (for persistent homology)

Usage:
    python agent_loop.py path/to/code.py
    python agent_loop.py path/to/code.rs --max-iterations 3 --target-dissonance 0.15
"""

import os
import sys
import json
import argparse
from pathlib import Path

try:
    import anthropic
except ImportError:
    print("error: anthropic package required. pip install anthropic", file=sys.stderr)
    sys.exit(1)

sys.path.insert(0, str(Path(__file__).parent))
from topology_report import (
    extract_python, extract_generic, build_graph,
    topology_report, dissonance_score, classify_genre, detect_language
)


SYSTEM_PROMPT = """You are a code refactoring agent with expertise in algebraic topology
applied to software architecture. You receive source code alongside a topology report
describing its call graph structure.

Your job is to suggest concrete, minimal refactorings that reduce the dissonance score —
a measure derived from:
- H₁ cycles (circular dependencies → harmonic tension)
- Bridge edges (fragile single-connection paths → thin voice leading)
- Isolated nodes (unreachable dead code → silence gaps)
- Cyclomatic complexity (nested branching → frantic tempo)

Think of the code as a musical score. Your goal is to make it more consonant:
- Resolve cycles (extract interfaces, invert dependencies)
- Strengthen bridges (add redundant paths or acknowledge intentional narrow interfaces)
- Remove or connect isolated nodes
- Reduce nesting (extract functions, flatten conditionals)

Return your response as JSON with this structure:
{
  "analysis": "brief description of the main dissonance sources",
  "genre_current": "what genre the code sounds like now",
  "genre_target": "what genre it should sound like after refactoring",
  "suggestions": [
    {
      "type": "remove_cycle | strengthen_bridge | connect_isolated | reduce_nesting | extract_function | invert_dependency",
      "target": "function or module name",
      "description": "what to do and why",
      "before": "relevant code snippet",
      "after": "refactored code snippet",
      "expected_dissonance_delta": -0.05
    }
  ],
  "full_refactor": "complete refactored source if changes are small enough"
}"""


def build_prompt(source, language, topo, genre, dissonance):
    return f"""Source language: {language}
Current dissonance score: {dissonance} (0=consonant, 1=maximum dissonance)
Current genre: {genre['genre']} ({genre['reason']})

Topology report:
- Functions: {topo.get('node_count', 0)}
- Cyclomatic complexity: {topo.get('cyclomatic_complexity', 1)}
- H₁ cycles: {topo.get('cycle_count', 0)}
- Bridge edges: {topo.get('bridge_count', 0)}
- Isolated nodes: {topo.get('isolated_count', 0)}
- Cycles detected: {json.dumps(topo.get('cycles', [])[:5])}
- Bridge edges: {json.dumps(topo.get('bridges', [])[:5])}

Source code:
```{language}
{source}
```

Analyze the dissonance sources and suggest refactorings to make this code more consonant.
If the genre is "free jazz" or "noise", aim for something more structured.
If the genre is already "techno" or "ambient", suggest only minimal refinements."""


def run_iteration(client, source, language, iteration):
    if language == "python":
        nodes, edges, err = extract_python(source)
        if err:
            nodes, edges, _ = extract_generic(source, language)
    else:
        nodes, edges, _ = extract_generic(source, language)

    G = build_graph(nodes, edges)
    topo = topology_report(G, nodes, edges)
    genre = classify_genre(topo, source, language)
    dissonance = dissonance_score(topo)

    print(f"\n  Iteration {iteration}")
    print(f"  Dissonance: {dissonance:.3f}  Genre: {genre['genre']}")
    print(f"  Complexity: {topo.get('cyclomatic_complexity')}  "
          f"Cycles: {topo.get('cycle_count')}  "
          f"Bridges: {topo.get('bridge_count')}")

    prompt = build_prompt(source, language, topo, genre, dissonance)
    response = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=4096,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": prompt}]
    )

    text = response.content[0].text
    # Extract JSON if wrapped in fences
    import re
    json_match = re.search(r'```json\s*(.*?)\s*```', text, re.DOTALL)
    if json_match:
        text = json_match.group(1)
    try:
        result = json.loads(text)
    except json.JSONDecodeError:
        result = {"analysis": text, "suggestions": [], "full_refactor": None}

    return {
        "iteration": iteration,
        "dissonance": dissonance,
        "genre": genre,
        "topology": topo,
        "suggestions": result,
    }


def apply_refactor(result):
    """Extract the refactored source if Claude provided a full rewrite."""
    suggestions = result.get("suggestions", {})
    if isinstance(suggestions, dict):
        return suggestions.get("full_refactor")
    return None


# Note: `run_iteration` wraps Claude's parsed JSON as {"suggestions": <claude_json>}.
# When Claude returns valid JSON, <claude_json> is a dict with both "suggestions" (list)
# and "full_refactor" (str). So `apply_refactor` receives the iteration dict, calls
# `.get("suggestions")` which yields the full Claude dict, then `.get("full_refactor")`
# works correctly. When JSON parsing fails, the fallback sets suggestions to [] (a list),
# so `isinstance(suggestions, dict)` returns False and we safely return None.


def main():
    parser = argparse.ArgumentParser(description="codephon agent editing loop")
    parser.add_argument("path", help="Source file to refactor")
    parser.add_argument("--max-iterations", type=int, default=2)
    parser.add_argument("--target-dissonance", type=float, default=0.15)
    parser.add_argument("--dry-run", action="store_true",
                        help="Show suggestions without writing files")
    args = parser.parse_args()

    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("error: ANTHROPIC_API_KEY not set", file=sys.stderr)
        sys.exit(1)

    client = anthropic.Anthropic(api_key=api_key)
    path = Path(args.path)
    source = path.read_text(errors="replace")
    language = detect_language(args.path)

    print(f"\n{'═'*60}")
    print(f"  codephon agent loop: {path.name}")
    print(f"  language: {language}")
    print(f"  target dissonance: {args.target_dissonance}")
    print(f"{'═'*60}")

    history = []
    current_source = source

    for i in range(1, args.max_iterations + 1):
        result = run_iteration(client, current_source, language, i)
        history.append(result)

        if result["dissonance"] <= args.target_dissonance:
            print(f"\n  ✓ Target dissonance reached: {result['dissonance']:.3f}")
            break

        # Print suggestions
        suggestions_data = result["suggestions"]
        if isinstance(suggestions_data, dict):
            print(f"\n  Analysis: {suggestions_data.get('analysis', '')[:200]}")
            print(f"  Genre target: {suggestions_data.get('genre_target', 'unknown')}")
            for s in suggestions_data.get("suggestions", [])[:3]:
                print(f"\n  [{s.get('type','')}] {s.get('target','')}")
                print(f"  → {s.get('description','')[:120]}")
                delta = s.get('expected_dissonance_delta', 0)
                print(f"    expected Δ: {delta:+.3f}")

        # Apply if not dry run
        if not args.dry_run:
            new_source = apply_refactor(result)
            if new_source:
                current_source = new_source
                out_path = path.with_stem(f"{path.stem}_refactored_v{i}")
                out_path.write_text(new_source)
                print(f"\n  Written: {out_path}")

    # Summary
    if len(history) > 1:
        d0 = history[0]["dissonance"]
        d1 = history[-1]["dissonance"]
        print(f"\n{'─'*60}")
        print(f"  Dissonance: {d0:.3f} → {d1:.3f}  (Δ {d1-d0:+.3f})")
        print(f"  Genre: {history[0]['genre']['genre']} → {history[-1]['genre']['genre']}")
        print(f"{'─'*60}\n")

    # Write history JSON
    history_path = path.with_stem(f"{path.stem}_codephon_history").with_suffix(".json")
    if not args.dry_run:
        history_path.write_text(json.dumps(history, indent=2, default=str))
        print(f"  History written: {history_path}")


if __name__ == "__main__":
    main()
