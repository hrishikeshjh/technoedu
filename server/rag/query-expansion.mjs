import { getRagConfig } from './config.mjs';
import { ollamaChat } from './embeddings.mjs';

function parseExpandedQueries(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const trimmed = rawText.trim();
  const candidates = [trimmed];

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.queries)
          ? parsed.queries
          : Array.isArray(parsed?.expansions)
            ? parsed.expansions
            : null;
      if (list) {
        return list
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter((item) => item.length > 1);
      }
    } catch {
      // try next candidate
    }
  }

  return [];
}

/**
 * Uses the configured LLM to expand a user query into 2-3 related search queries for higher recall.
 * Always keeps the original query first and deduplicates results.
 * @param {string} query
 * @param {{
 *   maxExpansions?: number,
 *   model?: string,
 *   baseUrl?: string,
 *   courseName?: string,
 *   signal?: AbortSignal,
 *   chatFn?: Function,
 * }} [options]
 * @returns {Promise<{ originalQuery: string, queries: string[], expanded: boolean }>}
 */
export async function expandQuery(query, options = {}) {
  const clean = typeof query === 'string' ? query.trim() : '';
  if (!clean) {
    return { originalQuery: '', queries: [], expanded: false };
  }

  const config = getRagConfig();
  const maxExpansions = Math.max(1, Math.min(5, options.maxExpansions ?? 3));
  const model = options.model || config.llmModel;
  const chatFn =
    options.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: options.baseUrl, signal: options.signal }));

  try {
    const scopeNote = options.courseName ? ` in the context of ${options.courseName}` : '';
    const response = await chatFn({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are a search query expansion assistant. Generate 2 to 3 concise, related search queries (synonyms, subtopics, key terms) to improve document recall. Return ONLY JSON: {"queries": ["...", "..."]}.',
        },
        {
          role: 'user',
          content: `Original query${scopeNote}: "${clean}"`,
        },
      ],
      format: 'json',
      options: {
        temperature: 0.2,
        num_predict: 120,
      },
    });

    const generated = parseExpandedQueries(response?.message?.content || '');
    const seen = new Set([clean.toLowerCase()]);
    const result = [clean];

    for (const q of generated) {
      const norm = q.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        result.push(q);
        if (result.length >= 1 + maxExpansions) break;
      }
    }

    return {
      originalQuery: clean,
      queries: result,
      expanded: result.length > 1,
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      originalQuery: clean,
      queries: [clean],
      expanded: false,
    };
  }
}
