# codephon

**Code as musical score. Topology as harmony. Refactoring as composition.**

codephon sonifies source code using two complementary signal paths: phonetic analysis of token vocabulary, and algebraic topology of the call/dependency graph. The result is an audible representation of code quality — clean code sounds like music, spaghetti code sounds like noise.

It's also a research instrument. The underlying claim — that clean code, well-structured knowledge graphs, and consonant music are locally the same mathematical object (a simplicial complex with low H₁ and high local consistency) — is testable through this tool.

---

## What it does

### Phonetic layer
Every token is analyzed for its phoneme profile: vowel density, plosive density, fricative density, nasal density. These map to synthesis strategy:

| Profile | Instrument | Why |
|---|---|---|
| Vowel-dominant | Voice (formant F1/F2) | Open resonance, continuous |
| Plosive-dominant | Brass | Hard attack, short decay |
| Fricative-dominant | Reed (oboe/clarinet) | Buzzy, square-wave character |
| Nasal-dominant | Flute | Hollow, fundamental-heavy |
| Neutral | Strings | Bowed sawtooth, slow attack |
| Any (override) | Bird (FM chirp) | Frequency modulation sweep |
| Any (override) | Whale (deep FM) | Slow glide, massive register |

Rust is phonetically dominated by plosives (`struct`, `pub`, `mut`, `match`) → brass → **sounds like techno**. Python is vowel-rich (`return`, `await`, `lambda`) → voice/strings → **sounds like ambient or folk**. This isn't cosmetic — it reflects real differences in how these languages are designed to be read.

### Structural layer
The call/dependency graph is extracted and analyzed using a simplified algebraic topology pipeline:

- **H₀ (connected components)** → isolated nodes become silence gaps
- **H₁ (cycles)** → cyclic dependencies add harmonic tension (tritone intervals at tension > 0.7)
- **Bridge edges** → single-connection edges produce fragile, thin timbre
- **Cyclomatic complexity** → drives tempo (clean code = deliberate, spaghetti = frantic)
- **Nesting depth** → pitch register (deeper nesting = lower pitch)

### Execution model layer
Different languages have different *runtime shapes*, and those shapes are musically distinct:

| Language | Model | Musical form |
|---|---|---|
| Python, Rust, JS | Sequential | Monophonic melody |
| Go | Concurrent | Polyphony — goroutines as separate voices, staggered entry |
| Bash | Pipeline | Canon — each stage echoes the previous at a delay |
| Lua | Coroutine | Suspension/resolution — voices yield to each other |

Sync points (`<-`, `await`, `yield`, `resume`, `wait`) are **fermatas** — time stops until the dependency resolves.

### Genre classification
Code structure maps to musical genre via quantization and rhythmic regularity:

| Genre | Code signature | Example |
|---|---|---|
| Techno | High plosive density, regular grid, low cycles | Clean Rust |
| Ambient | High vowel density, slow tempo, low complexity | Clean Python |
| Minimalist classical | Interlocking concurrent voices, low tension | Clean Go |
| Dub/echo | Pipeline stages with long echo tails | Clean Bash |
| Jazz | Coroutine voice trading, moderate complexity | Clean Lua |
| Free jazz | High complexity, many cycles, no resolution | Spaghetti anything |
| Noise | Maximum complexity, maximum cycles, isolated nodes | Truly cursed code |

When plosive density exceeds a threshold, note timing is **quantized to a rhythmic grid** — the code literally snaps to a beat. This is both aesthetically interesting and a code quality signal: syntactically regular code is quantizable; irregular code isn't.

---

## The topology connection

This project emerged from work on algebraic topology applied to knowledge graphs (see [vault-rag](https://github.com/M0nkeyFl0wer/vault-rag)). The same tools — NetworkX for graph analysis, Ripser for persistent homology — apply directly to code structure.

The core insight: **the False Bridge Penalty in PathRAG and the Fragile Timbre in codephon are the same operation.** Both penalize traversal through edges where local semantic consistency is low. In vault-rag, that's a 0.3× multiplier on reasoning paths through false bridges. In codephon, it's a quieter, thinner sound.

The agent editing loop (planned — see Roadmap) makes this explicit: dissonance in the score is a gradient signal pointing at specific edges and nodes that need refactoring.

### Chomsky hierarchy mapping

Birdsong sits at **Type 3 (regular grammar)** — finite-state, no nesting. Clean code in bird mode sounds like a songbird because it genuinely has that computational complexity profile: short, locally coherent, melodic.

Whale song has longer-range dependencies pushing toward **Type 2 (context-free)**. Spaghetti code in whale mode sounds like humpback calls because the dependency tangles create exactly the long unresolved phrases that characterize context-free-adjacent communication.

Human language sits at Type 2+. Well-factored code aspires to the same.

---

## Installation

```bash
git clone https://github.com/M0nkeyFl0wer/codephon
cd codephon
npm install
npm run dev
```

The React app runs entirely in-browser. No server, no API keys. Web Audio API only.

### Python analysis tools (optional, for the topology pipeline)

```bash
pip install networkx ripser persim numpy
python analysis/topology_report.py path/to/your/code.py
```

---

## Usage

### Browser (interactive)

1. Select a language (Python, Rust, JS/TS, Go, Bash, Lua)
2. Select a variant (Clean / Spaghetti / Concurrent)
3. Select a timbre (Auto / Voice / Strings / Brass / Reed / Flute / Bird / Whale)
4. Click **▶ render score**

The score map shows the piano-roll structure. Yellow blocks are sync/fermata points. The call graph renders live.

### CLI (topology report)

```bash
python analysis/topology_report.py src/mymodule.py
# outputs: complexity, H0, H1 cycles, bridges, genre classification, dissonance score
```

### Programmatic

```javascript
import { extractScore, ScoreSonifier } from 'codephon';

const score = extractScore(code, 'rust');
console.log(score.genre);           // "techno"
console.log(score.dissonanceScore); // 0.12 (low = consonant)

const sonifier = new ScoreSonifier();
await sonifier.play(code, 'rust', (event) => {
  console.log(event); // { type: 'token', tok: {...}, voice: 0 }
}, 'brass');
```

---

## Repo structure

```
codephon/
├── src/
│   ├── phonetics.js          # Token → phoneme profile mapping
│   ├── score.js              # Code → Score extraction (AST + dependency graph)
│   ├── synth/
│   │   ├── engine.js         # ScoreSonifier — routes to synth strategies
│   │   ├── voice.js          # Formant synthesis (F1/F2)
│   │   ├── strings.js        # Bowed sawtooth + vibrato LFO
│   │   ├── brass.js          # Detuned sawtooth, hard attack
│   │   ├── reed.js           # Square + bandpass + wobble
│   │   ├── flute.js          # Sine + breath noise
│   │   ├── bird.js           # FM chirp synthesis
│   │   ├── whale.js          # Deep FM glide synthesis
│   │   └── percussion.js     # Resonant noise bursts
│   ├── topology/
│   │   ├── graph.js          # Call graph + dependency extraction
│   │   ├── cycles.js         # DFS cycle detection
│   │   ├── bridges.js        # Bridge edge detection
│   │   └── genre.js          # Genre classification + quantization
│   ├── execution/
│   │   ├── models.js         # Per-language execution model definitions
│   │   ├── sequential.js     # Monophonic scheduler
│   │   ├── concurrent.js     # Polyphonic voice scheduler (Go)
│   │   ├── pipeline.js       # Canon scheduler (Bash)
│   │   └── coroutine.js      # Suspension/resolution scheduler (Lua)
│   └── ui/
│       ├── App.jsx           # Main React app
│       ├── GraphViz.jsx      # Call graph canvas renderer
│       ├── ScoreMap.jsx      # Piano-roll voice map
│       └── TopoMetrics.jsx   # Topology metrics panel
├── analysis/
│   ├── topology_report.py    # CLI topology analysis (NetworkX + Ripser)
│   ├── dissonance.py         # Dissonance score computation
│   ├── genre_classifier.py   # Genre classification from score features
│   └── agent_loop.py         # Agent editing loop (Claude API)
├── examples/
│   ├── clean/                # Reference clean code samples per language
│   ├── spaghetti/            # Reference spaghetti samples
│   └── concurrent/           # Reference concurrent samples
├── docs/
│   ├── theory.md             # The topology → music correspondence
│   ├── execution_models.md   # Per-language execution model documentation
│   ├── synth_design.md       # Synthesis strategy documentation
│   └── agent_editing.md      # Agent editing loop design
├── package.json
├── vite.config.js
└── README.md
```

---

## Roadmap

### v0.1 — Current
- [x] 6 languages (Python, Rust, JS/TS, Go, Bash, Lua)
- [x] 8 timbres (Voice, Strings, Brass, Reed, Flute, Bird, Whale, Auto)
- [x] 4 execution models (Sequential, Concurrent, Pipeline, Coroutine)
- [x] Phonetic profiles for ~60 keywords
- [x] H₀/H₁ topology analysis
- [x] Fermata on sync points
- [x] Piano-roll score map

### v0.2 — Next
- [ ] Rhythmic quantization (plosive density → grid snap)
- [ ] Genre classification and display
- [ ] Kick/hihat/bass pattern from AST structure (Rust techno mode)
- [ ] Paste your own code
- [ ] Dissonance score as numeric output

### v0.3 — Agent editing loop
- [ ] Send score to Claude API
- [ ] Receive structured refactoring suggestions with topological justification
- [ ] Re-render score after refactor
- [ ] Diff view: before/after dissonance
- [ ] "Make it sound like Bach" as a refactoring instruction

### v1.0 — Research instrument
- [ ] Export score as MIDI
- [ ] Export topology as JSON (compatible with vault-rag graph format)
- [ ] Persistent homology via Ripser (browser WASM port)
- [ ] Multi-file project analysis
- [ ] VSCode extension: live score as you type

---

## Theory

The full theoretical background is in [docs/theory.md](docs/theory.md). The short version:

Clean code, well-structured knowledge graphs, and consonant music are the same object: a simplicial complex with low H₁ (few unresolved cycles), high local consistency (neighbors agree), and sparse but meaningful H₀ (components are isolated for good reasons, not bad ones).

The aesthetics are not decorative. They're measuring topology.

The musical genre a codebase falls into under sonification is a fingerprint of its computational structure. Rust is techno because its type system enforces a regular, resolved, low-cycle dependency graph and its keyword vocabulary is plosive-dense. That's not a coincidence — it's a consequence of the same design decisions that make Rust memory-safe.

---

## Related work

- [vault-rag](https://github.com/M0nkeyFl0wer/vault-rag) — the knowledge graph topology system this emerged from
- [Songs to syntax: the linguistics of birdsong](https://www.sciencedirect.com/science/article/abs/pii/S1364661311000039) — Bolhuis et al., the Chomsky hierarchy / birdsong connection
- Ripser — Ulrich Bauer, TU Munich — persistent homology computation
- NetworkX — graph analysis library used in the analysis pipeline
- [PathRAG](https://arxiv.org/abs/2502.14902) — flow-based path retrieval, false bridge penalty

---

## License

MIT

## Author

bw / [@M0nkeyFl0wer](https://github.com/M0nkeyFl0wer) · [benwest.blog](https://benwest.blog)
