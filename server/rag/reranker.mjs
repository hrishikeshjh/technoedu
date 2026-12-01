import { getRagConfig } from './config.mjs';
import { ollamaChat } from './embeddings.mjs';

function clampScore(val, fallback = 0.5) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, num));
}

function parseSingleScore(rawText, fallback = 0.5) {
  if (!rawText || typeof rawText !== 'string') return fallback;
  const trimmed = rawText.trim();
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj.score === 'number') {
      return clampScore(obj.score, fallback);
    }
  } catch {
    // Fall back to numeric regex extraction
  }
  const match = trimmed.match(/(?:0?\.\d+|1(?:\.0+)?|0)/);
  if (match) {
    return clampScore(Number.parseFloat(match[0]), fallback);
  }
  return fallback;
}

function parseBatchScores(rawText, count) {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      const arr = Array.isArray(parsed) ? parsed : parsed?.scores;
      if (Array.isArray(arr) && arr.length > 0) {
        const scores = new Array(count).fill(null);
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          if (typeof item === 'number') {
            if (i < count) scores[i] = clampScore(item);
          } else if (item && typeof item === 'object') {
            const idx = Number.isInteger(item.index) ? item.index : i;
            if (idx >= 0 && idx < count && item.score !== undefined) {
              scores[idx] = clampScore(item.score);
            }
          }
        }
        if (scores.some((s) => s !== null)) {
          return scores;
        }
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Scores relevance of a single document to a query on a 0-1 scale using Ollama cross-encoder.
 * @param {string} query
 * @param {string} documentText
 * @param {{ model?: string, baseUrl?: string, signal?: AbortSignal, chatFn?: Function, fallbackScore?: number }} [options]
 * @returns {Promise<number>}
 */
export async function scoreDocumentRelevance(query, documentText, options = {}) {
  const config = getRagConfig();
  const model = options.model || config.rerankModel;
  const fallback = clampScore(options.fallbackScore ?? 0.5);
  const chatFn =
    options.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: options.baseUrl, signal: options.signal }));

  const snippet = String(documentText || '').slice(0, 1200);
  try {
    const response = await chatFn({
      model,
      messages: [
        {
          role: 'system',
          content:
            'Score relevance of document to query (0-1). Respond with JSON {"score": <number between 0 and 1>}.',
        },
        {
          role: 'user',
          content: `Query: ${query}\n\nDocument:\n${snippet}`,
        },
      ],
      format: 'json',
      options: {
        temperature: 0,
        num_predict: 24,
      },
    });
    return parseSingleScore(response?.message?.content || '', fallback);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/**
 * Cross-encoder re-ranking of top-K retrieval candidates (default 20 -> 5).
 * @template T extends { id: string, content: string, score?: number }
 * @param {string} query
 * @param {T[]} candidates
 * @param {{
 *   rerankTopK?: number,
 *   finalTopK?: number,
 *   model?: string,
 *   baseUrl?: string,
 *   mode?: 'batch' | 'individual',
 *   signal?: AbortSignal,
 *   chatFn?: Function,
 * }} [options]
 * @returns {Promise<Array<T & { originalScore: number, rerankScore: number, score: number }>>}
 */
export async function rerankResults(query, candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const config = getRagConfig();
  const rerankTopK = Math.max(1, options.rerankTopK ?? config.rerankTopK);
  const finalTopK = Math.max(1, options.finalTopK ?? config.finalTopK);
  const model = options.model || config.rerankModel;
  const mode = options.mode || (candidates.length <= 2 ? 'individual' : 'batch');
  const poolCandidates = candidates.slice(0, rerankTopK);

  if (poolCandidates.length === 1) {
    const only = poolCandidates[0];
    const orig = Number(only.score ?? 0);
    return [{ ...only, originalScore: orig, rerankScore: orig, score: orig }];
  }

  const chatFn =
    options.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: options.baseUrl, signal: options.signal }));

  let scores = null;

  if (mode === 'batch') {
    const docList = poolCandidates
      .map((c, idx) => `[${idx}] ${String(c.content || '').replace(/\s+/g, ' ').slice(0, 260)}`)
      .join('\n');

    try {
      const response = await chatFn({
        model,
        messages: [
          {
            role: 'system',
            content:
              'Score relevance of document to query (0-1) for every numbered document. Return ONLY JSON: {"scores": [{"index": 0, "score": 0.9}, ...]}.',
          },
          {
            role: 'user',
            content: `Query: ${query}\n\nDocuments:\n${docList}`,
          },
        ],
        format: 'json',
        options: {
          temperature: 0,
          num_predict: Math.min(512, poolCandidates.length * 24 + 32),
        },
      });
      scores = parseBatchScores(response?.message?.content || '', poolCandidates.length);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      scores = null;
    }
  }

  if (!scores && mode === 'individual') {
    scores = await Promise.all(
      poolCandidates.map((c) =>
        scoreDocumentRelevance(query, c.content, {
          model,
          baseUrl: options.baseUrl,
          signal: options.signal,
          chatFn,
          fallbackScore: clampScore(c.score ?? 0.5),
        })
      )
    );
  }

  const reranked = poolCandidates.map((item, idx) => {
    const originalScore = Number(item.score ?? 0);
    const rerankScore =
      scores && scores[idx] !== null && scores[idx] !== undefined
        ? scores[idx]
        : clampScore(originalScore);
    return {
      ...item,
      originalScore,
      rerankScore,
      score: Number(rerankScore.toFixed(6)),
    };
  });

  reranked.sort((a, b) => {
    if (b.rerankScore !== a.rerankScore) return b.rerankScore - a.rerankScore;
    return b.originalScore - a.originalScore;
  });

  return reranked.slice(0, finalTopK);
}
