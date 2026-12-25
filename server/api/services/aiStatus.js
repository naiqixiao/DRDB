const { fetchWithTimeout, DEFAULT_LOCAL_BASE_URL } = require("./aiProvider");

const PROBE_TIMEOUT_MS = 3000;
const CACHE_MS = 30000;
const cache = new Map();

/** A cheap, prompt-free request that shows whether the provider answers, or null if it is not configured. */
function probeTarget(provider) {
  if (provider === "local") {
    const base = process.env.LOCAL_LLM_BASE_URL || DEFAULT_LOCAL_BASE_URL;
    return { url: base.replace(/\/+$/, "") + "/models", key: process.env.LOCAL_LLM_API_KEY };
  }
  if (provider === "ollama") {
    return { url: new URL(process.env.OLLAMA_URL || "http://127.0.0.1:11434/api/chat").origin };
  }
  if (provider === "groq" && process.env.GROQ_API_KEY) {
    return { url: "https://api.groq.com/openai/v1/models", key: process.env.GROQ_API_KEY };
  }
  return null;
}

async function probe({ url, key }) {
  try {
    const response = await fetchWithTimeout(url, { headers: key ? { Authorization: "Bearer " + key } : {} }, PROBE_TIMEOUT_MS);
    response.text().catch(() => {});
    // Some compatible servers do not implement /models, so a 404 still means it is running.
    return response.status < 500 && ![401, 403].includes(response.status);
  } catch {
    return false;
  }
}

async function isReachable(provider) {
  let target;
  try { target = probeTarget(provider); } catch { return false; }
  if (!target) return false;
  // Keyed by destination and key, so saved settings take effect at once.
  const id = JSON.stringify(target);
  const saved = cache.get(id);
  if (saved && Date.now() - saved.at < CACHE_MS) return saved.result;
  for (const [key, entry] of cache) if (Date.now() - entry.at >= CACHE_MS) cache.delete(key);
  const result = probe(target);
  cache.set(id, { at: Date.now(), result });
  return result;
}

async function featureStatus(prefix) {
  const provider = (process.env[prefix + "_PROVIDER"] || process.env.AI_PROVIDER || "local").toLowerCase();
  return {
    available: process.env[prefix + "_ENABLED"] === "true" && await isReachable(provider),
    // Without approval for real data, the feature only accepts training families.
    trainingOnly: process.env[prefix + "_ALLOW_REAL_DATA"] !== "true",
  };
}

async function getAiStatus() {
  const [email, familySummary] = await Promise.all([featureStatus("AI_EMAIL"), featureStatus("AI_FAMILY_SUMMARY")]);
  return { email, familySummary };
}

module.exports = { getAiStatus, clearStatusCache: () => cache.clear() };
