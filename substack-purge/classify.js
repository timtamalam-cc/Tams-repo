// Keyword classifier. Each category's keywords are matched as whole words/phrases,
// case-insensitive, against a publication's name, description and recent post titles.
const DEFAULT_CATEGORIES = {
  AI: [
    "ai", "a.i.", "artificial intelligence", "chatgpt", "gpt", "openai", "llm", "llms",
    "claude", "anthropic", "gemini", "machine learning", "deep learning", "agi",
    "generative", "genai", "neural", "prompt engineering", "prompting", "agents", "agentic", "copilot",
    "midjourney", "automation", "chatbot", "superintelligence", "deepmind",
  ],
  Politics: [
    "politics", "political", "trump", "biden", "harris", "vance", "obama", "maga",
    "democrat", "democrats", "democratic", "republican", "republicans", "gop",
    "congress", "senate", "election", "elections", "midterms", "campaign", "white house",
    "supreme court", "conservative", "liberal", "progressive", "left-wing", "right-wing",
    "parliament", "prime minister", "starmer", "labour", "tory", "tories", "reform uk",
    "policy", "democracy", "fascism", "authoritarian", "geopolitics", "impeachment",
    "immigration", "tariffs", "doge", "musk", "netanyahu", "putin", "ukraine", "gaza",
  ],
  Writing: [
    "writing", "writer", "writers", "fiction", "essay", "essays", "poetry", "poem",
    "poems", "novel", "novels", "craft", "memoir", "short story", "stories", "storytelling",
    "literary", "literature", "prose", "books", "reading", "author", "publishing", "draft",
    "editing", "creative", "journal", "notebook",
  ],
};

const PURGE_DEFAULT = ["AI", "Politics"];

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildMatchers(categories) {
  const out = {};
  for (const [cat, words] of Object.entries(categories)) {
    out[cat] = words
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean)
      .map((w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w)}(?=$|[^a-z0-9])`, "gi"));
  }
  return out;
}

// Name and description count double: they describe what the publication is *about*.
function classify(pub, categories) {
  const matchers = buildMatchers(categories);
  const head = `${pub.name || ""} ${pub.description || ""}`.toLowerCase();
  const posts = (pub.postTitles || []).join(" \n ").toLowerCase();
  const scores = {};
  const hits = {};
  for (const [cat, res] of Object.entries(matchers)) {
    let score = 0;
    const found = new Set();
    for (const re of res) {
      const h = (head.match(re) || []).length;
      const p = (posts.match(re) || []).length;
      if (h || p) found.add(re.source.replace(/\(\^\|\[\^a-z0-9\]\)|\(\?=\$\|\[\^a-z0-9\]\)|\\/g, ""));
      score += h * 2 + p;
    }
    scores[cat] = score;
    hits[cat] = [...found];
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topCat, topScore] = ranked[0] || ["Other", 0];
  const second = ranked[1] ? ranked[1][1] : 0;
  const label = topScore >= 3 && topScore > second ? topCat : topScore >= 3 ? "Mixed" : "Other";
  return { label, scores, hits };
}

if (typeof module !== "undefined") module.exports = { classify, DEFAULT_CATEGORIES, PURGE_DEFAULT };
