#!/usr/bin/env python3
"""
codephon/analysis/topology_report.py

CLI topology analysis for source files.
Outputs: complexity, H0, H1 cycles, bridges, genre classification, dissonance score.

Usage:
    python topology_report.py path/to/code.py
    python topology_report.py path/to/module/ --recursive
    python topology_report.py path/to/code.rs --format json
"""

import sys
import ast
import json
import argparse
import re
from pathlib import Path

try:
    import networkx as nx
    HAS_NX = True
except ImportError:
    HAS_NX = False
    print("warning: networkx not installed. Install with: pip install networkx", file=sys.stderr)

try:
    from ripser import ripser
    HAS_RIPSER = True
except ImportError:
    HAS_RIPSER = False

try:
    import numpy as np
    HAS_NP = True
except ImportError:
    HAS_NP = False


# ─── Phonetic profiles (mirrors src/phonetics.js) ────────────────────────────

PHONETIC_PROFILES = {
    "def":      {"vowel": 0.33, "plosive": 0.33, "fricative": 0.0,  "nasal": 0.0},
    "return":   {"vowel": 0.50, "plosive": 0.17, "fricative": 0.0,  "nasal": 0.17},
    "fn":       {"vowel": 0.0,  "plosive": 0.0,  "fricative": 0.5,  "nasal": 0.5},
    "struct":   {"vowel": 0.17, "plosive": 0.50, "fricative": 0.17, "nasal": 0.0},
    "func":     {"vowel": 0.25, "plosive": 0.25, "fricative": 0.25, "nasal": 0.25},
    "chan":     {"vowel": 0.33, "plosive": 0.0,  "fricative": 0.0,  "nasal": 0.33},
    "local":    {"vowel": 0.60, "plosive": 0.0,  "fricative": 0.0,  "nasal": 0.0},
    "coroutine":{"vowel": 0.56, "plosive": 0.0,  "fricative": 0.0,  "nasal": 0.22},
}

def phonetic_profile(token):
    t = token.lower()
    if t in PHONETIC_PROFILES:
        return PHONETIC_PROFILES[t]
    vowels    = len(re.findall(r'[aeiou]', t))
    plosives  = len(re.findall(r'[bpdtkg]', t))
    fricatives= len(re.findall(r'[fvszhx]', t))
    nasals    = len(re.findall(r'[mn]', t))
    n = len(t) or 1
    return {"vowel": vowels/n, "plosive": plosives/n,
            "fricative": fricatives/n, "nasal": nasals/n}


# ─── Language-specific extractors ────────────────────────────────────────────

def extract_python(source):
    """Extract call graph from Python source using ast."""
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return [], [], str(e)

    nodes = {}
    edges = []
    calls_by_func = {}

    class Visitor(ast.NodeVisitor):
        def __init__(self):
            self.scope_stack = []
            self.nesting_depth = 0
            self.max_nesting_in_func = 0

        def visit_FunctionDef(self, node):
            nodes[node.name] = {"name": node.name, "lineno": node.lineno,
                                 "depth": len(self.scope_stack)}
            calls_by_func[node.name] = []
            self.scope_stack.append(node.name)
            old_depth = self.nesting_depth
            old_max = self.max_nesting_in_func
            self.nesting_depth = 0
            self.max_nesting_in_func = 0
            self.generic_visit(node)
            nodes[node.name]["depth"] = self.max_nesting_in_func
            self.nesting_depth = old_depth
            self.max_nesting_in_func = old_max
            self.scope_stack.pop()

        visit_AsyncFunctionDef = visit_FunctionDef

        def _visit_nesting(self, node):
            self.nesting_depth += 1
            if self.nesting_depth > self.max_nesting_in_func:
                self.max_nesting_in_func = self.nesting_depth
            self.generic_visit(node)
            self.nesting_depth -= 1

        visit_If = _visit_nesting
        visit_For = _visit_nesting
        visit_While = _visit_nesting
        visit_With = _visit_nesting
        visit_Try = _visit_nesting

        def visit_Call(self, node):
            if self.scope_stack:
                caller = self.scope_stack[-1]
                if isinstance(node.func, ast.Name):
                    calls_by_func[caller].append(node.func.id)
                elif isinstance(node.func, ast.Attribute):
                    calls_by_func[caller].append(node.func.attr)
            self.generic_visit(node)

    Visitor().visit(tree)

    for caller, callees in calls_by_func.items():
        for callee in callees:
            if callee in nodes and callee != caller:
                edges.append((caller, callee))

    return list(nodes.values()), edges, None


def extract_generic(source, language):
    """Regex-based extractor for non-Python languages."""
    patterns = {
        "rust":       r'(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_]\w*)',
        "go":         r'func\s+(?:\([^)]*\)\s*)?([a-zA-Z_]\w*)',
        "javascript": r'(?:async\s+)?function\s+([a-zA-Z_]\w*)|const\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s+)?\(',
        "bash":       r'^([a-zA-Z_]\w*)\s*\(\s*\)',
        "lua":        r'(?:local\s+)?function\s+([a-zA-Z_]\w*)',
    }
    pat = patterns.get(language, r'function\s+([a-zA-Z_]\w*)')
    nodes = []
    for i, line in enumerate(source.split('\n')):
        m = re.search(pat, line, re.MULTILINE)
        if m:
            name = m.group(1) or m.group(2) if m.lastindex and m.lastindex >= 2 else m.group(1)
            if name:
                nodes.append({"name": name, "lineno": i+1, "depth": 0})

    edges = []
    names = {n["name"] for n in nodes}
    lines = source.split('\n')
    for ni, node in enumerate(nodes):
        window = lines[node["lineno"]-1:node["lineno"]-1+30]
        for other in nodes:
            if other["name"] != node["name"] and any(other["name"]+"(" in l for l in window):
                edges.append((node["name"], other["name"]))

    return nodes, edges, None


# ─── Topology analysis ────────────────────────────────────────────────────────

def build_graph(nodes, edges):
    if not HAS_NX:
        return None
    G = nx.DiGraph()
    for n in nodes:
        G.add_node(n["name"], **n)
    for src, dst in edges:
        G.add_edge(src, dst)
    return G


def topology_report(G, nodes, edges):
    if not HAS_NX or G is None:
        return {"error": "networkx not available"}

    n = len(nodes)
    e = len(edges)

    # H0: connected components
    undirected = G.to_undirected()
    components = list(nx.connected_components(undirected))
    isolated = [node for node in G.nodes() if G.degree(node) == 0]

    # H1: cycles (simple)
    try:
        cycles = list(nx.simple_cycles(G))
    except Exception:
        cycles = []

    # Bridge edges
    bridges = list(nx.bridges(undirected)) if len(undirected.edges()) > 0 else []

    # Cyclomatic complexity — graph-based + branch counting for better sensitivity
    graph_cc = max(1, e - n + 2 * len(components))
    # Also count branch keywords in source for functions we analysed
    # (graph CC misses intra-function branching)
    branch_bonus = sum(nd.get("depth", 0) for nd in nodes)  # deeper nesting = more branches
    cc = max(graph_cc, graph_cc + branch_bonus // 2)

    # Max depth
    max_depth = max((nd.get("depth", 0) for nd in nodes), default=0)

    return {
        "node_count": n,
        "edge_count": e,
        "component_count": len(components),
        "isolated_count": len(isolated),
        "cycle_count": len(cycles),
        "bridge_count": len(bridges),
        "cyclomatic_complexity": cc,
        "max_depth": max_depth,
        "cycles": [list(c) for c in cycles[:10]],  # first 10
        "bridges": [(str(a), str(b)) for a, b in bridges[:10]],
    }


def persistent_homology(G, nodes):
    """Run Ripser on the graph distance matrix. Requires ripser + numpy."""
    if not HAS_RIPSER or not HAS_NP or not HAS_NX or G is None or len(nodes) < 3:
        return {"available": False, "reason": "ripser/numpy not installed or graph too small"}

    undirected = G.to_undirected()
    node_list = list(undirected.nodes())
    n = len(node_list)
    idx = {node: i for i, node in enumerate(node_list)}

    dist = np.full((n, n), np.inf)
    np.fill_diagonal(dist, 0)

    for src in node_list:
        try:
            lengths = nx.single_source_shortest_path_length(undirected, src)
            for dst, length in lengths.items():
                dist[idx[src]][idx[dst]] = length
        except Exception:
            pass

    max_finite = dist[dist != np.inf].max() if (dist != np.inf).any() else 1.0
    dist[dist == np.inf] = max_finite * 2

    result = ripser(dist, distance_matrix=True, maxdim=1)
    dgms = result["dgms"]

    h0 = dgms[0]
    h1 = dgms[1] if len(dgms) > 1 else np.array([])

    h0_persistence = h0[:, 1] - h0[:, 0] if len(h0) else np.array([])
    h1_persistence = h1[:, 1] - h1[:, 0] if len(h1) else np.array([])

    return {
        "available": True,
        "h0_features": len(h0),
        "h1_features": len(h1),
        "significant_h0": int((h0_persistence > np.median(h0_persistence)).sum()) if len(h0_persistence) else 0,
        "significant_h1": int((h1_persistence > 0.5).sum()) if len(h1_persistence) else 0,
        "max_h0_persistence": float(h0_persistence.max()) if len(h0_persistence) else 0,
        "max_h1_persistence": float(h1_persistence.max()) if len(h1_persistence) else 0,
    }


# ─── Genre classification ─────────────────────────────────────────────────────

def classify_genre(topo, source, language):
    """
    Classify the musical genre of the code based on topology + phonetics.
    Returns genre name, confidence, and reasoning.
    """
    cc = topo.get("cyclomatic_complexity", 1)
    cycles = topo.get("cycle_count", 0)
    bridges = topo.get("bridge_count", 0)
    isolated = topo.get("isolated_count", 0)
    nodes = topo.get("node_count", 1)

    # Phonetic profile of the whole source
    tokens = re.findall(r'\b[a-zA-Z_]\w*\b', source)
    if tokens:
        avg_plosive  = sum(phonetic_profile(t)["plosive"]  for t in tokens) / len(tokens)
        avg_vowel    = sum(phonetic_profile(t)["vowel"]    for t in tokens) / len(tokens)
        avg_fricative= sum(phonetic_profile(t)["fricative"]for t in tokens) / len(tokens)
    else:
        avg_plosive = avg_vowel = avg_fricative = 0.2

    isolation_ratio = isolated / max(nodes, 1)
    cycle_ratio = cycles / max(nodes, 1)
    bridge_ratio = bridges / max(nodes, 1)

    # Genre rules — ordered by specificity
    if isolation_ratio > 0.5 and cycles > 3:
        return {"genre": "noise", "confidence": 0.8,
                "reason": "high isolation + many cycles = no structure"}

    if cycle_ratio > 0.4 or cc > 15:
        return {"genre": "free jazz", "confidence": 0.75,
                "reason": "high cyclomatic complexity, unresolved cycles"}

    if language == "rust" and avg_plosive > 0.18 and cc < 6:
        return {"genre": "techno", "confidence": 0.9,
                "reason": "plosive-dense vocabulary, regular resolved structure"}

    if language == "go" and cc < 8:
        return {"genre": "minimalist classical", "confidence": 0.8,
                "reason": "interlocking concurrent voices, low tension"}

    if language == "bash":
        return {"genre": "dub", "confidence": 0.75,
                "reason": "pipeline stages = canon with echo tails"}

    if language == "lua":
        return {"genre": "jazz", "confidence": 0.7,
                "reason": "coroutine voice trading = trading fours"}

    if avg_vowel > 0.35 and cc < 5:
        return {"genre": "ambient", "confidence": 0.7,
                "reason": "vowel-rich vocabulary, low complexity"}

    if bridge_ratio > 0.4:
        return {"genre": "minimalist (fragile)", "confidence": 0.6,
                "reason": "many bridge edges = thin voice leading"}

    return {"genre": "chamber music", "confidence": 0.5,
            "reason": "moderate complexity, mixed character"}


# ─── Dissonance score ──────────────────────────────────────────────────────────

def dissonance_score(topo):
    """
    Scalar dissonance score 0.0 (perfectly consonant) to 1.0 (maximum dissonance).
    Weighted combination of topology features.
    """
    n = max(topo.get("node_count", 1), 1)
    cycle_weight   = min(topo.get("cycle_count", 0) / n * 0.4, 0.4)
    bridge_weight  = min(topo.get("bridge_count", 0) / n * 0.2, 0.2)
    isolated_weight= min(topo.get("isolated_count", 0) / n * 0.2, 0.2)
    cc_weight      = min((topo.get("cyclomatic_complexity", 1) - 1) / 20 * 0.2, 0.2)
    return round(cycle_weight + bridge_weight + isolated_weight + cc_weight, 3)


# ─── CLI ──────────────────────────────────────────────────────────────────────

def detect_language(path):
    ext_map = {".py":"python", ".rs":"rust", ".js":"javascript", ".jsx":"javascript",
               ".ts":"javascript", ".tsx":"javascript",
               ".go":"go", ".sh":"bash", ".bash":"bash", ".lua":"lua"}
    return ext_map.get(Path(path).suffix, "python")


def analyze_file(path, fmt="text"):
    p = Path(path)
    if not p.exists():
        print(f"error: {path} not found", file=sys.stderr)
        return

    source = p.read_text(errors="replace")
    language = detect_language(path)

    if language == "python":
        nodes, edges, err = extract_python(source)
        if err:
            print(f"parse error: {err}", file=sys.stderr)
            nodes, edges, _ = extract_generic(source, language)
    else:
        nodes, edges, _ = extract_generic(source, language)

    G = build_graph(nodes, edges)
    topo = topology_report(G, nodes, edges)
    ph = persistent_homology(G, nodes)
    genre = classify_genre(topo, source, language)
    dissonance = dissonance_score(topo)

    result = {
        "file": str(path),
        "language": language,
        "topology": topo,
        "persistent_homology": ph,
        "genre": genre,
        "dissonance_score": dissonance,
    }

    if fmt == "json":
        print(json.dumps(result, indent=2))
        return

    # Human-readable output
    print(f"\n{'═'*60}")
    print(f"  codephon analysis: {p.name}")
    print(f"  language: {language}")
    print(f"{'═'*60}")
    print(f"\n  TOPOLOGY")
    print(f"  ────────")
    for k, v in topo.items():
        if k not in ("cycles", "bridges", "error"):
            label = k.replace("_", " ").ljust(24)
            flag = "✓" if k == "cyclomatic_complexity" and v < 5 else \
                   "✗" if k == "cyclomatic_complexity" and v >= 10 else " "
            print(f"  {flag} {label} {v}")

    if topo.get("cycles"):
        print(f"\n  H₁ cycles (first 3):")
        for c in topo["cycles"][:3]:
            print(f"    {'→'.join(c)}")

    if topo.get("bridges"):
        print(f"\n  Bridge edges (first 3):")
        for a, b in topo["bridges"][:3]:
            print(f"    {a} ── {b}")

    if ph.get("available"):
        print(f"\n  PERSISTENT HOMOLOGY (Ripser)")
        print(f"  ────────────────────────────")
        print(f"  H₀ features:         {ph['h0_features']}")
        print(f"  H₁ features:         {ph['h1_features']}")
        print(f"  Significant H₀:      {ph['significant_h0']}")
        print(f"  Significant H₁:      {ph['significant_h1']}")
        print(f"  Max H₁ persistence:  {ph['max_h1_persistence']:.3f}")

    print(f"\n  GENRE CLASSIFICATION")
    print(f"  ────────────────────")
    print(f"  genre:      {genre['genre']}")
    print(f"  confidence: {genre['confidence']:.0%}")
    print(f"  reason:     {genre['reason']}")

    bar_len = int(dissonance * 40)
    bar = "█" * bar_len + "░" * (40 - bar_len)
    rating = "consonant" if dissonance < 0.2 else "some tension" if dissonance < 0.5 else "dissonant"
    print(f"\n  DISSONANCE SCORE: {dissonance:.3f}  [{rating}]")
    print(f"  [{bar}]")
    print()


def main():
    parser = argparse.ArgumentParser(
        description="codephon: topology + genre analysis for source code")
    parser.add_argument("path", help="Source file or directory to analyze")
    parser.add_argument("--format", choices=["text", "json"], default="text")
    parser.add_argument("--recursive", action="store_true",
                        help="Analyze all source files in directory recursively")
    args = parser.parse_args()

    p = Path(args.path)
    if p.is_dir() and args.recursive:
        exts = {".py", ".rs", ".js", ".ts", ".go", ".sh", ".lua"}
        for f in sorted(p.rglob("*")):
            if f.suffix in exts and not any(part.startswith('.') for part in f.parts):
                analyze_file(f, args.format)
    else:
        analyze_file(args.path, args.format)


if __name__ == "__main__":
    main()
