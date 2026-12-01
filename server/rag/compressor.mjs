import { getRagConfig } from './config.mjs';
import { ollamaChat } from './embeddings.mjs';

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'as',
  'and', 'or', 'not', 'but', 'if', 'into', 'than', 'that', 'this',
  'it', 'its', 'they', 'their', 'what', 'which', 'who', 'how', 'when', 'where', 'why',
]);

/**
 * Splits a text block into meaningful sentences.
 * @param {string} text
 * @returns {string[]}
 */
export function splitSentences(text) {
  if (!text || typeof text !== 'string') return [];
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const parts = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) || [normalized];
  return parts.map((s) => s.trim()).filter((s) => s.length > 0);
}

function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) || []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t)
  );
}

/**
 * Deterministic extractive fallback scoring sentences by query keyword overlap.
 */
function extractRelevantSentencesHeuristic(query, sentences, maxSentences = 3) {
  if (sentences.length <= 1) return sentences;
  const queryTokens = new Set(tokenize(query));
  if (queryTokens.size === 0) {
    return sentences.slice(0, Math.min(maxSentences, sentences.length));
  }

  const scored = sentences.map((sentence, idx) => {
    const tokens = tokenize(sentence);
    let hits = 0;
    for (const t of tokens) {
      if (queryTokens.has(t)) hits++;
    }
    const coverage = hits / Math.max(1, queryTokens.size);
    return { idx, sentence, score: coverage + (hits > 0 ? 0.05 : 0) };
  });

  const matching = scored.filter((s) => s.score > 0);
  const chosen =
    matching.length > 0
      ? matching.sort((a, b) => b.score - a.score).slice(0, maxSentences)
      : scored.slice(0, 1);

  return chosen.sort((a, b) => a.idx - b.idx).map((s) => s.sentence);
}

function parseIndicesResponse(rawText, sentenceCount) {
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
      if (Array.isArray(parsed?.indices)) {
        const valid = parsed.indices
          .filter((i) => Number.isInteger(i) && i >= 0 && i < sentenceCount);
        if (valid.length > 0) {
          return Array.from(new Set(valid)).sort((a, b) => a - b);
        }
      }
      if (typeof parsed?.extracted === 'string' && parsed.extracted.trim().length > 0) {
        return parsed.extracted.trim();
      }
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Compresses a single retrieved chunk to only query-relevant sentences/spans.
 * @template T extends { id: string, content: string }
 * @param {string} query
 * @param {T} chunk
 * @param {{
 *   useLlm?: boolean,
 *   model?: string,
 *   baseUrl?: string,
 *   minCharsToCompress?: number,
 *   signal?: AbortSignal,
 *   chatFn?: Function,
 * }} [options]
 * @returns {Promise<T & { originalContent: string, compressed: boolean, compressionRatio: number }>}
 */
export async function compressChunk(query, chunk, options = {}) {
  const originalContent = String(chunk?.content || '');
  const minCharsToCompress = options.minCharsToCompress ?? 180;
  const sentences = splitSentences(originalContent);

  if (sentences.length <= 2 || originalContent.length < minCharsToCompress) {
    return {
      ...chunk,
      originalContent,
      compressed: false,
      compressionRatio: 1,
    };
  }

  const useLlm = options.useLlm !== false;
  let compressedText = '';

  if (useLlm) {
    const config = getRagConfig();
    const model = options.model || config.llmModel;
    const chatFn =
      options.chatFn ||
      ((payload) => ollamaChat(payload, { baseUrl: options.baseUrl, signal: options.signal }));

    const numbered = sentences.map((s, i) => `[${i}] ${s}`).join('\n');
    try {
      const response = await chatFn({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You perform contextual compression. Given a query and numbered sentences, select ONLY the sentence indices essential to answer or understand the query. Return ONLY JSON: {"indices": [0, 2]}.',
          },
          {
            role: 'user',
            content: `Query: ${query}\n\nSentences:\n${numbered}`,
          },
        ],
        format: 'json',
        options: {
          temperature: 0,
          num_predict: 96,
        },
      });

      const parsed = parseIndicesResponse(response?.message?.content || '', sentences.length);
      if (Array.isArray(parsed)) {
        compressedText = parsed.map((i) => sentences[i]).join(' ');
      } else if (typeof parsed === 'string') {
        compressedText = parsed;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  if (!compressedText.trim()) {
    compressedText = extractRelevantSentencesHeuristic(query, sentences, Math.max(2, Math.ceil(sentences.length / 2))).join(' ');
  }

  // Ensure compressed text is never longer than original and never empty
  if (!compressedText.trim() || compressedText.length >= originalContent.length) {
    return {
      ...chunk,
      originalContent,
      compressed: false,
      compressionRatio: 1,
    };
  }

  const ratio = Number((compressedText.length / Math.max(1, originalContent.length)).toFixed(4));
  return {
    ...chunk,
    content: compressedText,
    originalContent,
    compressed: true,
    compressionRatio: ratio,
  };
}

/**
 * Compresses an array of retrieved chunks in parallel (bounded by OllamaPool) or batch.
 * @template T extends { id: string, content: string }
 * @param {string} query
 * @param {T[]} chunks
 * @param {{
 *   useLlm?: boolean,
 *   model?: string,
 *   baseUrl?: string,
 *   minCharsToCompress?: number,
 *   signal?: AbortSignal,
 *   chatFn?: Function,
 * }} [options]
 */
export async function compressChunks(query, chunks, options = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      chunks: [],
      stats: { originalChars: 0, compressedChars: 0, savedChars: 0, compressionRatio: 1 },
    };
  }

  const compressedList = await Promise.all(
    chunks.map((chunk) => compressChunk(query, chunk, options))
  );

  let originalChars = 0;
  let compressedChars = 0;
  for (const item of compressedList) {
    originalChars += item.originalContent.length;
    compressedChars += item.content.length;
  }

  const savedChars = Math.max(0, originalChars - compressedChars);
  const compressionRatio =
    originalChars > 0 ? Number((compressedChars / originalChars).toFixed(4)) : 1;

  return {
    chunks: compressedList,
    stats: {
      originalChars,
      compressedChars,
      savedChars,
      compressionRatio,
    },
  };
}
