# Execution Models

Each language has a runtime shape. That shape determines the musical form.

## Sequential (Python, Rust, JavaScript)

Single thread, single melody line. The program runs top-to-bottom with branches and loops, but at any moment only one thing is executing.

**Musical form:** Monophonic melody. One voice. Complexity drives tempo; cycles add harmonic tension; depth shifts register.

**Sync points:** `await` — a micro-fermata. Time briefly suspends.

## Concurrent (Go)

Goroutines are independent execution paths that share a scheduler. They run in parallel — not sequentially.

**Musical form:** Polyphony. Each goroutine is a separate voice, entering at a staggered offset (like orchestral section entries). Voices are tuned to intervals of a natural minor scale for harmonic coherence.

**Sync points:** `<-` channel operations and `select` blocks are **fermatas** — the entire ensemble sustains a held note until the synchronization resolves. This is musically accurate: channel blocking is real temporal suspension.

**The fan-out pattern** (`go output(c)` repeated) sounds like orchestral doubling — multiple voices playing the same material at slight offsets.

## Pipeline (Bash)

Unix pipelines are a series of processes connected by stdout/stdin. Each stage transforms the data and passes it to the next. Stages run in parallel but are causally ordered.

**Musical form:** Canon. Each stage echoes the previous at a delay and a rising pitch interval — like a round (Frère Jacques, Row Your Boat). The pipe operator `|` is a percussive handoff, echoed three times at decreasing amplitude.

**Sync points:** `wait`, `&&`, `||` are fermatas — the pipeline halts until the condition resolves.

**Background jobs** (`&`) split into parallel voices that run independently until the `wait`.

## Coroutine (Lua)

Lua coroutines are cooperative multitasking — only one runs at a time, and they explicitly transfer control via `yield` and `resume`.

**Musical form:** Suspension and resolution. Two voices alternate. On `yield`, the current voice sustains a held note (musical suspension — classical tension) while the other voice takes the melody. On `resume`, they swap back.

This is the most structurally musical of all the execution models. The coroutine handoff is literally the same operation as a jazz musician "trading fours" — handing the melodic line to another player while you rest.

**Clean coroutine code sounds like jazz.** Spaghetti coroutine code (yields inside yields, unclear ownership) sounds like the suspension never resolves — a dominant seventh chord that just hangs there.
