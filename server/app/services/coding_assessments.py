"""AI-generated coding & concept assessments for students.

Scoring rules (the machine score is the only score):
- A coding problem is worth `marks`, split evenly over its test cases. A test case earns its share only when the
  submitted program, executed in the sandbox (services.code_runner), prints the expected output.
- A concept (multiple-choice) question earns its marks only when the chosen option matches the answer key.
- machine_score = sum of earned marks; score_pct = machine_score / machine_max x 100 (1 decimal).
AI feedback is generated after the score is stored, saved in ai_feedback_json, and never read back into any score.

AI-generated test cases are checked before a student sees them: the generator also writes a Python reference solution,
which is executed against every test; a test whose expected output the reference does not reproduce is dropped, and a
problem left with fewer than two valid tests is dropped. Without a sandbox, AI coding problems cannot be validated, so
only the built-in question bank (whose tests are fixed) and concept questions are offered.
"""
import json
import os
import random
from typing import Any, Dict, List, Optional, Tuple

from ..db import safe_json_parse
from . import code_runner as cr

STATUS_LABELS = {"pending": "Pending", "in_progress": "In Progress", "submitted": "Submitted", "completed": "Completed"}
DIFFICULTIES = ("Easy", "Medium", "Hard")
TOPICS = ("Arrays & Strings", "Hashing", "Sorting & Searching", "Recursion", "Math & Logic", "Data Structures")
CODING_MARKS = {"Easy": 10, "Medium": 15, "Hard": 20}
CONCEPT_MARKS = 2

STARTER = {
    "python": "import sys\n\ndef main():\n    data = sys.stdin.read().split()\n    # write your solution here\n\nmain()\n",
    "javascript": "const data = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/);\n// write your solution here\n",
    "java": "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // write your solution here\n    }\n}\n",
    "cpp": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    // write your solution here\n    return 0;\n}\n",
    "c": "#include <stdio.h>\n\nint main(void) {\n    /* write your solution here */\n    return 0;\n}\n",
}

# Fixed question bank: used when the AI service is unavailable or its problems cannot be validated. Each problem's tests
# were produced by its reference solution, so they are correct by construction.
BANK: List[Dict[str, Any]] = [
    {"title": "Sum of Even Numbers", "topic": "Arrays & Strings", "difficulty": "Easy",
     "prompt": "The first line holds N. The second line holds N integers. Print the sum of the even integers.",
     "inputFormat": "N, then N space-separated integers", "outputFormat": "One integer",
     "reference": "import sys\nd=list(map(int,sys.stdin.read().split()))\nprint(sum(x for x in d[1:1+d[0]] if x%2==0))",
     "tests": [("5\n1 2 3 4 5", "6", False), ("3\n7 9 11", "0", False), ("6\n-2 4 -6 8 1 0", "4", True), ("1\n100", "100", True)]},
    {"title": "Reverse Words", "topic": "Arrays & Strings", "difficulty": "Easy",
     "prompt": "Read one line of words separated by single spaces and print the words in reverse order, separated by single spaces.",
     "inputFormat": "One line of text", "outputFormat": "The words in reverse order",
     "reference": "import sys\nprint(' '.join(sys.stdin.read().split()[::-1]))",
     "tests": [("hello world", "world hello", False), ("one", "one", False), ("a b c d", "d c b a", True), ("campus proof iq", "iq proof campus", True)]},
    {"title": "First Non-Repeating Character", "topic": "Hashing", "difficulty": "Medium",
     "prompt": "Read a lowercase string and print the first character that occurs exactly once. Print -1 if there is none.",
     "inputFormat": "One lowercase string", "outputFormat": "One character, or -1",
     "reference": "import sys\nfrom collections import Counter\ns=sys.stdin.read().strip()\nc=Counter(s)\nprint(next((ch for ch in s if c[ch]==1),'-1'))",
     "tests": [("leetcode", "l", False), ("aabb", "-1", False), ("swiss", "w", True), ("z", "z", True), ("abcabcd", "d", True)]},
    {"title": "Two Sum Indices", "topic": "Hashing", "difficulty": "Medium",
     "prompt": "The first line holds N and a target T. The second line holds N integers. Print the 0-based indices i < j of the first pair "
               "(smallest j, then smallest i) whose values add up to T, separated by a space. Print -1 if no pair exists.",
     "inputFormat": "N T, then N integers", "outputFormat": "i j, or -1",
     "reference": "import sys\nd=list(map(int,sys.stdin.read().split()))\nn,t=d[0],d[1]\na=d[2:2+n]\nseen={}\nres='-1'\nfor j,x in enumerate(a):\n    if t-x in seen:\n        res=f'{seen[t-x]} {j}'\n        break\n    seen.setdefault(x,j)\nprint(res)",
     "tests": [("4 9\n2 7 11 15", "0 1", False), ("3 6\n3 2 4", "1 2", False), ("3 10\n1 2 3", "-1", True), ("5 8\n4 4 1 7 1", "0 1", True)]},
    {"title": "Binary Search Position", "topic": "Sorting & Searching", "difficulty": "Easy",
     "prompt": "The first line holds N and X. The second line holds N sorted integers. Print the 0-based index of X, or -1 if X is absent.",
     "inputFormat": "N X, then N sorted integers", "outputFormat": "One integer",
     "reference": "import sys\nd=list(map(int,sys.stdin.read().split()))\nn,x=d[0],d[1]\na=d[2:2+n]\nprint(a.index(x) if x in a else -1)",
     "tests": [("5 7\n1 3 5 7 9", "3", False), ("3 4\n1 2 3", "-1", False), ("1 1\n1", "0", True), ("6 10\n2 4 6 8 10 12", "4", True)]},
    {"title": "Merge Overlapping Intervals", "topic": "Sorting & Searching", "difficulty": "Hard",
     "prompt": "The first line holds N. Each of the next N lines holds an interval 'start end'. Merge all overlapping intervals and print "
               "each merged interval on its own line as 'start end', sorted by start. Intervals that touch (end == next start) overlap.",
     "inputFormat": "N, then N lines of two integers", "outputFormat": "One merged interval per line",
     "reference": "import sys\nd=list(map(int,sys.stdin.read().split()))\nn=d[0]\niv=sorted((d[1+2*i],d[2+2*i]) for i in range(n))\nout=[]\nfor s,e in iv:\n    if out and s<=out[-1][1]:\n        out[-1][1]=max(out[-1][1],e)\n    else:\n        out.append([s,e])\nprint('\\n'.join(f'{s} {e}' for s,e in out))",
     "tests": [("4\n1 3\n2 6\n8 10\n15 18", "1 6\n8 10\n15 18", False), ("2\n1 4\n4 5", "1 5", False), ("3\n5 6\n1 2\n3 4", "1 2\n3 4\n5 6", True),
               ("3\n1 10\n2 3\n4 8", "1 10", True)]},
    {"title": "Factorial Digit Sum", "topic": "Math & Logic", "difficulty": "Medium",
     "prompt": "Read N (0 <= N <= 100) and print the sum of the digits of N!.",
     "inputFormat": "One integer N", "outputFormat": "One integer",
     "reference": "import sys, math\nn=int(sys.stdin.read().strip())\nprint(sum(map(int,str(math.factorial(n)))))",
     "tests": [("10", "27", False), ("0", "1", False), ("5", "3", True), ("25", "72", True)]},
    {"title": "Balanced Brackets", "topic": "Data Structures", "difficulty": "Medium",
     "prompt": "Read a string of the characters ()[]{} and print YES if the brackets are balanced, otherwise NO.",
     "inputFormat": "One string", "outputFormat": "YES or NO",
     "reference": "import sys\ns=sys.stdin.read().strip()\nst=[]\np={')':'(',']':'[','}':'{'}\nok=True\nfor ch in s:\n    if ch in '([{':\n        st.append(ch)\n    elif ch in p:\n        if not st or st.pop()!=p[ch]:\n            ok=False\n            break\nprint('YES' if ok and not st else 'NO')",
     "tests": [("([]{})", "YES", False), ("([)]", "NO", False), ("((", "NO", True), ("{[()()]}", "YES", True)]},
    {"title": "Count Ways to Climb Stairs", "topic": "Recursion", "difficulty": "Medium",
     "prompt": "You can climb 1 or 2 steps at a time. Read N (1 <= N <= 80) and print the number of distinct ways to reach step N.",
     "inputFormat": "One integer N", "outputFormat": "One integer",
     "reference": "import sys\nn=int(sys.stdin.read().strip())\na,b=1,1\nfor _ in range(n):\n    a,b=b,a+b\nprint(a)",
     "tests": [("2", "2", False), ("3", "3", False), ("10", "89", True), ("45", "1836311903", True)]},
]

CONCEPT_BANK: List[Dict[str, Any]] = [
    {"topic": "Complexity", "q": "What is the worst-case time complexity of binary search on a sorted array of N elements?",
     "options": ["O(1)", "O(log N)", "O(N)", "O(N log N)"], "answer": 1, "explanation": "Each step halves the search range."},
    {"topic": "Hashing", "q": "What is the average-case time to look up a key in a well-distributed hash table?",
     "options": ["O(1)", "O(log N)", "O(N)", "O(N^2)"], "answer": 0, "explanation": "A good hash spreads keys so each bucket holds few items."},
    {"topic": "Data Structures", "q": "Which data structure gives last-in, first-out (LIFO) access?",
     "options": ["Queue", "Stack", "Heap", "Linked hash map"], "answer": 1, "explanation": "A stack pops the most recently pushed item first."},
    {"topic": "Sorting & Searching", "q": "Which sorting algorithm is stable and runs in O(N log N) in the worst case?",
     "options": ["Quick sort", "Heap sort", "Merge sort", "Selection sort"], "answer": 2, "explanation": "Merge sort is stable and always O(N log N)."},
    {"topic": "Recursion", "q": "What does every terminating recursive function need?",
     "options": ["A loop", "A global variable", "A base case", "Two parameters"], "answer": 2, "explanation": "The base case stops the recursion."},
    {"topic": "Complexity", "q": "Two nested loops, each over N items, with constant work inside, take how long?",
     "options": ["O(N)", "O(N log N)", "O(N^2)", "O(2^N)"], "answer": 2, "explanation": "N iterations of an O(N) inner loop."},
    {"topic": "Data Structures", "q": "Which structure efficiently returns the minimum element repeatedly while items are inserted?",
     "options": ["Array", "Min-heap", "Stack", "Queue"], "answer": 1, "explanation": "A min-heap gives O(log N) insert and O(1) peek of the minimum."},
    {"topic": "Arrays & Strings", "q": "In most languages, what is the index of the last element of an array of length N?",
     "options": ["N", "N - 1", "N + 1", "1"], "answer": 1, "explanation": "Indexing starts at 0."},
]


def _bank_problem(p: Dict[str, Any], idx: int) -> Dict[str, Any]:
    return {"id": f"c{idx + 1}", "title": p["title"], "topic": p["topic"], "difficulty": p["difficulty"], "prompt": p["prompt"],
            "inputFormat": p.get("inputFormat"), "outputFormat": p.get("outputFormat"), "marks": CODING_MARKS.get(p["difficulty"], 10),
            "tests": [{"input": i, "expected": o, "hidden": h} for i, o, h in p["tests"]]}


def bank_questions(topic: Optional[str], difficulty: Optional[str], coding_count: int, concept_count: int,
                   rng: Optional[random.Random] = None) -> Tuple[List[dict], List[dict]]:
    rng = rng or random.Random()
    pool = [p for p in BANK if (not topic or p["topic"] == topic)] or list(BANK)
    pref = [p for p in pool if not difficulty or p["difficulty"] == difficulty] or pool
    picked = rng.sample(pref, min(coding_count, len(pref)))
    if len(picked) < coding_count:
        picked += rng.sample([p for p in pool if p not in picked], min(coding_count - len(picked), len([p for p in pool if p not in picked])))
    cpool = [c for c in CONCEPT_BANK if not topic or c["topic"] == topic] or list(CONCEPT_BANK)
    concepts = rng.sample(cpool, min(concept_count, len(cpool)))
    if len(concepts) < concept_count:
        rest = [c for c in CONCEPT_BANK if c not in concepts]
        concepts += rng.sample(rest, min(concept_count - len(concepts), len(rest)))
    return ([_bank_problem(p, i) for i, p in enumerate(picked)],
            [{"id": f"q{i + 1}", "topic": c["topic"], "question": c["q"], "options": c["options"], "answer": c["answer"],
              "explanation": c.get("explanation"), "marks": CONCEPT_MARKS} for i, c in enumerate(concepts)])


# ----------------------------------------------------------------------------------------------------------------
# AI generation
# ----------------------------------------------------------------------------------------------------------------
def _groq_key() -> str:
    from .integrations import get_secret
    return (get_secret("GROQ_INTERVIEW_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or get_secret("GROQ_API_KEY") or "").strip()


async def _ai_questions(language: str, topic: str, difficulty: str, coding_count: int, concept_count: int) -> Optional[dict]:
    key = _groq_key()
    if not key:
        return None
    from .ai import call_groq
    prompt = f"""Create a programming assessment as strict JSON with this shape:
{{"coding": [{{"title": str, "prompt": str, "inputFormat": str, "outputFormat": str, "topic": str,
   "reference": "a correct Python 3 program that reads stdin and prints the answer",
   "tests": [{{"input": "exact stdin text", "expected": "exact stdout text"}}]}}],
 "concepts": [{{"topic": str, "question": str, "options": [4 strings], "answer": index of the correct option (0-3), "explanation": str}}]}}
Requirements: {coding_count} coding problem(s) of {difficulty} difficulty on "{topic}", solvable in {cr.LANGUAGES[language]['label']};
every program reads only standard input and prints only the answer; give 5 tests per problem including edge cases;
{concept_count} multiple-choice concept question(s) testing programming knowledge of {topic} in {cr.LANGUAGES[language]['label']}.
Do not include any solution in the prompt text."""
    try:
        raw = await call_groq(key, (os.getenv("GROQ_INTERVIEW_MODEL") or "openai/gpt-oss-120b").strip(),
                              [{"role": "system", "content": "You write precise programming assessments. Reply with JSON only."},
                               {"role": "user", "content": prompt}], temperature=0.5, json_mode=True)
    except Exception:
        return None
    data = safe_json_parse(raw, None)
    return data if isinstance(data, dict) else None


def validate_ai_coding(items: Any, difficulty: str) -> List[dict]:
    """Keep only AI problems whose tests the AI's own reference solution reproduces in the sandbox (2+ valid tests)."""
    out = []
    for raw in (items if isinstance(items, list) else [])[:3]:
        if not isinstance(raw, dict) or not raw.get("reference") or not raw.get("prompt"):
            continue
        tests = [t for t in (raw.get("tests") or []) if isinstance(t, dict) and "expected" in t][:8]
        valid = []
        for t in tests:
            try:
                res = cr.execute("python", str(raw["reference"]), str(t.get("input") or ""))
            except cr.RunnerUnavailable:
                return []
            if res["ok"] and cr.normalise(res["stdout"]) == cr.normalise(t.get("expected")):
                valid.append({"input": str(t.get("input") or ""), "expected": cr.normalise(t.get("expected"))})
        if len(valid) < 2:
            continue
        for i, t in enumerate(valid):
            t["hidden"] = i >= 2                          # the first two are shown as examples; the rest are hidden
        out.append({"id": f"c{len(out) + 1}", "title": str(raw.get("title") or f"Problem {len(out) + 1}")[:200],
                    "topic": str(raw.get("topic") or "")[:80], "difficulty": difficulty, "prompt": str(raw["prompt"])[:4000],
                    "inputFormat": str(raw.get("inputFormat") or "")[:500], "outputFormat": str(raw.get("outputFormat") or "")[:500],
                    "marks": CODING_MARKS.get(difficulty, 10), "tests": valid})
    return out


def validate_ai_concepts(items: Any) -> List[dict]:
    out = []
    for raw in (items if isinstance(items, list) else [])[:10]:
        if not isinstance(raw, dict):
            continue
        options = [str(o)[:300] for o in (raw.get("options") or [])][:6]
        try:
            ans = int(raw.get("answer"))
        except (TypeError, ValueError):
            continue
        if len(options) < 2 or not (0 <= ans < len(options)) or not raw.get("question"):
            continue
        out.append({"id": f"q{len(out) + 1}", "topic": str(raw.get("topic") or "")[:80], "question": str(raw["question"])[:1000],
                    "options": options, "answer": ans, "explanation": str(raw.get("explanation") or "")[:1000], "marks": CONCEPT_MARKS})
    return out


async def ai_draft(language: str, topic: str, difficulty: str, coding_count: int, concept_count: int) -> Optional[dict]:
    """The raw AI proposal (async: network only). Validation happens in assemble()."""
    if not (coding_count or concept_count):
        return None
    return await _ai_questions(language, topic, difficulty, coding_count, concept_count)


def assemble(data: Optional[dict], topic: str, difficulty: str, coding_count: int, concept_count: int) -> Dict[str, Any]:
    """Validated questions for a new assessment, topped up from the question bank, and where they came from."""
    runner = cr.status()["configured"]
    if not runner:
        coding_count = 0                                   # nothing could run or score a coding answer
    coding = validate_ai_coding((data or {}).get("coding"), difficulty)[:coding_count] if (data and coding_count) else []
    concepts = validate_ai_concepts((data or {}).get("concepts"))[:concept_count] if data else []
    source_parts = ["ai"] if (coding or concepts) else []
    if coding_count and len(coding) < coding_count:
        extra, _ = bank_questions(topic, difficulty, coding_count - len(coding), 0)
        for p in extra:
            p["id"] = f"c{len(coding) + 1}"
            coding.append(p)
        source_parts.append("question_bank")
    if concept_count and len(concepts) < concept_count:
        _, extra_c = bank_questions(topic, None, 0, concept_count - len(concepts))
        for q in extra_c:
            q["id"] = f"q{len(concepts) + 1}"
            concepts.append(q)
        if "question_bank" not in source_parts:
            source_parts.append("question_bank")
    return {"coding": coding, "concepts": concepts, "source": "+".join(source_parts) or "question_bank", "runnerConfigured": runner}


# ----------------------------------------------------------------------------------------------------------------
# what the student sees, and scoring
# ----------------------------------------------------------------------------------------------------------------
def public_questions(questions: dict, language: str, reveal: bool) -> dict:
    """Questions without the answer key or hidden tests. After completion (reveal) the answer key is shown, but hidden
    test inputs stay hidden."""
    coding = []
    for p in questions.get("coding") or []:
        coding.append({k: p.get(k) for k in ("id", "title", "topic", "difficulty", "prompt", "inputFormat", "outputFormat", "marks")}
                      | {"examples": [{"input": t["input"], "expected": t["expected"]} for t in p.get("tests") or [] if not t.get("hidden")],
                         "testCount": len(p.get("tests") or []), "hiddenTestCount": sum(1 for t in p.get("tests") or [] if t.get("hidden")),
                         "starterCode": STARTER.get(language, "")})
    concepts = []
    for q in questions.get("concepts") or []:
        item = {k: q.get(k) for k in ("id", "topic", "question", "options", "marks")}
        if reveal:
            item.update({"answer": q.get("answer"), "explanation": q.get("explanation")})
        concepts.append(item)
    return {"coding": coding, "concepts": concepts}


def max_marks(questions: dict) -> float:
    return float(sum(p.get("marks") or 0 for p in questions.get("coding") or []) + sum(q.get("marks") or 0 for q in questions.get("concepts") or []))


def score(questions: dict, language: str, drafts: dict) -> Dict[str, Any]:
    """Machine evaluation. Raises code_runner.RunnerUnavailable if a coding answer cannot be executed."""
    code_by_q = drafts.get("code") or {}
    answers = drafts.get("answers") or {}
    coding_results, total = [], 0.0
    for p in questions.get("coding") or []:
        code = str(code_by_q.get(p["id"]) or "")
        tests = p.get("tests") or []
        per = float(p.get("marks") or 0) / max(1, len(tests))
        if not code.strip() or code.strip() == STARTER.get(language, "").strip():
            results = [{"index": i + 1, "hidden": bool(t.get("hidden")), "passed": False, "error": "No solution submitted."}
                       | ({} if t.get("hidden") else {"input": t["input"], "expected": t["expected"], "actual": ""}) for i, t in enumerate(tests)]
        else:
            results = cr.run_tests(language, code, tests)
        passed = sum(1 for r in results if r["passed"])
        earned = round(per * passed, 2)
        total += earned
        coding_results.append({"id": p["id"], "title": p["title"], "passed": passed, "total": len(tests), "score": earned,
                               "max": p.get("marks"), "tests": results})
    concept_results = []
    for q in questions.get("concepts") or []:
        raw = answers.get(q["id"])
        try:
            chosen = int(raw) if raw is not None and raw != "" else None
        except (TypeError, ValueError):
            chosen = None
        correct = chosen is not None and chosen == int(q.get("answer"))
        earned = float(q.get("marks") or 0) if correct else 0.0
        total += earned
        concept_results.append({"id": q["id"], "chosen": chosen, "correct": correct, "score": earned, "max": q.get("marks")})
    mx = max_marks(questions)
    return {"coding": coding_results, "concepts": concept_results, "score": round(total, 2), "max": mx,
            "pct": round(total * 100 / mx, 1) if mx else None,
            "method": "Coding: executed against every test case in the sandbox; concepts: answer key. AI feedback is separate."}


def rule_feedback(questions: dict, results: dict) -> Dict[str, Any]:
    """Deterministic feedback from the machine results (used when the AI service is unavailable)."""
    weak, strong, recs = [], [], []
    for cres, p in zip(results.get("coding") or [], questions.get("coding") or []):
        if cres["total"] and cres["passed"] == cres["total"]:
            strong.append(f"{p['title']}: all {cres['total']} tests passed.")
        else:
            weak.append(f"{p['title']}: {cres['passed']}/{cres['total']} tests passed.")
            failed_hidden = sum(1 for t in cres["tests"] if t.get("hidden") and not t["passed"])
            errors = [t.get("error") for t in cres["tests"] if t.get("error")]
            if errors:
                recs.append(f"{p['title']}: fix the runtime/compile error first ({str(errors[0])[:120]}).")
            elif failed_hidden:
                recs.append(f"{p['title']}: the examples may pass but hidden cases fail; test edge cases (empty input, single item, negatives, large values).")
            else:
                recs.append(f"{p['title']}: compare your output with the expected output character by character, including spacing.")
    topics_wrong = sorted({q.get("topic") or "General" for q, r in zip(questions.get("concepts") or [], results.get("concepts") or []) if not r["correct"]})
    if topics_wrong:
        recs.append("Revise these concept areas: " + ", ".join(topics_wrong) + ".")
    return {"summary": f"Machine score {results['score']:g}/{results['max']:g} ({results['pct']}%).", "strengths": strong,
            "weaknesses": weak + ([f"Concept questions missed in: {', '.join(topics_wrong)}"] if topics_wrong else []),
            "recommendations": recs, "provider": "rules"}


async def ai_feedback(questions: dict, language: str, drafts: dict, results: dict) -> Dict[str, Any]:
    """Advisory explanation of the machine results. It is told the exact score and cannot change it."""
    key = _groq_key()
    base = rule_feedback(questions, results)
    if not key:
        return base
    from .ai import call_groq
    lines = []
    for cres, p in zip(results.get("coding") or [], questions.get("coding") or []):
        code = str((drafts.get("code") or {}).get(p["id"]) or "")[:3000]
        lines.append(f"Problem {p['title']}: {cres['passed']}/{cres['total']} tests passed ({cres['score']}/{cres['max']} marks).\n"
                     f"Prompt: {p['prompt'][:600]}\nStudent code ({language}):\n{code}")
    wrong = [q["question"] for q, r in zip(questions.get("concepts") or [], results.get("concepts") or []) if not r["correct"]]
    prompt = (f"A student's machine-evaluated score is {results['score']:g}/{results['max']:g} ({results['pct']}%). This score is final "
              "and authoritative: do not restate it differently, do not give any other score or percentage, and do not call a problem "
              "fully correct unless all its tests passed.\n\n" + "\n\n".join(lines)
              + (f"\n\nConcept questions answered incorrectly: {wrong}" if wrong else "")
              + '\n\nReply as JSON: {"summary": str, "strengths": [str], "weaknesses": [str], "recommendations": [str], '
                '"perProblem": [{"title": str, "explanation": str, "improvement": str}]}')
    try:
        raw = await call_groq(key, (os.getenv("GROQ_INTERVIEW_MODEL") or "openai/gpt-oss-120b").strip(),
                              [{"role": "system", "content": "You are a programming tutor explaining automated test results. JSON only."},
                               {"role": "user", "content": prompt}], temperature=0.3, json_mode=True)
        data = safe_json_parse(raw, None)
    except Exception:
        data = None
    if not isinstance(data, dict):
        return base
    clean = lambda v, n=8: [str(x)[:600] for x in (v if isinstance(v, list) else [])][:n]
    return {"summary": str(data.get("summary") or "")[:1500], "strengths": clean(data.get("strengths")),
            "weaknesses": clean(data.get("weaknesses")), "recommendations": clean(data.get("recommendations")),
            "perProblem": [{"title": str(x.get("title") or "")[:200], "explanation": str(x.get("explanation") or "")[:1200],
                            "improvement": str(x.get("improvement") or "")[:800]}
                           for x in (data.get("perProblem") if isinstance(data.get("perProblem"), list) else []) if isinstance(x, dict)][:5],
            "provider": "groq"}


def dumps(v: Any) -> str:
    return json.dumps(v)
