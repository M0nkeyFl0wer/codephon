import { useState, useRef, useEffect, useCallback } from "react";

// ═══════════════════════════════════════════════════════════════════════════════
// COMMENT EXTRACTION + LYRIC REWRITING
// Comments are the "liner notes" — spoken/sung over the instrumental score
// ═══════════════════════════════════════════════════════════════════════════════

const COMMENT_PATTERNS = {
  python:     [/^\s*#\s*(.+)$/gm],
  rust:       [/\/\/\s*(.+)$/gm],
  javascript: [/\/\/\s*(.+)$/gm],
  go:         [/\/\/\s*(.+)$/gm],
  bash:       [/^\s*#\s*(.+)$/gm],
  lua:        [/--\s*(.+)$/gm],
};

function extractComments(code, language) {
  const patterns = COMMENT_PATTERNS[language] || COMMENT_PATTERNS.python;
  const comments = [];
  patterns.forEach(pat => {
    const p = new RegExp(pat.source, pat.flags);
    let m;
    while ((m = p.exec(code)) !== null) {
      const text = m[1].trim();
      if (text.length > 4 && !/^[!#@$%]/.test(text)) // skip shebangs/pragmas
        comments.push(text);
    }
  });
  return [...new Set(comments)]; // deduplicate
}

// Genre-aware lyric rewriting via Claude API
async function rewriteAsLyrics(comments, genre, language, apiKey) {
  if (comments.length === 0) return { lyrics: [], rewritten: false };
  if (!apiKey) return { lyrics: comments, rewritten: false };

  const GENRE_STYLE = {
    "techno":               "Short. Terse. Plosive. Max 6 words. Imperatives only. Hard declarative.",
    "ambient":              "Long vowels. Meditative. Make code feel vast and timeless. Flow.",
    "minimalist classical": "Precise, slightly hypnotic. Short repeatable phrases. Stripped.",
    "jazz":                 "Syncopated feel. Conversational. A little oblique. Present tense.",
    "dub":                  "Spacious. Echo-friendly. Philosophical. One idea per line.",
    "free jazz":            "Fragmented. Anxious. Contradictory. Short bursts. Wrong.",
    "chamber music":        "Elegant. Formal but warm. Precise. Complete sentences.",
    "noise":                "Fragments only. Dissonant. Near-incomprehensible. Why.",
  };

  const style = GENRE_STYLE[genre] || GENRE_STYLE["chamber music"];
  const commentList = comments.map((c, i) => `${i+1}. ${c}`).join("\n");

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1000,
        system: `You rewrite code comments as lyrics for a ${genre} track.
Style: ${style}
Return ONLY a JSON array of strings — one lyric per comment, same order.
No other text. No fences.`,
        messages: [{ role: "user", content: `Rewrite these ${language} comments as ${genre} lyrics:\n${commentList}` }],
      }),
    });
    const data = await response.json();
    const text = data.content?.[0]?.text?.trim() || "[]";
    const clean = text.replace(/^```json\s*|```\s*$/gm, "").trim();
    return { lyrics: JSON.parse(clean), rewritten: true };
  } catch (e) {
    return { lyrics: comments, rewritten: false }; // fallback: use originals
  }
}

// Web Speech API vocal synthesis — runs in browser, no server
function speakLyrics(lyrics, genre, onWord) {
  if (!window.speechSynthesis) return null;
  window.speechSynthesis.cancel();

  const text = lyrics.join("... ");
  const utt = new SpeechSynthesisUtterance(text);

  // Genre → voice character
  const voices = window.speechSynthesis.getVoices();
  const enVoices = voices.filter(v => v.lang.startsWith("en"));

  // Pick voice by genre feel
  if (genre === "techno" || genre === "noise") {
    utt.rate = 1.4; utt.pitch = 0.8; utt.volume = 0.85;
    const deep = enVoices.find(v => /male|daniel|alex/i.test(v.name));
    if (deep) utt.voice = deep;
  } else if (genre === "ambient" || genre === "chamber music") {
    utt.rate = 0.75; utt.pitch = 1.1; utt.volume = 0.7;
    const soft = enVoices.find(v => /female|samantha|karen|victoria/i.test(v.name));
    if (soft) utt.voice = soft;
  } else if (genre === "jazz") {
    utt.rate = 0.9; utt.pitch = 1.0; utt.volume = 0.8;
  } else if (genre === "free jazz") {
    utt.rate = 1.1; utt.pitch = 1.3; utt.volume = 0.9;
  } else {
    utt.rate = 1.0; utt.pitch = 1.0; utt.volume = 0.75;
  }

  utt.onboundary = (e) => {
    if (e.name === "word" && onWord) onWord(e.charIndex);
  };

  window.speechSynthesis.speak(utt);
  return utt;
}



const PHONETIC_PROFILES = {
  // Python — prose-like, vowel-rich
  def:{vowel:.33,plosive:.33,fricative:.00,nasal:.00,syllables:1},
  return:{vowel:.50,plosive:.17,fricative:.00,nasal:.17,syllables:2},
  if:{vowel:.50,plosive:.00,fricative:.50,nasal:.00,syllables:1},
  else:{vowel:.50,plosive:.00,fricative:.25,nasal:.00,syllables:1},
  for:{vowel:.33,plosive:.00,fricative:.33,nasal:.00,syllables:1},
  while:{vowel:.40,plosive:.00,fricative:.20,nasal:.00,syllables:1},
  class:{vowel:.40,plosive:.20,fricative:.20,nasal:.00,syllables:1},
  import:{vowel:.33,plosive:.17,fricative:.00,nasal:.17,syllables:2},
  lambda:{vowel:.33,plosive:.00,fricative:.00,nasal:.33,syllables:2},
  yield:{vowel:.40,plosive:.00,fricative:.00,nasal:.00,syllables:1},
  async:{vowel:.40,plosive:.00,fricative:.40,nasal:.00,syllables:2},
  await:{vowel:.60,plosive:.00,fricative:.00,nasal:.00,syllables:2},
  from:{vowel:.25,plosive:.00,fricative:.25,nasal:.25,syllables:1},
  with:{vowel:.25,plosive:.00,fricative:.25,nasal:.00,syllables:1},
  // Rust — dense consonant clusters, angular
  fn:{vowel:.00,plosive:.00,fricative:.50,nasal:.50,syllables:1},
  let:{vowel:.33,plosive:.00,fricative:.00,nasal:.00,syllables:1},
  mut:{vowel:.33,plosive:.33,fricative:.00,nasal:.33,syllables:1},
  impl:{vowel:.25,plosive:.25,fricative:.00,nasal:.25,syllables:2},
  trait:{vowel:.40,plosive:.40,fricative:.00,nasal:.00,syllables:1},
  struct:{vowel:.17,plosive:.50,fricative:.17,nasal:.00,syllables:1},
  enum:{vowel:.50,plosive:.00,fricative:.00,nasal:.50,syllables:2},
  match:{vowel:.20,plosive:.40,fricative:.00,nasal:.20,syllables:1},
  pub:{vowel:.33,plosive:.67,fricative:.00,nasal:.00,syllables:1},
  use:{vowel:.50,plosive:.00,fricative:.50,nasal:.00,syllables:1},
  where:{vowel:.40,plosive:.00,fricative:.40,nasal:.00,syllables:1},
  move:{vowel:.40,plosive:.20,fricative:.20,nasal:.20,syllables:1},
  // JS/TS — chatty, verbose
  const:{vowel:.40,plosive:.40,fricative:.20,nasal:.20,syllables:1},
  function:{vowel:.38,plosive:.25,fricative:.25,nasal:.25,syllables:2},
  interface:{vowel:.50,plosive:.00,fricative:.25,nasal:.00,syllables:3},
  extends:{vowel:.40,plosive:.00,fricative:.20,nasal:.20,syllables:2},
  typeof:{vowel:.33,plosive:.17,fricative:.17,nasal:.17,syllables:2},
  // Go — terse, punchy, short
  go:{vowel:.50,plosive:.00,fricative:.00,nasal:.00,syllables:1},
  func:{vowel:.25,plosive:.25,fricative:.25,nasal:.25,syllables:1},
  goroutine:{vowel:.44,plosive:.11,fricative:.00,nasal:.22,syllables:3},
  chan:{vowel:.33,plosive:.00,fricative:.00,nasal:.33,syllables:1},
  select:{vowel:.33,plosive:.17,fricative:.17,nasal:.00,syllables:2},
  defer:{vowel:.40,plosive:.20,fricative:.40,nasal:.00,syllables:2},
  range:{vowel:.40,plosive:.00,fricative:.00,nasal:.40,syllables:1},
  make:{vowel:.50,plosive:.25,fricative:.00,nasal:.25,syllables:1},
  type:{vowel:.50,plosive:.25,fricative:.00,nasal:.00,syllables:1},
  map:{vowel:.33,plosive:.33,fricative:.00,nasal:.33,syllables:1},
  // Bash — sigil-heavy, imperative incantations
  echo:{vowel:.50,plosive:.00,fricative:.00,nasal:.00,syllables:2},
  grep:{vowel:.25,plosive:.25,fricative:.25,nasal:.00,syllables:1},
  sed:{vowel:.33,plosive:.00,fricative:.33,nasal:.00,syllables:1},
  awk:{vowel:.33,plosive:.00,fricative:.00,nasal:.00,syllables:1},
  find:{vowel:.25,plosive:.00,fricative:.25,nasal:.25,syllables:1},
  xargs:{vowel:.20,plosive:.00,fricative:.20,nasal:.00,syllables:2},
  curl:{vowel:.25,plosive:.00,fricative:.00,nasal:.00,syllables:1},
  wait:{vowel:.50,plosive:.20,fricative:.00,nasal:.00,syllables:1},
  // Lua — Romance-adjacent, vowel-final, melodic
  local:{vowel:.60,plosive:.00,fricative:.00,nasal:.00,syllables:2},
  coroutine:{vowel:.56,plosive:.00,fricative:.00,nasal:.22,syllables:4},
  resume:{vowel:.50,plosive:.00,fricative:.17,nasal:.17,syllables:2},
  then:{vowel:.25,plosive:.00,fricative:.00,nasal:.25,syllables:1},
  end:{vowel:.33,plosive:.00,fricative:.00,nasal:.33,syllables:1},
  table:{vowel:.40,plosive:.20,fricative:.00,nasal:.00,syllables:2},
  pcall:{vowel:.20,plosive:.40,fricative:.00,nasal:.00,syllables:2},
  ipairs:{vowel:.43,plosive:.14,fricative:.14,nasal:.00,syllables:3},
};

function getPhoneticProfile(token) {
  const t = token.toLowerCase();
  if (PHONETIC_PROFILES[t]) return PHONETIC_PROFILES[t];
  const v=(t.match(/[aeiou]/g)||[]).length, p=(t.match(/[bpdtkg]/g)||[]).length;
  const f=(t.match(/[fvszhx]/g)||[]).length, n=(t.match(/[mn]/g)||[]).length;
  const len=t.length||1;
  return {vowel:v/len,plosive:p/len,fricative:f/len,nasal:n/len,syllables:Math.max(1,Math.ceil(v*.7))};
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXECUTION MODELS — the core insight: code runs differently per language
// This shapes the Score: how many voices, what triggers sync, what runs parallel
// ═══════════════════════════════════════════════════════════════════════════════

const EXECUTION_MODELS = {
  python:     {style:"sequential", voices:1, syncKw:["await","yield"],      pipeOp:null, concurrentOp:null},
  rust:       {style:"sequential", voices:1, syncKw:["await"],              pipeOp:null, concurrentOp:null},
  javascript: {style:"sequential", voices:1, syncKw:["await"],              pipeOp:null, concurrentOp:null},
  go:         {style:"concurrent", voices:4, syncKw:["chan","select","<-"],  pipeOp:null, concurrentOp:"go "},
  bash:       {style:"pipeline",   voices:3, syncKw:["wait","&&","||"],     pipeOp:"|",  concurrentOp:"&"},
  lua:        {style:"coroutine",  voices:3, syncKw:["yield","resume"],     pipeOp:null, concurrentOp:"coroutine"},
};

// ═══════════════════════════════════════════════════════════════════════════════
// CODE SAMPLES
// ═══════════════════════════════════════════════════════════════════════════════

const CODE_SAMPLES = {
  python:{
    clean:
`def fibonacci(n):
    if n <= 1:
        return n
    a, b = 0, 1
    for _ in range(n - 1):
        a, b = b, a + b
    return b

async def fetch_all(urls):
    async with aiohttp.ClientSession() as session:
        tasks = [fetch(session, url) for url in urls]
        return await asyncio.gather(*tasks)`,
    spaghetti:
`def do_stuff(x, data, flag, mode, extra=None):
    result = []
    for i in range(len(data)):
        if flag == True:
            if mode == 1:
                if data[i] > x:
                    if extra != None:
                        result.append(data[i] * extra * x)
                    else:
                        result.append(data[i] * x)
                else:
                    if extra:
                        result.append(extra)
            else:
                result.append(data[i])
        else:
            if mode == 2:
                result.append(data[i] + x)
    return result`,
    concurrent:
`# Generator pipeline — lazy composition
def read_lines(path):
    with open(path) as f:
        yield from f

def filter_empty(lines):
    return (l for l in lines if l.strip())

def parse_records(lines):
    for line in lines:
        yield line.split(',')

pipeline = parse_records(
    filter_empty(read_lines('data.csv'))
)`,
  },
  rust:{
    clean:
`fn parse_config(input: &str) -> Result<Config, ParseError> {
    input.lines()
        .filter(|l| !l.starts_with('#'))
        .map(parse_line)
        .collect::<Result<Vec<_>, _>>()
        .map(Config::from_entries)
}

impl Config {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.entries.get(key).map(String::as_str)
    }
}`,
    spaghetti:
`fn process(data: &mut Vec<i32>, flag: bool,
           mode: u8, extra: Option<i32>) -> Vec<i32> {
    let mut result: Vec<i32> = Vec::new();
    let mut i = 0;
    while i < data.len() {
        if flag == true {
            if mode == 1u8 {
                if *data.get(i).unwrap() > 0i32 {
                    if let Some(e) = extra {
                        result.push(*data.get(i).unwrap() * e);
                    } else {
                        result.push(*data.get(i).unwrap());
                    }
                }
            }
        }
        i += 1;
    }
    result
}`,
    concurrent:
`use tokio::sync::mpsc;

async fn producer(tx: mpsc::Sender<u64>) {
    for i in 0..10 {
        tx.send(i * i).await.unwrap();
    }
}

async fn consumer(mut rx: mpsc::Receiver<u64>) {
    while let Some(val) = rx.recv().await {
        println!("got: {val}");
    }
}

#[tokio::main]
async fn main() {
    let (tx, rx) = mpsc::channel(32);
    tokio::join!(producer(tx), consumer(rx));
}`,
  },
  javascript:{
    clean:
`const parseConfig = (input) =>
  input.split('\\n')
    .filter(line => !line.startsWith('#'))
    .reduce((acc, line) => {
      const [key, value] = line.split('=').map(s => s.trim());
      return key ? { ...acc, [key]: value } : acc;
    }, {});

const fetchWithRetry = async (url, retries = 3) => {
  for (let i = 0; i < retries; i++) {
    try {
      return await fetch(url).then(r => r.json());
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(r => setTimeout(r, 1000 * (i+1)));
    }
  }
};`,
    spaghetti:
`function doStuff(x, data, flag, mode, extra) {
  var result = [];
  for (var i = 0; i < data.length; i++) {
    if (flag == true) {
      if (mode == 1) {
        if (data[i] > x) {
          if (extra != null && extra != undefined) {
            result.push(data[i] * extra * x);
          } else {
            result.push(data[i] * x);
          }
        } else {
          if (extra) { result.push(extra); }
          else { result.push(0); }
        }
      }
    }
  }
  return result;
}`,
    concurrent:
`const pipeline = async (items) => {
  const fetched = await Promise.all(
    items.map(item =>
      fetch(item.url).then(r => r.json())
    )
  );
  const processed = await Promise.allSettled(
    fetched.map(data => transform(data))
  );
  return processed
    .filter(r => r.status === 'fulfilled')
    .map(r => r.value);
};`,
  },
  go:{
    clean:
`func pipeline(in <-chan int) <-chan int {
    out := make(chan int)
    go func() {
        defer close(out)
        for v := range in {
            out <- v * v
        }
    }()
    return out
}

func fanOut(in <-chan int, n int) []<-chan int {
    channels := make([]<-chan int, n)
    for i := range channels {
        channels[i] = pipeline(in)
    }
    return channels
}`,
    spaghetti:
`func doEverything(data []int, flag bool,
    mode int, extra *int) []int {
    result := []int{}
    for i := 0; i < len(data); i++ {
        if flag == true {
            if mode == 1 {
                if data[i] > 0 {
                    if extra != nil {
                        result = append(result, data[i]* *extra)
                    } else {
                        result = append(result, data[i])
                    }
                } else {
                    if extra != nil {
                        result = append(result, *extra)
                    }
                }
            } else {
                result = append(result, data[i])
            }
        }
    }
    return result
}`,
    concurrent:
`func merge(cs ...<-chan int) <-chan int {
    var wg sync.WaitGroup
    out := make(chan int)

    output := func(c <-chan int) {
        defer wg.Done()
        for v := range c {
            out <- v
        }
    }

    wg.Add(len(cs))
    for _, c := range cs {
        go output(c)
    }

    go func() {
        wg.Wait()
        close(out)
    }()
    return out
}`,
  },
  bash:{
    clean:
`#!/usr/bin/env bash
process_logs() {
    local file="$1"
    grep -E "ERROR|WARN" "$file" \\
        | sed 's/^[0-9T:+-]* //' \\
        | sort | uniq -c \\
        | sort -rn \\
        | head -20
}

backup_dir() {
    local src="$1" dst="$2"
    rsync -avz --delete "$src/" "$dst/" \\
        && echo "backup complete"
}`,
    spaghetti:
`#!/bin/bash
x=$1
if [ "$x" != "" ]; then
  if [ -f "$x" ]; then
    if [ $(wc -l < "$x") -gt 100 ]; then
      if grep -q "error" "$x"; then
        cat "$x" | grep "error" | while read line; do
          if echo "$line" | grep -q "critical"; then
            echo "CRITICAL: $line"
          else
            echo "$line"
          fi
        done
      fi
    fi
  fi
fi`,
    concurrent:
`#!/usr/bin/env bash
# Fan-out: parallel workers
process_chunk() {
    local chunk="$1"
    grep -c "pattern" "$chunk"
}
export -f process_chunk

find . -name "*.log" -print0 \\
    | xargs -0 -P8 -I{} \\
        bash -c 'process_chunk "$@"' _ {} \\
    | awk '{sum+=$1} END{print sum}' &

fetch_data &
PID1=$!
transform_data &
PID2=$!
wait $PID1 $PID2 && merge_results`,
  },
  lua:{
    clean:
`local function map(t, fn)
    local result = {}
    for i, v in ipairs(t) do
        result[i] = fn(v)
    end
    return result
end

local function filter(t, pred)
    local result = {}
    for _, v in ipairs(t) do
        if pred(v) then
            result[#result + 1] = v
        end
    end
    return result
end`,
    spaghetti:
`function doStuff(x, data, flag, mode, extra)
    local result = {}
    for i = 1, #data do
        if flag == true then
            if mode == 1 then
                if data[i] > x then
                    if extra ~= nil then
                        result[#result+1] = data[i]*extra*x
                    else
                        result[#result+1] = data[i]*x
                    end
                else
                    if extra then
                        result[#result+1] = extra
                    end
                end
            else
                result[#result+1] = data[i]
            end
        end
    end
    return result
end`,
    concurrent:
`-- Coroutine pipeline: three interleaving voices
local function producer(items)
    return coroutine.wrap(function()
        for _, v in ipairs(items) do
            coroutine.yield(v)
        end
    end)
end

local function transformer(source, fn)
    return coroutine.wrap(function()
        for v in source do
            coroutine.yield(fn(v))
        end
    end)
end

local function sink(source, fn)
    for v in source do fn(v) end
end

local pipeline = transformer(
    transformer(producer(data), parse),
    validate
)
sink(pipeline, emit)`,
  },
};

// ═══════════════════════════════════════════════════════════════════════════════
// SCORE EXTRACTION
// Builds a multi-voice Score from code — like extracting notation from a piece
// ═══════════════════════════════════════════════════════════════════════════════

function extractScore(code, language) {
  const model = EXECUTION_MODELS[language] || EXECUTION_MODELS.javascript;
  const lines = code.split("\n");
  const nodes=[], edges=[];
  let nodeId=0;

  // ── Tokenize with role tagging ──
  const kwList = [
    "def","fn","func","function","local","return","if","else","elif",
    "for","while","class","impl","trait","struct","enum","interface",
    "match","select","async","await","yield","resume","defer","go",
    "make","chan","goroutine","coroutine","const","let","mut","pub",
    "use","import","from","with","where","move","type","map","range",
    "then","end","pcall","ipairs","xargs","grep","sed","awk","curl",
    "find","echo","wait",
  ];
  const kwPat = new RegExp(`\\b(${kwList.join("|")})\\b`,"g");

  const allTokens=[];
  lines.forEach((line,li)=>{
    const indent=(line.match(/^(\s*)/)||["",""])[1].length;
    const depth=Math.floor(indent/(language==="go"?1:2));
    const isSync = model.syncKw.some(k=>line.includes(k));
    const isConcurrent = !!(model.concurrentOp&&line.includes(model.concurrentOp));
    const isPipe = !!(model.pipeOp&&line.includes(model.pipeOp));

    let m;
    kwPat.lastIndex=0;
    while((m=kwPat.exec(line))!==null){
      allTokens.push({text:m[1],depth,line:li,isSync,isConcurrent,isPipe,role:"keyword"});
    }
    const idPat=/([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:\(|:=|<-)/g;
    idPat.lastIndex=0;
    while((m=idPat.exec(line))!==null){
      if(!["if","for","while","func","fn","def","select","make","go"].includes(m[1]))
        allTokens.push({text:m[1],depth,line:li,isSync,isConcurrent,isPipe,role:"call"});
    }
    const opPat=/(->|<-|=>|\|\||&&|\|>|\$\(|::|\.\.\.)/g;
    opPat.lastIndex=0;
    while((m=opPat.exec(line))!==null){
      allTokens.push({text:m[1],depth,line:li,isSync,isConcurrent,isPipe,role:"operator"});
    }
  });

  // ── Function nodes ──
  const funcPat={
    python:/^\s*(?:async\s+)?def\s+([a-zA-Z_]\w*)/,
    rust:/^\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_]\w*)/,
    javascript:/^\s*(?:async\s+)?function\s+([a-zA-Z_]\w*)|const\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s+)?\(/,
    go:/^\s*func\s+(?:\([^)]*\)\s*)?([a-zA-Z_]\w*)/,
    bash:/^\s*([a-zA-Z_]\w*)\s*\(\s*\)/,
    lua:/^\s*(?:local\s+)?function\s+([a-zA-Z_]\w*)|local\s+([a-zA-Z_]\w*)\s*=\s*function/,
  };
  lines.forEach((line,li)=>{
    const pat=funcPat[language]; if(!pat) return;
    const m=pat.exec(line); if(!m) return;
    const name=m[1]||m[2]; if(!name) return;
    const indent=(line.match(/^(\s*)/)||["",""])[1].length;
    nodes.push({
      id:nodeId++,name,depth:Math.floor(indent/2),line:li,
      isConcurrent:model.concurrentOp&&lines.slice(li,li+6).some(l=>l.includes(model.concurrentOp)),
    });
  });
  nodes.forEach(caller=>{
    lines.slice(caller.line+1,caller.line+25).forEach(bl=>{
      nodes.forEach(callee=>{
        if(callee.id!==caller.id&&bl.includes(callee.name+"(")
          &&!edges.find(e=>e.from===caller.id&&e.to===callee.id))
          edges.push({from:caller.id,to:callee.id});
      });
    });
  });
  nodes.forEach(n=>{ n.isolated=!edges.some(e=>e.from===n.id||e.to===n.id); });

  // ── Cycle detection ──
  const cycles=[],visited=new Set(),inStack=new Set();
  function dfs(id,path){
    visited.add(id);inStack.add(id);
    for(const e of edges.filter(e=>e.from===id)){
      if(!visited.has(e.to)) dfs(e.to,[...path,id]);
      else if(inStack.has(e.to)) cycles.push([...path,id,e.to]);
    }
    inStack.delete(id);
  }
  nodes.forEach(n=>{if(!visited.has(n.id))dfs(n.id,[]);});
  const bridges=edges.filter(e=>edges.filter(ee=>ee.to===e.to).length===1);
  const comps=Math.max(1,nodes.length-edges.length);
  const cc=Math.max(1,edges.length-nodes.length+2*comps);
  const maxDepth=nodes.length>0?Math.max(...nodes.map(n=>n.depth),1):1;
  const isolatedCount=nodes.filter(n=>n.isolated).length;

  // ── Voice assignment ──
  const syncPts=allTokens.filter(t=>t.isSync);
  const concToks=allTokens.filter(t=>t.isConcurrent);
  const pipeToks=allTokens.filter(t=>t.isPipe);
  const voices=Array.from({length:model.voices},()=>[]);
  allTokens.forEach((tok)=>{
    let v=0;
    if(model.style==="concurrent"&&tok.isConcurrent)
      v=Math.min((concToks.indexOf(tok)%(model.voices-1))+1, voices.length - 1);
    else if(model.style==="pipeline"&&tok.isPipe)
      v=Math.min(pipeToks.indexOf(tok)+1,model.voices-1);
    else if(model.style==="coroutine"&&tok.isSync)
      v=syncPts.indexOf(tok)%2===0?1:2;
    voices[v].push({...tok,voiceIdx:v});
  });

  // ── Genre classification ──────────────────────────────────────────────────
  const avgPlosive = allTokens.length
    ? allTokens.reduce((s,t)=>s+getPhoneticProfile(t.text).plosive,0)/allTokens.length : 0.2;
  const avgVowel = allTokens.length
    ? allTokens.reduce((s,t)=>s+getPhoneticProfile(t.text).vowel,0)/allTokens.length : 0.2;
  const isolationRatio = isolatedCount / Math.max(nodes.length,1);
  const cycleRatio = cycles.length / Math.max(nodes.length,1);

  let genre="chamber music", genreReason="moderate complexity";
  if(isolationRatio>0.5&&cycles.length>3){genre="noise";genreReason="isolated + many cycles";}
  else if(cycleRatio>0.4||cc>15){genre="free jazz";genreReason="unresolved cycles, high complexity";}
  else if(language==="rust"&&avgPlosive>0.18&&cc<6){genre="techno";genreReason="plosive-dense, resolved structure";}
  else if(language==="go"&&cc<8){genre="minimalist classical";genreReason="interlocking voices, low tension";}
  else if(language==="bash"){genre="dub";genreReason="pipeline stages = echo canon";}
  else if(language==="lua"){genre="jazz";genreReason="coroutine voice trading";}
  else if(avgVowel>0.35&&cc<5){genre="ambient";genreReason="vowel-rich, low complexity";}
  else if(bridges.length/Math.max(edges.length,1)>0.4){genre="minimalist (fragile)";genreReason="many bridge edges";}

  // Quantization: should plosive density snap to grid?
  const quantize = avgPlosive > 0.20;
  const gridSubdivision = quantize
    ? (avgPlosive > 0.28 ? 16 : 8)   // 16th notes for Rust, 8th notes for others
    : null;

  // Dissonance score 0..1
  const dissonance = Math.min(1, Math.round((
    Math.min(cycleRatio*0.4,0.4)+
    Math.min(bridges.length/Math.max(nodes.length,1)*0.2,0.2)+
    Math.min(isolationRatio*0.2,0.2)+
    Math.min((cc-1)/20*0.2,0.2)
  )*1000)/1000);

  return {nodes,edges,tokens:allTokens,voices,cycles,bridges,
    cyclomaticComplexity:cc,maxDepth,isolatedCount,
    syncPoints:syncPts,concurrentTokens:concToks,pipeTokens:pipeToks,
    executionModel:model,
    genre,genreReason,quantize,gridSubdivision,dissonance,
    avgPlosive:Math.round(avgPlosive*100)/100,
    avgVowel:Math.round(avgVowel*100)/100};
}

// ═══════════════════════════════════════════════════════════════════════════════
// AUDIO ENGINE — polyphonic, voice-aware, fermata on sync points
// ═══════════════════════════════════════════════════════════════════════════════

// Natural minor intervals for voice harmony
const VOICE_RATIOS=[1.0,1.189,1.498,2.0];

const LANG_REGISTER={
  python: {base:265,spread:0.8},
  rust:   {base:185,spread:1.2},
  javascript:{base:305,spread:0.9},
  go:     {base:225,spread:1.4},
  bash:   {base:155,spread:0.6},
  lua:    {base:295,spread:1.0},
};

// ═══════════════════════════════════════════════════════════════════════════════
// MIDI EXPORT — minimal Format 1 MIDI serialization
// Each token → one MIDI note. Voices map to channels.
// ═══════════════════════════════════════════════════════════════════════════════

function exportMidi(score, language) {
  const TPQ = 480; // ticks per quarter note
  const reg = LANG_REGISTER[language] || {base:260, spread:1};
  const bpm = 50 + score.cyclomaticComplexity * 14;
  const baseFreq = Math.max(80, reg.base - score.maxDepth * 10);
  const tension = Math.min(score.cycles.length * 0.18, 0.85);

  // freq → MIDI note number (A4=440=69)
  const freqToMidi = f => Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(f / 440))));

  // Variable-length quantity encoding for MIDI delta times
  const vlq = (val) => {
    const bytes = [];
    bytes.push(val & 0x7f);
    val >>= 7;
    while (val > 0) {
      bytes.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    return bytes;
  };

  // Build note events per voice
  const voices = score.voices && score.voices.length > 0
    ? score.voices : [score.tokens];

  const tracks = voices.map((vtoks, vi) => {
    const events = [];
    let tick = 0;
    const vBase = baseFreq * (VOICE_RATIOS[vi] || 1);

    vtoks.forEach(tok => {
      const pr = getPhoneticProfile(tok.text);
      if (tok.role === "operator" || pr.syllables === 0) {
        // Percussion click — short note on channel 9
        const dur = Math.round(TPQ * 0.2);
        events.push({tick, type:"on", note:42, vel:56, ch:9});
        events.push({tick: tick + dur, type:"off", note:42, vel:0, ch:9});
        tick += Math.round(TPQ * 0.2);
        return;
      }
      const freq = Math.max(40, Math.min(vBase * (1 + pr.vowel * 0.4 - pr.plosive * 0.15), 2200));
      const note = freqToMidi(freq);
      const vel = Math.min(127, Math.round(0.34 * 127));
      const dur = Math.round(TPQ * Math.min(pr.syllables * 0.55, 1.4));
      const ch = Math.min(vi, 15);

      // Add harmonic overtones as simultaneous notes
      const harms = [1];
      if (tension > 0.25) harms.push(1.498);
      if (tension > 0.50) harms.push(1.189);
      harms.forEach(h => {
        const hn = freqToMidi(freq * h);
        if (hn >= 0 && hn <= 127) {
          events.push({tick, type:"on", note:hn, vel:Math.round(vel/harms.length), ch});
          events.push({tick: tick + dur, type:"off", note:hn, vel:0, ch});
        }
      });
      tick += Math.round(TPQ * Math.max(0.35, pr.syllables * 0.45));
    });

    // Sort by tick, then off before on at same tick
    events.sort((a,b) => a.tick - b.tick || (a.type==="off"?0:1) - (b.type==="off"?0:1));

    // Serialize track events with delta times
    const bytes = [];
    let lastTick = 0;
    events.forEach(e => {
      const delta = e.tick - lastTick;
      lastTick = e.tick;
      bytes.push(...vlq(delta));
      const status = e.type === "on" ? 0x90 : 0x80;
      bytes.push(status | (e.ch & 0x0f), e.note & 0x7f, e.vel & 0x7f);
    });
    // End of track
    bytes.push(0x00, 0xff, 0x2f, 0x00);
    return bytes;
  });

  // Set tempo meta event (microseconds per beat)
  const usPerBeat = Math.round(60000000 / bpm);
  const tempoTrack = [
    0x00, 0xff, 0x51, 0x03,
    (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff,
    // Track name
    0x00, 0xff, 0x03, 0x08, ...Array.from("codephon").map(c => c.charCodeAt(0)),
    0x00, 0xff, 0x2f, 0x00,
  ];

  // Assemble MIDI file
  const numTracks = tracks.length + 1;
  const header = [
    0x4d,0x54,0x68,0x64, // "MThd"
    0x00,0x00,0x00,0x06, // header length
    0x00,0x01,           // format 1
    (numTracks>>8)&0xff, numTracks&0xff,
    (TPQ>>8)&0xff, TPQ&0xff,
  ];

  const wrapTrack = (data) => {
    const len = data.length;
    return [
      0x4d,0x54,0x72,0x6b, // "MTrk"
      (len>>24)&0xff,(len>>16)&0xff,(len>>8)&0xff,len&0xff,
      ...data,
    ];
  };

  const midi = [...header, ...wrapTrack(tempoTrack), ...tracks.flatMap(wrapTrack)];
  return new Uint8Array(midi);
}

function downloadMidi(score, language) {
  const data = exportMidi(score, language);
  const blob = new Blob([data], {type:"audio/midi"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `codephon-${language}-${score.genre.replace(/\s+/g,"-")}.mid`;
  a.click();
  URL.revokeObjectURL(url);
}

// ═══════════════════════════════════════════════════════════════════════════════
// WAV EXPORT — render score offline and encode as 16-bit PCM WAV
// ═══════════════════════════════════════════════════════════════════════════════

function audioBufferToWav(buffer) {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;

  // Interleave channels
  const length = buffer.length * numChannels;
  const interleaved = new Float32Array(length);
  for (let ch = 0; ch < numChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < buffer.length; i++) {
      interleaved[i * numChannels + ch] = data[i];
    }
  }

  // Convert to 16-bit PCM
  const dataLength = length * (bitDepth / 8);
  const headerLength = 44;
  const wavBuffer = new ArrayBuffer(headerLength + dataLength);
  const view = new DataView(wavBuffer);

  // WAV header
  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitDepth / 8), true);
  view.setUint16(32, numChannels * (bitDepth / 8), true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  // Write samples
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, interleaved[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

class ScoreSonifier{
  constructor(){this.ctx=null;this.masterGain=null;this.isPlaying=false;this.scheduled=[];}

  // Build master gain + delay reverb on any AudioContext
  _createAudioGraph(ctx) {
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.55;
    masterGain.connect(ctx.destination);
    const delay = ctx.createDelay(3.0);
    const fb = ctx.createGain();
    const out = ctx.createGain();
    delay.delayTime.value = 0.22; fb.gain.value = 0.25; out.gain.value = 0.15;
    masterGain.connect(delay);
    delay.connect(fb); fb.connect(delay);
    delay.connect(out); out.connect(ctx.destination);
    return masterGain;
  }

  async init(){
    if(this.ctx)return;
    this.ctx=new(window.AudioContext||window.webkitAudioContext)();
    this.masterGain=this._createAudioGraph(this.ctx);
  }

  // ── Timbre engine ─────────────────────────────────────────────────────────
  // Each timbre is a synthesis strategy. Profile shapes which timbre fires
  // when mode="auto"; explicit mode overrides.
  //
  // Phonetic → instrument logic (auto mode):
  //   vowel-dominant  → voice (formant synth)
  //   plosive-dominant → brass (sawtooth + bright filter)
  //   fricative-dominant → reed/oboe (square + bandpass)
  //   nasal-dominant  → flute (sine + breath noise)
  //   operator/sigil  → percussion (resonant noise)
  //
  // Non-auto modes applied globally to all tokens.

  _selectTimbre(profile, mode) {
    if (mode && mode !== "auto") return mode;
    const {vowel,plosive,fricative,nasal} = profile;
    const dom = Math.max(vowel,plosive,fricative,nasal);
    if (dom === vowel    && vowel    > 0.3) return "voice";
    if (dom === plosive  && plosive  > 0.2) return "brass";
    if (dom === fricative&& fricative> 0.2) return "reed";
    if (dom === nasal    && nasal    > 0.2) return "flute";
    return "strings";
  }

  _freq(profile,base){return Math.max(40,Math.min(base*(1+profile.vowel*.4-profile.plosive*.15),2200));}

  _harmonics(tension){
    const h=[1];
    if(tension>0.25)h.push(1.498);
    if(tension>0.50)h.push(1.189);
    if(tension>0.70)h.push(1.782);
    return h;
  }

  // Core note scheduler — routes to correct synth based on timbre
  _note(timbre, profile, freq, gain, t, dur) {
    if (!this.ctx || !this.isPlaying) return;
    const resolved = this._selectTimbre(profile, timbre);
    switch(resolved) {
      case "voice":   return this._synthVoice(profile, freq, gain, t, dur);
      case "strings": return this._synthStrings(freq, gain, t, dur);
      case "brass":   return this._synthBrass(freq, gain, t, dur);
      case "reed":    return this._synthReed(freq, gain, t, dur);
      case "flute":   return this._synthFlute(freq, gain, t, dur);
      case "bird":    return this._synthBird(freq, gain, t, dur, profile);
      case "whale":   return this._synthWhale(freq, gain, t, dur, profile);
      default:        return this._synthStrings(freq, gain, t, dur);
    }
  }

  // VOICE — formant synthesis
  // Glottal buzz (sawtooth) through two resonant bandpass filters (F1, F2)
  // F1/F2 ratio encodes vowel identity: open vowels have high F1, close vowels low F1
  _synthVoice(profile, freq, gain, t, dur) {
    const buzz = this.ctx.createOscillator();
    buzz.type = "sawtooth";
    buzz.frequency.value = freq;
    // F1: open/close — higher for vowel-rich tokens
    const f1 = this.ctx.createBiquadFilter();
    f1.type = "bandpass";
    f1.frequency.value = 400 + profile.vowel * 600;  // 400–1000 Hz
    f1.Q.value = 8;
    // F2: front/back — nasal tokens push F2 down
    const f2 = this.ctx.createBiquadFilter();
    f2.type = "bandpass";
    f2.frequency.value = 1200 + profile.vowel * 800 - profile.nasal * 400;
    f2.Q.value = 10;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain * 0.7, t + 0.025);
    env.gain.setValueAtTime(gain * 0.7, t + dur * 0.7);
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.04));
    buzz.connect(f1); buzz.connect(f2);
    f1.connect(env); f2.connect(env);
    env.connect(this.masterGain);
    buzz.start(t); buzz.stop(t + dur + 0.05);
    this.scheduled.push(buzz);
  }

  // STRINGS — bowed sawtooth, slow attack, vibrato LFO
  _synthStrings(freq, gain, t, dur) {
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq;
    // Vibrato
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 5.5;
    lfoGain.gain.value = freq * 0.012;
    lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
    // Warm low-pass
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = freq * 4; lp.Q.value = 0.7;
    // Bow envelope — slow attack
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + Math.min(dur * 0.35, 0.12));
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.05));
    osc.connect(lp); lp.connect(env); env.connect(this.masterGain);
    osc.start(t); lfo.start(t); osc.stop(t+dur+0.05); lfo.stop(t+dur+0.05);
    this.scheduled.push(osc); this.scheduled.push(lfo);
  }

  // BRASS — bright sawtooth, hard attack, slight lip-buzz growl via detune
  _synthBrass(freq, gain, t, dur) {
    [0, 3, -3].forEach((detune, i) => {
      const osc = this.ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const hp = this.ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = freq * 0.8;
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(gain / 3, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.04));
      osc.connect(hp); hp.connect(env); env.connect(this.masterGain);
      osc.start(t); osc.stop(t+dur+0.04);
      this.scheduled.push(osc);
    });
  }

  // REED (oboe/clarinet) — square wave, tight bandpass, nasal buzz character
  _synthReed(freq, gain, t, dur) {
    const osc = this.ctx.createOscillator();
    osc.type = "square";
    osc.frequency.value = freq;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq * 2.2;
    bp.Q.value = 4;
    // Slight pitch instability — reed character
    const wobble = this.ctx.createOscillator();
    const wobbleG = this.ctx.createGain();
    wobble.frequency.value = 7;
    wobbleG.gain.value = freq * 0.008;
    wobble.connect(wobbleG); wobbleG.connect(osc.frequency);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + 0.018);
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.04));
    osc.connect(bp); bp.connect(env); env.connect(this.masterGain);
    osc.start(t); wobble.start(t); osc.stop(t+dur+0.04); wobble.stop(t+dur+0.04);
    this.scheduled.push(osc); this.scheduled.push(wobble);
  }

  // FLUTE — sine + breath noise (filtered white noise at low gain)
  _synthFlute(freq, gain, t, dur) {
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;
    // Breath noise
    const bufSz = Math.floor(this.ctx.sampleRate * Math.max(dur, 0.05));
    const noiseBuf = this.ctx.createBuffer(1, bufSz, this.ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSz; i++) nd[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const noiseFilter = this.ctx.createBiquadFilter();
    noiseFilter.type = "bandpass"; noiseFilter.frequency.value = freq; noiseFilter.Q.value = 20;
    const noiseGain = this.ctx.createGain(); noiseGain.gain.value = gain * 0.08;
    noise.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(this.masterGain);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain * 0.85, t + 0.03);
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.04));
    osc.connect(env); env.connect(this.masterGain);
    osc.start(t); noise.start(t); osc.stop(t+dur+0.05); noise.stop(t+dur+0.05);
    this.scheduled.push(osc); this.scheduled.push(noise);
  }

  // BIRD — FM synthesis (carrier + modulator sweep)
  // Clean code → short bright chirp; spaghetti → erratic warble
  // Phonetically: vowel-rich tokens get longer glides, plosive = sharp chip
  _synthBird(freq, gain, t, dur, profile) {
    const carrier = this.ctx.createOscillator();
    const modulator = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    carrier.type = "sine";
    // FM ratio: songbird-like 3:1 to 8:1
    const ratio = 3 + profile.vowel * 5;
    modulator.frequency.value = freq * ratio;
    modGain.gain.value = freq * (0.5 + profile.plosive * 2.5);
    // Pitch glide — chirp sweep upward for vowels, downward for plosives
    carrier.frequency.setValueAtTime(freq * (1 - profile.plosive * 0.3), t);
    carrier.frequency.exponentialRampToValueAtTime(
      freq * (1.4 + profile.vowel * 0.8),
      t + Math.max(dur * 0.8, 0.04)
    );
    modulator.connect(modGain); modGain.connect(carrier.frequency);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.04));
    carrier.connect(env); env.connect(this.masterGain);
    carrier.start(t); modulator.start(t);
    carrier.stop(t+dur+0.04); modulator.stop(t+dur+0.04);
    this.scheduled.push(carrier); this.scheduled.push(modulator);
  }

  // WHALE — slow FM, long glides, low frequencies, complex modulation
  // Deep dependency tangles → long unresolved phrases
  // Sync points → the long moan of a held call
  _synthWhale(freq, gain, t, dur, profile) {
    const whaleFreq = freq * 0.25; // whales live low
    const carrier = this.ctx.createOscillator();
    const mod1 = this.ctx.createOscillator();
    const mod2 = this.ctx.createOscillator();
    const mg1 = this.ctx.createGain();
    const mg2 = this.ctx.createGain();
    carrier.type = "sine";
    mod1.frequency.value = whaleFreq * 1.5;
    mod2.frequency.value = whaleFreq * 0.33;
    mg1.gain.value = whaleFreq * 0.8;
    mg2.gain.value = whaleFreq * 0.4;
    // Long slow glide
    carrier.frequency.setValueAtTime(whaleFreq, t);
    carrier.frequency.linearRampToValueAtTime(
      whaleFreq * (1 + profile.vowel * 0.6 - profile.plosive * 0.2),
      t + dur
    );
    mod1.connect(mg1); mg1.connect(carrier.frequency);
    mod2.connect(mg2); mg2.connect(carrier.frequency);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain * 1.1, t + Math.min(dur*0.4, 0.3));
    env.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.1));
    carrier.connect(env); env.connect(this.masterGain);
    carrier.start(t); mod1.start(t); mod2.start(t);
    carrier.stop(t+dur+0.1); mod1.stop(t+dur+0.1); mod2.stop(t+dur+0.1);
    this.scheduled.push(carrier); this.scheduled.push(mod1); this.scheduled.push(mod2);
  }

  // PERCUSSION — resonant noise burst, pitch-shifted by depth
  _click(t, gain=0.3, freq=200) {
    if (!this.ctx || !this.isPlaying) return;
    const sz = Math.floor(this.ctx.sampleRate * 0.06);
    const buf = this.ctx.createBuffer(1, sz, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i=0; i<sz; i++) d[i] = (Math.random()*2-1) * Math.pow(1-i/sz,3) * gain;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Resonant pitch gives operators distinct character
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = 3;
    src.connect(bp); bp.connect(this.masterGain);
    src.start(t);
    this.scheduled.push(src);
  }

  async play(code, language, onEvent, timbre="auto") {
    await this.init();
    if(this.ctx.state==="suspended") await this.ctx.resume();
    this.stop();
    this.isPlaying=true;

    const score=extractScore(code,language);
    const model=score.executionModel;
    const reg=LANG_REGISTER[language]||{base:260,spread:1};
    const bpm=50+score.cyclomaticComplexity*14;
    const beat=60/bpm;
    const baseFreq=Math.max(80,reg.base-score.maxDepth*10);
    const tension=Math.min(score.cycles.length*0.18,0.85);
    const silP=(score.isolatedCount/Math.max(1,score.nodes.length))*0.45;
    // Whale mode slows down; bird mode speeds up; quantized mode snaps to grid
    const beatAdj = timbre==="whale" ? beat*2.2 : timbre==="bird" ? beat*0.6 : beat;
    // Quantize note onsets to grid if plosive-dense (techno snap)
    const snapGrid = score.quantize
      ? (t) => Math.round(t / (beatAdj / (score.gridSubdivision||8))) * (beatAdj / (score.gridSubdivision||8))
      : (t) => t;

    let now=this.ctx.currentTime+0.15;

    // ── Kick/hihat pattern for techno mode (Rust + high plosive) ──────────
    if(score.genre==="techno"&&(timbre==="brass"||timbre==="auto")) {
      const barLen = beatAdj * 4;
      const bars = Math.ceil((score.tokens.length * beatAdj * 0.45) / barLen) + 1;
      for(let b=0;b<bars;b++){
        const barStart = now + b*barLen;
        // Kick on 1 and 3
        [0, barLen*0.5].forEach(offset=>{
          const t=barStart+offset;
          const sz=Math.floor(this.ctx.sampleRate*0.18);
          const buf=this.ctx.createBuffer(1,sz,this.ctx.sampleRate);
          const d=buf.getChannelData(0);
          for(let i=0;i<sz;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/sz,2)*0.6;
          const src=this.ctx.createBufferSource();
          src.buffer=buf;
          // Pitch down — kick character
          const bp=this.ctx.createBiquadFilter();
          bp.type="lowpass";bp.frequency.value=180;
          src.connect(bp);bp.connect(this.masterGain);
          src.start(t);this.scheduled.push(src);
        });
        // Hihat on 8th notes
        for(let h=0;h<8;h++){
          const t=barStart+h*(barLen/8);
          const sz=Math.floor(this.ctx.sampleRate*0.025);
          const buf=this.ctx.createBuffer(1,sz,this.ctx.sampleRate);
          const d=buf.getChannelData(0);
          for(let i=0;i<sz;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/sz,8)*(h%2===0?0.18:0.08);
          const src=this.ctx.createBufferSource();
          src.buffer=buf;
          const hp=this.ctx.createBiquadFilter();
          hp.type="highpass";hp.frequency.value=8000;
          src.connect(hp);hp.connect(this.masterGain);
          src.start(t);this.scheduled.push(src);
        }
      }
    }

    const cb=(delayMs,data)=>setTimeout(()=>{if(this.isPlaying)onEvent(data);},Math.max(0,delayMs));

    // Per-token note helper
    const playTok=(tok,t,vBase,gainScale=1)=>{
      const snapped=snapGrid(t);
      const pr=getPhoneticProfile(tok.text);
      if(tok.role==="operator"||pr.syllables===0){
        this._click(snapped, 0.22*gainScale, vBase*2);
        return beatAdj*0.2;
      }
      const freq=this._freq(pr,vBase+tok.depth*18);
      const dur=beatAdj*Math.min(pr.syllables*.55,1.4);
      // Harmonic tension — add overtones at interval ratios
      const harms=this._harmonics(tension);
      harms.forEach(h=>{
        this._note(timbre, pr, freq*h, (0.34*gainScale)/harms.length, snapped, dur);
      });
      return beatAdj*Math.max(0.35,pr.syllables*.45);
    };

    // ── SEQUENTIAL (Python, Rust, JS) ──
    if(model.style==="sequential"){
      score.tokens.forEach((tok,idx)=>{
        if(!this.isPlaying)return;
        if(Math.random()<silP*0.35){now+=beatAdj*0.4;return;}
        const step=playTok(tok,now,baseFreq);
        cb((now-this.ctx.currentTime)*1000,{type:"token",idx,tok,voice:0});
        now+=step;
      });
    }

    // ── CONCURRENT (Go) — polyphonic voices, staggered entry, fermata on chan ops ──
    else if(model.style==="concurrent"){
      const stagger=[0,beatAdj*.20,beatAdj*.40,beatAdj*.60];
      score.voices.forEach((vtoks,vi)=>{
        if(vtoks.length===0&&vi>0)return;
        let t=now+(stagger[vi]||0);
        const vBase=baseFreq*VOICE_RATIOS[vi];
        vtoks.forEach((tok,idx)=>{
          if(!this.isPlaying)return;
          const pr=getPhoneticProfile(tok.text);
          if(tok.isSync){
            // FERMATA — held note, all voices sustain
            this._note(timbre, pr, vBase*.75, 0.28, t, beatAdj*2.5);
            t+=beatAdj*2.5;
            cb((t-this.ctx.currentTime)*1000,{type:"sync",idx,tok,voice:vi});
            return;
          }
          if(tok.role==="operator"){this._click(t,0.18,vBase*2);t+=beatAdj*.15;return;}
          const step=playTok(tok,t,vBase,0.75);
          cb((t-this.ctx.currentTime)*1000,{type:"token",idx,tok,voice:vi});
          t+=step;
        });
      });
    }

    // ── PIPELINE (Bash) — call-and-response canon ──
    else if(model.style==="pipeline"){
      const echo=beatAdj*1.05;
      score.voices[0].forEach((tok,idx)=>{
        if(!this.isPlaying)return;
        const pr=getPhoneticProfile(tok.text);
        if(tok.isSync){
          now+=beatAdj*1.9;
          cb((now-this.ctx.currentTime)*1000,{type:"sync",idx,tok,voice:0});
          return;
        }
        if(tok.role==="operator"||pr.syllables===0){
          this._click(now,.38,baseFreq*2);
          this._click(now+echo*.8,.20,baseFreq*2.5);
          this._click(now+echo*1.5,.10,baseFreq*3);
          now+=beatAdj*.28; return;
        }
        const freq=this._freq(pr,baseFreq);
        const dur=beatAdj*.7;
        // Canon: same timbre, three staggered voices at rising pitches
        this._note(timbre, pr, freq,      0.32, now,          dur);
        this._note(timbre, pr, freq*1.26, 0.16, now+echo*.8,  dur*.8);
        this._note(timbre, pr, freq*1.50, 0.09, now+echo*1.5, dur*.6);
        cb((now-this.ctx.currentTime)*1000,{type:"token",idx,tok,voice:0});
        now+=beatAdj*Math.max(.4,pr.syllables*.5);
      });
    }

    // ── COROUTINE (Lua) — suspension & resolution ──
    else if(model.style==="coroutine"){
      let tA=now, tB=now+beatAdj*.55, cur=0;
      score.tokens.forEach((tok,idx)=>{
        if(!this.isPlaying)return;
        const pr=getPhoneticProfile(tok.text);
        if(tok.isSync){
          const holdFreq=cur===0?baseFreq*VOICE_RATIOS[0]:baseFreq*VOICE_RATIOS[1];
          this._note(timbre, pr, holdFreq, 0.22, cur===0?tA:tB, beatAdj*1.5);
          if(cur===0){tA+=beatAdj*1.5;cur=1;}else{tB+=beatAdj*1.5;cur=0;}
          const useT=cur===0?tA:tB;
          cb((useT-this.ctx.currentTime)*1000,{type:"yield",idx,tok,voice:cur});
          return;
        }
        const t=cur===0?tA:tB;
        const vBase=baseFreq*VOICE_RATIOS[cur];
        if(tok.role==="operator") this._click(t,0.16,vBase*2);
        else {
          const step=playTok(tok,t,vBase);
          cb((t-this.ctx.currentTime)*1000,{type:"token",idx,tok,voice:cur});
        }
        if(cur===0)tA+=beatAdj*.45; else tB+=beatAdj*.45;
      });
    }

    const endMs=(now-this.ctx.currentTime+1.8)*1000;
    setTimeout(()=>{this.isPlaying=false;onEvent({type:"end"});},endMs);
    return score;
  }

  // Offline render — produces an AudioBuffer of the full score
  async renderToBuffer(code, language, timbre="auto") {
    const score = extractScore(code, language);
    const model = score.executionModel;
    const reg = LANG_REGISTER[language] || {base:260, spread:1};
    const bpm = 50 + score.cyclomaticComplexity * 14;
    const beat = 60 / bpm;
    const baseFreq = Math.max(80, reg.base - score.maxDepth * 10);
    const tension = Math.min(score.cycles.length * 0.18, 0.85);
    const silP = (score.isolatedCount / Math.max(1, score.nodes.length)) * 0.45;
    const beatAdj = timbre==="whale" ? beat*2.2 : timbre==="bird" ? beat*0.6 : beat;
    const snapGrid = score.quantize
      ? (t) => Math.round(t / (beatAdj / (score.gridSubdivision||8))) * (beatAdj / (score.gridSubdivision||8))
      : (t) => t;

    // Estimate duration: token count * average beat spacing + padding
    const tokenCount = score.tokens.length;
    const estDuration = tokenCount * beatAdj * 0.55 + 4.0; // generous padding
    const sampleRate = 44100;
    const offlineCtx = new OfflineAudioContext(2, Math.ceil(sampleRate * estDuration), sampleRate);

    // Swap context and audio graph
    const savedCtx = this.ctx;
    const savedGain = this.masterGain;
    const savedScheduled = this.scheduled;
    const savedPlaying = this.isPlaying;

    this.ctx = offlineCtx;
    this.masterGain = this._createAudioGraph(offlineCtx);
    this.scheduled = [];
    this.isPlaying = true;

    let now = 0.15; // small offset from time 0

    // ── Kick/hihat pattern for techno mode ──
    if(score.genre==="techno"&&(timbre==="brass"||timbre==="auto")) {
      const barLen = beatAdj * 4;
      const bars = Math.ceil((tokenCount * beatAdj * 0.45) / barLen) + 1;
      for(let b=0;b<bars;b++){
        const barStart = now + b*barLen;
        [0, barLen*0.5].forEach(offset=>{
          const t=barStart+offset;
          const sz=Math.floor(this.ctx.sampleRate*0.18);
          const buf=this.ctx.createBuffer(1,sz,this.ctx.sampleRate);
          const d=buf.getChannelData(0);
          for(let i=0;i<sz;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/sz,2)*0.6;
          const src=this.ctx.createBufferSource();
          src.buffer=buf;
          const bp=this.ctx.createBiquadFilter();
          bp.type="lowpass";bp.frequency.value=180;
          src.connect(bp);bp.connect(this.masterGain);
          src.start(t);this.scheduled.push(src);
        });
        for(let h=0;h<8;h++){
          const t=barStart+h*(barLen/8);
          const sz=Math.floor(this.ctx.sampleRate*0.025);
          const buf=this.ctx.createBuffer(1,sz,this.ctx.sampleRate);
          const d=buf.getChannelData(0);
          for(let i=0;i<sz;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/sz,8)*(h%2===0?0.18:0.08);
          const src=this.ctx.createBufferSource();
          src.buffer=buf;
          const hp=this.ctx.createBiquadFilter();
          hp.type="highpass";hp.frequency.value=8000;
          src.connect(hp);hp.connect(this.masterGain);
          src.start(t);this.scheduled.push(src);
        }
      }
    }

    // Per-token note helper (same as play() but no callbacks)
    const playTok=(tok,t,vBase,gainScale=1)=>{
      const snapped=snapGrid(t);
      const pr=getPhoneticProfile(tok.text);
      if(tok.role==="operator"||pr.syllables===0){
        this._click(snapped, 0.22*gainScale, vBase*2);
        return beatAdj*0.2;
      }
      const freq=this._freq(pr,vBase+tok.depth*18);
      const dur=beatAdj*Math.min(pr.syllables*.55,1.4);
      const harms=this._harmonics(tension);
      harms.forEach(h=>{
        this._note(timbre, pr, freq*h, (0.34*gainScale)/harms.length, snapped, dur);
      });
      return beatAdj*Math.max(0.35,pr.syllables*.45);
    };

    // ── SEQUENTIAL ──
    if(model.style==="sequential"){
      score.tokens.forEach((tok)=>{
        if(!this.isPlaying)return;
        if(Math.random()<silP*0.35){now+=beatAdj*0.4;return;}
        const step=playTok(tok,now,baseFreq);
        now+=step;
      });
    }
    // ── CONCURRENT ──
    else if(model.style==="concurrent"){
      const stagger=[0,beatAdj*.20,beatAdj*.40,beatAdj*.60];
      score.voices.forEach((vtoks,vi)=>{
        if(vtoks.length===0&&vi>0)return;
        let t=now+(stagger[vi]||0);
        const vBase=baseFreq*VOICE_RATIOS[vi];
        vtoks.forEach((tok)=>{
          if(!this.isPlaying)return;
          const pr=getPhoneticProfile(tok.text);
          if(tok.isSync){
            this._note(timbre, pr, vBase*.75, 0.28, t, beatAdj*2.5);
            t+=beatAdj*2.5;
            return;
          }
          if(tok.role==="operator"){this._click(t,0.18,vBase*2);t+=beatAdj*.15;return;}
          const step=playTok(tok,t,vBase,0.75);
          t+=step;
        });
      });
    }
    // ── PIPELINE ──
    else if(model.style==="pipeline"){
      const echo=beatAdj*1.05;
      score.voices[0].forEach((tok)=>{
        if(!this.isPlaying)return;
        const pr=getPhoneticProfile(tok.text);
        if(tok.isSync){
          now+=beatAdj*1.9;
          return;
        }
        if(tok.role==="operator"||pr.syllables===0){
          this._click(now,.38,baseFreq*2);
          this._click(now+echo*.8,.20,baseFreq*2.5);
          this._click(now+echo*1.5,.10,baseFreq*3);
          now+=beatAdj*.28; return;
        }
        const freq=this._freq(pr,baseFreq);
        const dur=beatAdj*.7;
        this._note(timbre, pr, freq,      0.32, now,          dur);
        this._note(timbre, pr, freq*1.26, 0.16, now+echo*.8,  dur*.8);
        this._note(timbre, pr, freq*1.50, 0.09, now+echo*1.5, dur*.6);
        now+=beatAdj*Math.max(.4,pr.syllables*.5);
      });
    }
    // ── COROUTINE ──
    else if(model.style==="coroutine"){
      let tA=now, tB=now+beatAdj*.55, cur=0;
      score.tokens.forEach((tok)=>{
        if(!this.isPlaying)return;
        const pr=getPhoneticProfile(tok.text);
        if(tok.isSync){
          const holdFreq=cur===0?baseFreq*VOICE_RATIOS[0]:baseFreq*VOICE_RATIOS[1];
          this._note(timbre, pr, holdFreq, 0.22, cur===0?tA:tB, beatAdj*1.5);
          if(cur===0){tA+=beatAdj*1.5;cur=1;}else{tB+=beatAdj*1.5;cur=0;}
          return;
        }
        const t=cur===0?tA:tB;
        const vBase=baseFreq*VOICE_RATIOS[cur];
        if(tok.role==="operator") this._click(t,0.16,vBase*2);
        else {
          playTok(tok,t,vBase);
        }
        if(cur===0)tA+=beatAdj*.45; else tB+=beatAdj*.45;
      });
    }

    // Render the offline context
    const audioBuffer = await offlineCtx.startRendering();

    // Restore live context
    this.ctx = savedCtx;
    this.masterGain = savedGain;
    this.scheduled = savedScheduled;
    this.isPlaying = savedPlaying;

    return { audioBuffer, score };
  }

  stop(){
    this.isPlaying=false;
    this.scheduled.forEach(n=>{try{n.stop(0);}catch(e){}});
    this.scheduled=[];
  }
}

const sonifier=new ScoreSonifier();

// ═══════════════════════════════════════════════════════════════════════════════
// GRAPH VIZ
// ═══════════════════════════════════════════════════════════════════════════════

function GraphViz({score,language,activeVoice}){
  const ref=useRef(null);
  useEffect(()=>{
    if(!score||!ref.current)return;
    const canvas=ref.current;
    const ctx=canvas.getContext("2d");
    const W=canvas.width,H=canvas.height;
    ctx.clearRect(0,0,W,H);
    const{nodes,edges,cycles,bridges}=score;
    if(nodes.length===0){
      ctx.fillStyle="#4a6080";ctx.font="11px monospace";
      ctx.fillText("no function nodes detected",W/2-90,H/2);return;
    }
    const pos={};const byD={};
    nodes.forEach(n=>{(byD[n.depth]=byD[n.depth]||[]).push(n);});
    const depths=Object.keys(byD).map(Number).sort();
    const ds=H/(depths.length+1);
    depths.forEach((d,di)=>{
      const ns=byD[d];const xs=W/(ns.length+1);
      ns.forEach((n,ni)=>{pos[n.id]={x:xs*(ni+1),y:ds*(di+1)};});
    });
    edges.forEach(e=>{
      const f=pos[e.from],t=pos[e.to];if(!f||!t)return;
      const isBr=bridges.some(b=>b.from===e.from&&b.to===e.to);
      const isCy=cycles.some(c=>c.includes(e.from)&&c.includes(e.to));
      ctx.beginPath();ctx.moveTo(f.x,f.y);
      if(isCy){
        ctx.quadraticCurveTo((f.x+t.x)/2+30,(f.y+t.y)/2-30,t.x,t.y);
        ctx.strokeStyle="rgba(255,90,70,.55)";ctx.lineWidth=1.5;ctx.setLineDash([]);
      }else if(isBr){
        ctx.lineTo(t.x,t.y);ctx.strokeStyle="rgba(255,210,60,.45)";
        ctx.lineWidth=1;ctx.setLineDash([3,3]);
      }else{
        ctx.lineTo(t.x,t.y);ctx.strokeStyle="rgba(100,170,255,.28)";
        ctx.lineWidth=1;ctx.setLineDash([]);
      }
      ctx.stroke();ctx.setLineDash([]);
    });
    nodes.forEach(n=>{
      const p=pos[n.id];if(!p)return;
      const r=n.isolated?3.5:(n.isConcurrent?9:6);
      ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);
      ctx.fillStyle=n.isolated?"rgba(80,80,110,.35)":n.isConcurrent?"rgba(80,230,180,.8)":"rgba(100,190,255,.75)";
      ctx.strokeStyle=n.isolated?"rgba(80,80,110,.3)":n.isConcurrent?"rgba(150,255,220,.9)":"rgba(180,230,255,.85)";
      ctx.fill();ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle=n.isolated?"#444":n.isConcurrent?"#aff":"#9cf";
      ctx.font="9px monospace";
      ctx.fillText(n.name.slice(0,14),p.x+9,p.y+3);
    });
    // Voice legend for polyphonic
    if(score.executionModel.voices>1){
      const vcols=["rgba(100,190,255,.7)","rgba(80,230,180,.7)","rgba(255,180,80,.7)","rgba(200,120,255,.7)"];
      const vlabels={concurrent:["main","goroutine 1","goroutine 2","goroutine 3"],pipeline:["stage 0","stage 1","stage 2"],coroutine:["voice A","voice B","voice C"]};
      (vlabels[score.executionModel.style]||[]).forEach((lbl,i)=>{
        const active=activeVoice===i;
        ctx.fillStyle=active?vcols[i]:"rgba(60,70,90,.5)";
        ctx.font=`${active?"bold ":""}9px monospace`;
        ctx.fillText(`♩ ${lbl}`,6,12+i*14);
      });
    }
  },[score,language,activeVoice]);
  return <canvas ref={ref} width={340} height={210}
    style={{width:"100%",borderRadius:"4px",background:"rgba(0,0,0,.35)"}}/>;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SCORE MAP — piano-roll style voice visualization
// ═══════════════════════════════════════════════════════════════════════════════

function ScoreMap({score,activeVoice}){
  if(!score)return null;
  const model=score.executionModel;
  const cols=["#60a5fa","#34d399","#fbbf24","#a78bfa"];
  const labels={
    sequential:["melody"],
    concurrent:["main","goroutine 1","goroutine 2","goroutine 3"],
    pipeline:["stage 0","| stage 1","| stage 2"],
    coroutine:["voice A","voice B","voice C"],
  }[model.style]||["voice 0"];

  return(
    <div style={{background:"rgba(0,0,0,.28)",border:"1px solid #141e30",
      borderRadius:"4px",padding:"10px",marginTop:"10px"}}>
      <div style={{fontSize:"9px",color:"#4a6080",letterSpacing:".12em",
        textTransform:"uppercase",marginBottom:"6px"}}>Score / Voice Map</div>
      {score.voices.map((vtoks,vi)=>{
        if(vtoks.length===0&&vi>0)return null;
        const col=cols[vi%cols.length];
        const active=activeVoice===vi;
        return(
          <div key={vi} style={{marginBottom:"5px"}}>
            <div style={{fontSize:"9px",color:active?col:"#2d3a50",
              marginBottom:"2px",transition:"color .1s"}}>{labels[vi]||`v${vi}`}</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:"2px"}}>
              {vtoks.slice(0,70).map((tok,ti)=>(
                <div key={ti} title={tok.text} style={{
                  width:tok.isSync?"14px":tok.role==="operator"?"5px":"9px",
                  height:"7px",borderRadius:"1px",flexShrink:0,
                  background:tok.isSync?"rgba(255,200,60,.65)":
                    tok.role==="operator"?"rgba(80,90,120,.45)":
                    `${col}${active?"bb":"38"}`,
                  border:tok.isSync?"1px solid rgba(255,200,60,.85)":"none",
                  transition:"background .1s",
                }}/>
              ))}
              {vtoks.length>70&&<span style={{fontSize:"10px",color:"#4a6080",alignSelf:"center"}}>+{vtoks.length-70}</span>}
            </div>
          </div>
        );
      })}
      <div style={{marginTop:"5px",display:"flex",gap:"10px",fontSize:"9px",color:"#4a6080"}}>
        {[["token/note","#60a5fa"],["sync/fermata","rgba(255,200,60,.65)"],["operator/perc","rgba(80,90,120,.5)"]].map(([l,c])=>(
          <div key={l} style={{display:"flex",alignItems:"center",gap:"3px"}}>
            <div style={{width:"7px",height:"5px",background:c,borderRadius:"1px"}}/>
            <span>{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// TOPOLOGY METRICS
// ═══════════════════════════════════════════════════════════════════════════════

function TopoMetrics({score}){
  if(!score)return null;
  const rows=[
    {l:"functions",v:score.nodes.length,g:true},
    {l:"call edges",v:score.edges.length,g:true},
    {l:"cyclomatic cplx",v:score.cyclomaticComplexity,g:score.cyclomaticComplexity<5},
    {l:"H₁ cycles",v:score.cycles.length,g:score.cycles.length===0},
    {l:"bridge edges",v:score.bridges.length,g:score.bridges.length===0},
    {l:"isolated nodes",v:score.isolatedCount,g:score.isolatedCount===0},
    {l:"sync points",v:score.syncPoints.length,g:true},
    {l:"concurrent ops",v:score.concurrentTokens.length,g:true},
    {l:"pipe ops",v:score.pipeTokens.length,g:true},
    {l:"max nesting",v:score.maxDepth,g:score.maxDepth<4},
  ];
  return(
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"3px 10px",
      fontSize:"10.5px",fontFamily:"monospace"}}>
      {rows.map(r=>(
        <div key={r.l} style={{display:"flex",justifyContent:"space-between",
          padding:"2px 0",borderBottom:"1px solid rgba(255,255,255,.04)"}}>
          <span style={{color:"#3a4860"}}>{r.l}</span>
          <span style={{color:r.g?"#7ef":"#f97",fontWeight:"600"}}>{r.v}</span>
        </div>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// APP
// ═══════════════════════════════════════════════════════════════════════════════

const LANG_CFG={
  python:     {label:"Python",    color:"#3b82f6",accent:"#60a5fa"},
  rust:       {label:"Rust",      color:"#f97316",accent:"#fb923c"},
  javascript: {label:"JS/TS",     color:"#eab308",accent:"#facc15"},
  go:         {label:"Go",        color:"#34d399",accent:"#6ee7b7"},
  bash:       {label:"Bash",      color:"#a78bfa",accent:"#c4b5fd"},
  lua:        {label:"Lua",       color:"#f472b6",accent:"#f9a8d4"},
};
const VAR_CFG={
  clean:      {label:"Clean",     icon:"◆"},
  spaghetti:  {label:"Spaghetti", icon:"⟳"},
  concurrent: {label:"Concurrent",icon:"⫶"},
};

// ─── Language auto-detection ─────────────────────────────────────────────────
function detectLanguage(code, filename="") {
  const ext = filename.split(".").pop()?.toLowerCase();
  const extMap = {py:"python",rs:"rust",js:"javascript",jsx:"javascript",
    ts:"javascript",tsx:"javascript",go:"go",sh:"bash",bash:"bash",lua:"lua"};
  if (ext && extMap[ext]) return extMap[ext];
  if (/^#!.*python/m.test(code)) return "python";
  if (/^#!.*\b(ba)?sh\b/m.test(code)) return "bash";
  if (/\bfn\s+\w+|impl\s+\w+|pub\s+struct\b/.test(code)) return "rust";
  if (/\bfunc\s+\w+|:=\s/.test(code)) return "go";
  if (/\blocal\s+function\b|coroutine\.wrap/.test(code)) return "lua";
  if (/\bdef\s+\w+|import\s+\w+/.test(code)) return "python";
  return "javascript";
}

// ─── GitHub/GitLab repo file fetcher ─────────────────────────────────────────
async function fetchRepoFiles(repoUrl) {
  // Parse GitHub URLs: github.com/owner/repo or github.com/owner/repo/tree/branch/path
  const ghMatch = repoUrl.match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.+))?)?$/);
  if (!ghMatch) throw new Error("Unsupported URL — paste a GitHub repo link like github.com/owner/repo");
  const [,owner,repo,branch="main",subpath=""] = ghMatch;

  // Fetch file tree via GitHub API (no auth needed for public repos)
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;
  const res = await fetch(treeUrl);
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${res.statusText}`);
  const data = await res.json();

  const codeExts = /\.(py|rs|js|jsx|ts|tsx|go|sh|bash|lua)$/;
  const skipPaths = /node_modules|vendor|\.min\.|dist\/|build\/|__pycache__|\.git\//;
  let files = (data.tree||[])
    .filter(f => f.type === "blob" && codeExts.test(f.path) && !skipPaths.test(f.path));
  if (subpath) files = files.filter(f => f.path.startsWith(subpath));
  files = files.slice(0, 30); // cap at 30 files

  // Fetch file contents (parallel, capped)
  const results = await Promise.all(files.map(async f => {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${f.path}`);
      if (!r.ok) return null;
      const text = await r.text();
      if (text.length > 50000) return null; // skip huge files
      return { path: f.path, content: text, language: detectLanguage(text, f.path) };
    } catch { return null; }
  }));
  return results.filter(Boolean);
}

export default function App(){
  const[lang,setLang]=useState("python");
  const[variant,setVariant]=useState("clean");
  const[timbre,setTimbre]=useState("auto");
  const[isPlaying,setIsPlaying]=useState(false);
  const[score,setScore]=useState(null);
  const[activeVoice,setActiveVoice]=useState(0);
  const[lastEvent,setLastEvent]=useState(null);
  const[log,setLog]=useState([]);
  // Vocals state
  const[vocalsMode,setVocalsMode]=useState(false);
  const[vocalsStatus,setVocalsStatus]=useState("idle"); // idle|loading|speaking|done
  const[currentLyrics,setCurrentLyrics]=useState([]);
  const[activeLyricIdx,setActiveLyricIdx]=useState(-1);
  const[lyricsRewritten,setLyricsRewritten]=useState(false);
  const[apiKey,setApiKey]=useState(localStorage.getItem("codephon_api_key")||"");
  const uttRef=useRef(null);
  // Source mode: "presets" | "paste" | "repo"
  const[sourceMode,setSourceMode]=useState("presets");
  const[customCode,setCustomCode]=useState("");
  const[repoUrl,setRepoUrl]=useState("");
  const[repoFiles,setRepoFiles]=useState([]); // [{path,content,language}]
  const[repoFileIdx,setRepoFileIdx]=useState(0);
  const[repoLoading,setRepoLoading]=useState(false);
  const[repoError,setRepoError]=useState("");
  const[wavExporting,setWavExporting]=useState(false);
  // Continuous multi-file playback
  const[playAllMode,setPlayAllMode]=useState(false);
  const[playAllIdx,setPlayAllIdx]=useState(0);
  const playAllRef=useRef({active:false,idx:0});

  const presetCode=CODE_SAMPLES[lang]?.[variant]||CODE_SAMPLES[lang]?.clean||"";
  const code = sourceMode==="paste" ? customCode
    : sourceMode==="repo" && repoFiles.length ? repoFiles[repoFileIdx]?.content||""
    : presetCode;
  const effectiveLang = sourceMode==="paste" ? detectLanguage(customCode)
    : sourceMode==="repo" && repoFiles.length ? repoFiles[repoFileIdx]?.language||lang
    : lang;
  const lc=LANG_CFG[effectiveLang]||LANG_CFG.javascript;
  const model=EXECUTION_MODELS[effectiveLang]||EXECUTION_MODELS.javascript;

  const handlePlay=useCallback(async()=>{
    // Stop continuous playback if active
    if(playAllMode){
      playAllRef.current.active=false;
      sonifier.stop();setPlayAllMode(false);setIsPlaying(false);setActiveVoice(0);setLastEvent(null);
      return;
    }
    if(isPlaying){sonifier.stop();setIsPlaying(false);setActiveVoice(0);setLastEvent(null);return;}
    setIsPlaying(true);setLog([]);
    const s=await sonifier.play(code,effectiveLang,(evt)=>{
      if(evt.type==="end"){setIsPlaying(false);setActiveVoice(0);return;}
      setActiveVoice(evt.voice??0);
      setLastEvent(evt);
      setLog(prev=>[...prev.slice(-14),evt]);
    },timbre);
    setScore(s);
  },[code,effectiveLang,variant,timbre,isPlaying,playAllMode]);

  // --- Continuous multi-file playback ---
  const playNextFile=useCallback((idx)=>{
    if(!playAllRef.current.active||idx>=repoFiles.length){
      playAllRef.current.active=false;
      setPlayAllMode(false);setIsPlaying(false);setActiveVoice(0);
      return;
    }
    const file=repoFiles[idx];
    setRepoFileIdx(idx);setPlayAllIdx(idx);setIsPlaying(true);setLog([]);
    const delay=idx===0?0:1000; // 1s pause between files
    setTimeout(async()=>{
      if(!playAllRef.current.active) return;
      const s=await sonifier.play(file.content,file.language,(evt)=>{
        if(evt.type==="end"){
          setActiveVoice(0);
          // Chain to next file
          playNextFile(idx+1);
          return;
        }
        setActiveVoice(evt.voice??0);
        setLastEvent(evt);
        setLog(prev=>[...prev.slice(-14),evt]);
      },timbre);
      setScore(s);
    },delay);
  },[repoFiles,timbre]);

  const handlePlayAll=useCallback(()=>{
    if(playAllMode){
      // Stop continuous playback
      playAllRef.current.active=false;
      sonifier.stop();setPlayAllMode(false);setIsPlaying(false);setActiveVoice(0);setLastEvent(null);
      return;
    }
    if(!repoFiles.length) return;
    playAllRef.current.active=true;
    playAllRef.current.idx=0;
    setPlayAllMode(true);setPlayAllIdx(0);
    playNextFile(0);
  },[playAllMode,repoFiles,playNextFile]);

  useEffect(()=>{
    if(!code) return;
    const t=setTimeout(()=>{
      const s=extractScore(code,effectiveLang);
      setScore(s);
      if(isPlaying&&!playAllMode){sonifier.stop();setIsPlaying(false);}
    }, sourceMode==="paste"?400:0);
    return ()=>clearTimeout(t);
  },[effectiveLang,variant,sourceMode,repoFileIdx,customCode,isPlaying,playAllMode]);

  useEffect(()=>{
    return ()=>{ sonifier.stop(); playAllRef.current.active=false; };
  },[]);

  const modelDesc={
    sequential:"Single melodic line — complexity → tempo, cycles → harmonic tension, depth → pitch, isolated → silence",
    concurrent:"Goroutines enter as staggered voices · channel ops (<-) are fermatas — all voices sustain until sync resolves",
    pipeline:"Pipeline stages as canon — each stage echoes the previous · wait/&& are fermatas · & splits into parallel voices",
    coroutine:"Two voices that yield to each other — yield = suspension (held note), resume = resolution, voice handoff",
  }[model.style];

  return(
    <div style={{minHeight:"100vh",
      background:"linear-gradient(150deg,#06090f 0%,#0c1220 55%,#080d18 100%)",
      color:"#e2e8f0",fontFamily:"'Courier New',monospace",padding:"20px 22px"}}>

      <style>{`
        @media (max-width: 720px) {
          .codephon-grid { grid-template-columns: 1fr !important; }
        }
        @media (prefers-reduced-motion: reduce) {
          * { transition: none !important; animation: none !important; }
        }
      `}</style>

      {/* Header */}
      <div style={{marginBottom:"18px"}}>
        <div style={{fontSize:"9px",letterSpacing:".22em",color:"#5a7090",
          marginBottom:"3px",textTransform:"uppercase"}}>Code Phonaesthetics · Musical Score Engine</div>
        <h1 style={{fontSize:"19px",fontWeight:"700",margin:0,
          background:`linear-gradient(90deg,${lc.color},${lc.accent})`,
          WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>
          {model.style==="concurrent"?"concurrent voices — polyphony":
           model.style==="pipeline"?"pipeline — call and response":
           model.style==="coroutine"?"coroutine — suspension & resolution":
           "sequential — monophonic score"}
        </h1>
        <div style={{fontSize:"10px",color:"#5a7090",marginTop:"3px"}}>
          model: <span style={{color:lc.accent}}>{model.style}</span>
          {" · "}voices: <span style={{color:lc.accent}}>{model.voices}</span>
          {" · "}sync: <span style={{color:"rgba(255,200,60,.8)"}}>{model.syncKw.join(", ")}</span>
        </div>
      </div>

      <div className="codephon-grid" style={{display:"grid",gridTemplateColumns:"1fr minmax(280px, 355px)",gap:"16px",alignItems:"start"}}>

        {/* LEFT */}
        <div>
          {/* Language */}
          <div style={{display:"flex",gap:"5px",flexWrap:"wrap",marginBottom:"9px"}}>
            {Object.entries(LANG_CFG).map(([k,c])=>(
              <button key={k} onClick={()=>setLang(k)} style={{
                padding:"6px 13px",border:`1px solid ${lang===k?c.color:"#2a3a50"}`,
                borderRadius:"3px",background:lang===k?`${c.color}18`:"transparent",
                color:lang===k?c.accent:"#2d3a50",cursor:"pointer",
                fontSize:"11px",fontFamily:"monospace",fontWeight:lang===k?"700":"400",
                transition:"all .15s"}}>{c.label}</button>
            ))}
          </div>

          {/* Variant */}
          <div style={{display:"flex",gap:"5px",marginBottom:"10px"}}>
            {Object.entries(VAR_CFG).map(([k,c])=>(
              <button key={k} onClick={()=>setVariant(k)} style={{
                padding:"6px 12px",border:`1px solid ${variant===k?"#2d3a50":"#0e1520"}`,
                borderRadius:"3px",background:variant===k?"#0e1520":"transparent",
                color:variant===k?"#8899aa":"#1e2a3a",cursor:"pointer",
                fontSize:"10px",fontFamily:"monospace",transition:"all .15s"}}>
                {c.icon} {c.label}
              </button>
            ))}
          </div>

          {/* Timbre selector */}
          {(()=>{
            const TIMBRES=[
              {k:"auto",  label:"auto",    icon:"◐", desc:"phonetics choose instrument"},
              {k:"voice", label:"voice",   icon:"◉", desc:"formant synthesis — F1/F2"},
              {k:"strings",label:"strings",icon:"〜", desc:"bowed sawtooth + vibrato"},
              {k:"brass", label:"brass",   icon:"△", desc:"hard attack, bright harmonics"},
              {k:"reed",  label:"reed",    icon:"♦", desc:"oboe/clarinet — square + wobble"},
              {k:"flute", label:"flute",   icon:"○", desc:"sine + breath noise"},
              {k:"bird",  label:"bird",    icon:"↑", desc:"FM chirp — clean code sings"},
              {k:"whale", label:"whale",   icon:"〰", desc:"deep FM glide — slow, massive"},
            ];
            const timbreColor={
              auto:"#60a5fa", voice:"#f9a8d4", strings:"#c4b5fd",
              brass:"#fbbf24", reed:"#34d399", flute:"#67e8f9",
              bird:"#86efac", whale:"#a5b4fc",
            };
            return(
              <div style={{marginBottom:"12px"}}>
                <div style={{fontSize:"9px",color:"#5a7090",letterSpacing:".12em",
                  textTransform:"uppercase",marginBottom:"5px"}}>Timbre / Instrument</div>
                <div style={{display:"flex",gap:"4px",flexWrap:"wrap"}}>
                  {TIMBRES.map(({k,label,icon,desc})=>{
                    const active=timbre===k;
                    const col=timbreColor[k]||"#60a5fa";
                    return(
                      <button key={k} onClick={()=>setTimbre(k)} title={desc} style={{
                        padding:"6px 11px",
                        border:`1px solid ${active?col:"#0e1520"}`,
                        borderRadius:"3px",
                        background:active?`${col}18`:"transparent",
                        color:active?col:"#2d3a50",
                        cursor:"pointer",fontSize:"10px",fontFamily:"monospace",
                        transition:"all .15s",display:"flex",gap:"4px",alignItems:"center"}}>
                        <span style={{fontSize:"11px"}}>{icon}</span>{label}
                      </button>
                    );
                  })}
                </div>
                <div style={{marginTop:"4px",fontSize:"9px",color:"#4a6080"}}>
                  {TIMBRES.find(t=>t.k===timbre)?.desc||""}
                  {timbre==="bird"&&" · clean code = songbird, spaghetti = erratic warble"}
                  {timbre==="whale"&&" · deep dependencies as long unresolved calls — tempo halved"}
                  {timbre==="voice"&&" · vowel density shapes formant F1/F2 — this is how vowels work"}
                </div>
              </div>
            );
          })()}

          {/* Source mode toggle */}
          <div style={{display:"flex",gap:"5px",marginBottom:"10px"}}>
            {[["presets","◈","Built-in Samples"],["paste","✎","Paste Code"],["repo","⬡","From Repo"]].map(([k,icon,label])=>(
              <button key={k} onClick={()=>{setSourceMode(k);setRepoError("");}} style={{
                padding:"6px 12px",border:`1px solid ${sourceMode===k?"#60a5fa":"#0e1520"}`,
                borderRadius:"3px",background:sourceMode===k?"rgba(96,165,250,.1)":"transparent",
                color:sourceMode===k?"#60a5fa":"#2d3a50",cursor:"pointer",
                fontSize:"10px",fontFamily:"monospace",transition:"all .15s"}}>
                {icon} {label}
              </button>
            ))}
          </div>

          {/* Paste mode */}
          {sourceMode==="paste"&&(
            <div style={{marginBottom:"10px"}}>
              <textarea value={customCode} onChange={e=>setCustomCode(e.target.value)}
                placeholder="Paste code here — language auto-detected from shebang, keywords, or syntax"
                spellCheck={false}
                style={{width:"100%",minHeight:"180px",background:"rgba(0,0,0,.45)",
                  border:"1px solid #0e1828",borderRadius:"6px",padding:"12px 14px",
                  color:"#5a6e84",fontSize:"11px",lineHeight:"1.65",fontFamily:"'Courier New',monospace",
                  resize:"vertical",outline:"none"}}/>
              {customCode&&(
                <div style={{fontSize:"9px",color:"#4a6080",marginTop:"4px"}}>
                  detected: <span style={{color:(LANG_CFG[detectLanguage(customCode)]||LANG_CFG.javascript).accent}}>
                    {detectLanguage(customCode)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Repo mode */}
          {sourceMode==="repo"&&(
            <div style={{marginBottom:"10px"}}>
              <div style={{display:"flex",gap:"6px",marginBottom:"6px"}}>
                <input value={repoUrl} onChange={e=>setRepoUrl(e.target.value)}
                  placeholder="github.com/owner/repo  or  github.com/owner/repo/tree/main/src"
                  onKeyDown={e=>{if(e.key==="Enter")document.getElementById("fetch-repo-btn")?.click();}}
                  style={{flex:1,padding:"6px 10px",background:"rgba(0,0,0,.45)",
                    border:"1px solid #0e1828",borderRadius:"4px",color:"#5a6e84",
                    fontSize:"11px",fontFamily:"monospace",outline:"none"}}/>
                <button id="fetch-repo-btn" disabled={repoLoading||!repoUrl.trim()}
                  onClick={async()=>{
                    setRepoLoading(true);setRepoError("");setRepoFiles([]);setRepoFileIdx(0);
                    try{
                      const url=repoUrl.trim().replace(/^https?:\/\//,"https://");
                      const files=await fetchRepoFiles(url.startsWith("https")?url:"https://"+url);
                      if(!files.length) throw new Error("No supported source files found");
                      setRepoFiles(files);
                    }catch(e){setRepoError(e.message);}
                    setRepoLoading(false);
                  }}
                  style={{padding:"6px 14px",background:"rgba(96,165,250,.1)",
                    border:"1px solid #60a5fa",borderRadius:"4px",color:"#60a5fa",
                    fontSize:"10px",fontFamily:"monospace",cursor:"pointer",
                    opacity:repoLoading||!repoUrl.trim()?.5:1}}>
                  {repoLoading?"fetching…":"fetch"}
                </button>
              </div>
              {repoError&&<div style={{fontSize:"10px",color:"#f87171",marginBottom:"6px"}}>{repoError}</div>}
              {repoFiles.length>0&&(
                <div style={{display:"flex",gap:"4px",flexWrap:"wrap",marginBottom:"6px"}}>
                  {repoFiles.map((f,i)=>(
                    <button key={f.path} onClick={()=>setRepoFileIdx(i)} style={{
                      padding:"6px 10px",fontSize:"9px",fontFamily:"monospace",
                      border:`1px solid ${repoFileIdx===i?"#60a5fa":"#0e1520"}`,
                      borderRadius:"3px",background:repoFileIdx===i?"rgba(96,165,250,.1)":"transparent",
                      color:repoFileIdx===i?"#60a5fa":"#2d3a50",cursor:"pointer"}}>
                      {f.path.split("/").pop()}
                    </button>
                  ))}
                  <span style={{fontSize:"9px",color:"#4a6080",alignSelf:"center"}}>
                    {repoFiles.length} files · {repoFiles[repoFileIdx]?.language}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Code */}
          <div style={{background:"rgba(0,0,0,.45)",border:"1px solid #0e1828",borderRadius:"6px",overflow:"hidden"}}>
            <div style={{padding:"6px 12px",borderBottom:"1px solid #0e1828",
              display:"flex",alignItems:"center",gap:"8px"}}>
              <div style={{display:"flex",gap:"4px"}}>
                {["#ff5f57","#ffbd2e","#28ca41"].map(c=>(
                  <div key={c} style={{width:"8px",height:"8px",borderRadius:"50%",background:c,opacity:.55}}/>
                ))}
              </div>
              <span style={{fontSize:"9px",color:"#5a7090"}}>
                {sourceMode==="repo"&&repoFiles.length?repoFiles[repoFileIdx]?.path
                  :sourceMode==="paste"?`paste · ${detectLanguage(customCode)}`
                  :`${lang} · ${variant}`} · {timbre}
              </span>
              {lastEvent&&isPlaying&&(
                <span style={{marginLeft:"auto",fontSize:"9px",color:lc.accent}}>
                  {lastEvent.type==="sync"?"⏸":lastEvent.type==="yield"?"⇄":"♩"} {lastEvent.tok?.text||""}
                  {lastEvent.voice!==undefined&&<span style={{color:"#4a6080"}}> v{lastEvent.voice}</span>}
                </span>
              )}
            </div>
            <pre style={{margin:0,padding:"12px 14px",fontSize:"11px",lineHeight:"1.65",
              overflowX:"auto",maxHeight:"275px",color:"#5a6e84"}}>
              {code.split("\n").map((line,li)=>(
                <div key={li} style={{display:"flex"}}>
                  <span style={{color:"#2a3a50",minWidth:"22px",userSelect:"none",
                    paddingRight:"10px",textAlign:"right"}}>{li+1}</span>
                  <span>{line||" "}</span>
                </div>
              ))}
            </pre>
          </div>

          {/* Play */}
          <button onClick={handlePlay} style={{
            marginTop:"10px",width:"100%",padding:"10px",
            background:isPlaying&&!playAllMode?"rgba(239,68,68,.11)":playAllMode?"rgba(239,68,68,.11)":`${lc.color}16`,
            border:`1px solid ${isPlaying||playAllMode?"#ef4444":lc.color}`,
            borderRadius:"4px",color:isPlaying||playAllMode?"#f87171":lc.accent,
            fontSize:"12px",fontFamily:"monospace",cursor:"pointer",fontWeight:"600",
            letterSpacing:".06em",transition:"all .2s"}}>
            {playAllMode?`■  stop composition (${playAllIdx+1}/${repoFiles.length})`
              :isPlaying?"■  stop":"▶  render score"}
          </button>

          {/* Play All — continuous multi-file playback */}
          {sourceMode==="repo"&&repoFiles.length>1&&!isPlaying&&!playAllMode&&(
            <button onClick={handlePlayAll} style={{
              marginTop:"6px",width:"100%",padding:"11px",
              background:"linear-gradient(90deg,rgba(168,85,247,.12),rgba(96,165,250,.12))",
              border:"1px solid rgba(168,85,247,.45)",
              borderRadius:"4px",color:"#c4b5fd",
              fontSize:"12px",fontFamily:"monospace",cursor:"pointer",fontWeight:"600",
              letterSpacing:".06em",transition:"all .2s"}}>
              {"▶▶  play composition ("+repoFiles.length+" files · ~"+Math.ceil(repoFiles.length*20/60)+"m)"}
            </button>
          )}

          {/* Play All progress indicator */}
          {playAllMode&&(
            <div style={{marginTop:"6px",padding:"8px 12px",
              background:"rgba(168,85,247,.08)",border:"1px solid rgba(168,85,247,.25)",
              borderRadius:"4px",display:"flex",alignItems:"center",gap:"10px"}}>
              <div style={{flex:1}}>
                <div style={{fontSize:"10px",color:"#c4b5fd",fontFamily:"monospace",marginBottom:"4px"}}>
                  playing {playAllIdx+1}/{repoFiles.length}: <span style={{color:"#e2e8f0"}}>{repoFiles[playAllIdx]?.path?.split("/").pop()||""}</span>
                </div>
                <div style={{height:"3px",background:"rgba(168,85,247,.15)",borderRadius:"2px",overflow:"hidden"}}>
                  <div style={{height:"100%",width:`${((playAllIdx+1)/repoFiles.length)*100}%`,
                    background:"linear-gradient(90deg,#a855f7,#60a5fa)",
                    borderRadius:"2px",transition:"width .5s ease"}}/>
                </div>
              </div>
              <button onClick={handlePlayAll} style={{
                padding:"4px 10px",background:"rgba(239,68,68,.1)",border:"1px solid #ef4444",
                borderRadius:"3px",color:"#f87171",fontSize:"10px",fontFamily:"monospace",
                cursor:"pointer"}}>
                ■ stop
              </button>
            </div>
          )}

          {/* MIDI + WAV export */}
          {score&&(
            <div style={{display:"flex",gap:"6px",marginTop:"6px"}}>
              <button onClick={()=>downloadMidi(score,effectiveLang)} style={{
                flex:1,padding:"7px",
                background:"rgba(96,165,250,.08)",border:"1px solid #1e3a5f",
                borderRadius:"4px",color:"#60a5fa",fontSize:"10px",fontFamily:"monospace",
                cursor:"pointer",letterSpacing:".06em",transition:"all .2s"}}>
                ⬇ export MIDI
              </button>
              <button disabled={wavExporting} onClick={async()=>{
                setWavExporting(true);
                try {
                  const {audioBuffer, score:s} = await sonifier.renderToBuffer(code, effectiveLang, timbre);
                  const blob = audioBufferToWav(audioBuffer);
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `codephon-${effectiveLang}-${(s.genre||"score").replace(/\s+/g,"-")}.wav`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch(e) { console.error("WAV export failed:", e); }
                setWavExporting(false);
              }} style={{
                flex:1,padding:"7px",
                background:wavExporting?"rgba(168,85,247,.15)":"rgba(168,85,247,.08)",
                border:`1px solid ${wavExporting?"#a855f7":"#3b1f6e"}`,
                borderRadius:"4px",color:wavExporting?"#c4b5fd":"#a855f7",
                fontSize:"10px",fontFamily:"monospace",
                cursor:wavExporting?"wait":"pointer",
                letterSpacing:".06em",transition:"all .2s",
                opacity:wavExporting?0.7:1}}>
                {wavExporting?"rendering…":"⬇ export WAV"}
              </button>
            </div>
          )}

          {/* Vocals / narrate */}
          <div style={{marginTop:"8px",display:"flex",gap:"6px",alignItems:"center"}}>
            <button onClick={async()=>{
              if(vocalsStatus==="speaking"){
                window.speechSynthesis?.cancel();
                setVocalsStatus("idle");setActiveLyricIdx(-1);
                return;
              }
              const comments=extractComments(code,effectiveLang);
              if(comments.length===0){setVocalsStatus("done");return;}
              setVocalsStatus("loading");
              const genre=score?.genre||"chamber music";
              let lyrics;
              let rewritten=false;
              try{
                const result=await rewriteAsLyrics(comments,genre,effectiveLang,apiKey);
                lyrics=result.lyrics;rewritten=result.rewritten;
              } catch(e){ lyrics=comments; }
              setCurrentLyrics(lyrics);
              setLyricsRewritten(rewritten);
              setVocalsStatus("speaking");
              let wordCount=0;
              speakLyrics(lyrics,genre,(charIdx)=>{
                const idx=Math.floor(wordCount/3);
                setActiveLyricIdx(Math.min(idx,lyrics.length-1));
                wordCount++;
              });
              // Poll for end
              const poll=setInterval(()=>{
                if(!window.speechSynthesis?.speaking){
                  setVocalsStatus("done");setActiveLyricIdx(-1);
                  clearInterval(poll);
                }
              },300);
            }} style={{
              flex:1,padding:"8px",
              background:vocalsStatus==="speaking"?"rgba(249,168,212,.12)":"rgba(255,255,255,.03)",
              border:`1px solid ${vocalsStatus==="speaking"?"#f472b6":"#141e2c"}`,
              borderRadius:"4px",
              color:vocalsStatus==="speaking"?"#f9a8d4":vocalsStatus==="loading"?"#94a3b8":"#3a4860",
              fontSize:"11px",fontFamily:"monospace",cursor:"pointer",
              transition:"all .2s",
            }}>
              {vocalsStatus==="loading"?(apiKey?"… rewriting comments as lyrics":"… preparing comments"):
               vocalsStatus==="speaking"?"◼  stop vocals":
               "🎤  narrate comments"}
            </button>
            <div title="Comments become genre-aware lyrics, spoken over the score via Web Speech API"
              style={{fontSize:"9px",color:"#5a7090",cursor:"help"}}>?</div>
          </div>
          {currentLyrics.length>0&&vocalsStatus!=="idle"&&(
            <div style={{marginTop:"3px",fontSize:"8px",color:lyricsRewritten?"#a78bfa":"#4a5568",
              fontFamily:"monospace",textAlign:"right",paddingRight:"4px"}}>
              {lyricsRewritten?"(lyrics by claude)":"(raw comments)"}
            </div>
          )}
          {!apiKey&&(
            <div style={{marginTop:"6px",fontSize:"9px"}}>
              <input type="password" placeholder="Anthropic API key (for lyric rewriting)"
                value={apiKey} onChange={e=>{setApiKey(e.target.value);localStorage.setItem("codephon_api_key",e.target.value);}}
                style={{width:"100%",padding:"5px 8px",background:"rgba(0,0,0,.35)",
                  border:"1px solid #1e3a5f",borderRadius:"3px",color:"#5a7090",
                  fontSize:"10px",fontFamily:"monospace",outline:"none",boxSizing:"border-box"}}/>
              <div style={{marginTop:"2px",color:"#3a4860",fontSize:"8px"}}>
                optional — without key, raw comments are narrated instead of rewritten lyrics
              </div>
            </div>
          )}

          {/* Lyrics display */}
          {currentLyrics.length>0&&(
            <div style={{marginTop:"6px",background:"rgba(0,0,0,.25)",border:"1px solid #0e1828",
              borderRadius:"4px",padding:"8px",maxHeight:"80px",overflowY:"auto"}}>
              {currentLyrics.map((lyric,i)=>(
                <div key={i} style={{
                  fontSize:"10px",padding:"1px 0",
                  color:activeLyricIdx===i?"#f9a8d4":"#2d3a50",
                  fontStyle:"italic",
                  transition:"color .15s",
                  borderLeft:activeLyricIdx===i?"2px solid #f472b6":"2px solid transparent",
                  paddingLeft:"6px",
                }}>{lyric}</div>
              ))}
            </div>
          )}

          {/* Model description */}
          <div style={{marginTop:"8px",padding:"8px 10px",background:"rgba(0,0,0,.2)",
            border:"1px solid #0e1828",borderRadius:"3px",fontSize:"9.5px",color:"#4a6080",lineHeight:"1.5"}}>
            <span style={{color:lc.accent}}>{model.style}</span>{" · "}{modelDesc}
          </div>

          {/* Legend */}
          <div style={{marginTop:"10px",display:"flex",flexWrap:"wrap",gap:"8px",fontSize:"9px",color:"#5a7090"}}>
            {[["#f9a8d4","voice: F1/F2 formant"],["#c4b5fd","strings: bow+vibrato"],
              ["#fbbf24","brass: hard attack"],["#34d399","reed: square+wobble"],
              ["#67e8f9","flute: sine+breath"],["#86efac","bird: FM chirp"],
              ["#a5b4fc","whale: deep FM glide"],["rgba(255,200,60,.7)","yellow=sync/fermata"]].map(([c,l])=>(
              <div key={l} style={{display:"flex",alignItems:"center",gap:"3px"}}>
                <div style={{width:"7px",height:"7px",borderRadius:"1px",background:c}}/>
                <span>{l}</span>
              </div>
            ))}
          </div>

          {/* Event log */}
          {log.length>0&&(
            <div style={{marginTop:"8px",background:"rgba(0,0,0,.25)",border:"1px solid #0e1828",
              borderRadius:"3px",padding:"7px",maxHeight:"72px",overflowY:"auto"}}>
              {log.map((e,i)=>(
                <div key={i} style={{fontSize:"9px",display:"flex",gap:"8px",
                  color:e.type==="sync"||e.type==="yield"?"rgba(255,200,60,.8)":"#1e2a3a"}}>
                  <span>{e.type==="sync"?"⏸ fermata":e.type==="yield"?"⇄ yield":"♩"}</span>
                  <span style={{color:"#4a6080"}}>v{e.voice??0}</span>
                  <span>{e.tok?.text||""}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* RIGHT */}
        <div>
          <div style={{fontSize:"9px",color:"#5a7090",marginBottom:"5px",
            letterSpacing:".12em",textTransform:"uppercase"}}>Call / Dependency Graph</div>
          <GraphViz score={score} language={lang} activeVoice={activeVoice}/>
          <ScoreMap score={score} activeVoice={activeVoice}/>
          <div style={{marginTop:"10px",fontSize:"9px",color:"#5a7090",
            letterSpacing:".12em",textTransform:"uppercase",marginBottom:"5px"}}>
            Topology → Music
          </div>
          <TopoMetrics score={score}/>

          {/* Genre + dissonance */}
          {score&&(
            <div style={{marginTop:"10px",background:"rgba(0,0,0,.22)",border:"1px solid #0e1828",
              borderRadius:"4px",padding:"10px",fontSize:"10px"}}>
              <div style={{color:"#5a7090",marginBottom:"6px",fontSize:"9px",
                letterSpacing:".12em",textTransform:"uppercase"}}>Classification</div>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:"5px"}}>
                <span style={{color:"#3a4860"}}>genre</span>
                <span style={{color:lc.accent,fontWeight:"700"}}>{score.genre}</span>
              </div>
              <div style={{fontSize:"9px",color:"#4a6080",marginBottom:"8px"}}>{score.genreReason}</div>
              {score.quantize&&(
                <div style={{fontSize:"9px",color:"rgba(255,200,60,.8)",marginBottom:"6px"}}>
                  ⊞ quantized to {score.gridSubdivision}-note grid
                </div>
              )}
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:"3px"}}>
                <span style={{color:"#3a4860"}}>dissonance</span>
                <span style={{color:score.dissonance<0.2?"#7ef":score.dissonance<0.5?"#fc7":"#f97",
                  fontWeight:"700"}}>{score.dissonance.toFixed(3)}</span>
              </div>
              <div style={{width:"100%",height:"4px",background:"rgba(255,255,255,.05)",borderRadius:"2px",overflow:"hidden"}}>
                <div style={{
                  width:`${score.dissonance*100}%`,height:"100%",borderRadius:"2px",
                  background:score.dissonance<0.2?"#7ef":score.dissonance<0.5?"#fc7":"#f97",
                  transition:"width .4s",
                }}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:"10px",
                color:"#5a7090",marginTop:"2px"}}>
                <span>consonant</span><span>dissonant</span>
              </div>
              <div style={{marginTop:"6px",display:"flex",gap:"12px",fontSize:"9px",color:"#4a6080"}}>
                <span>avg plosive: <span style={{color:"#fbbf24"}}>{score.avgPlosive}</span></span>
                <span>avg vowel: <span style={{color:"#f9a8d4"}}>{score.avgVowel}</span></span>
              </div>
            </div>
          )}

          {/* Topology → sound key */}
          <div style={{marginTop:"10px",background:"rgba(0,0,0,.22)",border:"1px solid #0e1828",
            borderRadius:"4px",padding:"9px",fontSize:"9.5px"}}>
            <div style={{color:"#5a7090",marginBottom:"5px",fontSize:"9px",
              letterSpacing:".12em",textTransform:"uppercase"}}>Score Mapping</div>
            {[
              ["nesting depth","pitch register (lower = deeper)"],
              ["cyclomatic cplx","tempo (complex = faster)"],
              ["H₁ cycles","harmonic tension / dissonance"],
              ["bridge edges","fragile thin timbre"],
              ["isolated nodes","silence / rest"],
              ["goroutine spawn","new voice enters"],
              ["chan / <- / yield","fermata — all hold"],
              ["pipe |","canon echo delayed"],
              ["coroutine yield","voice suspension"],
            ].map(([t,s])=>(
              <div key={t} style={{display:"flex",gap:"5px",padding:"2px 0",
                borderBottom:"1px solid rgba(255,255,255,.03)"}}>
                <span style={{color:"#4a7fa5",minWidth:"115px"}}>{t}</span>
                <span style={{color:"#4a6080"}}>→ {s}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
