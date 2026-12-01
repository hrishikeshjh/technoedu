import { generateQuestionsAdvanced } from './generator-advanced.mjs';

/**
 * Generates grounded mock questions from indexed study materials using the enhanced Phase 3 pipeline.
 * @param {import('zod').infer<typeof import('./types.mjs').GenerateQuestionsRequestSchema>} rawParams
 * @param {{ db?: import('node:sqlite').DatabaseSync, vectorStore?: import('./vectorstore.mjs').VectorStore, signal?: AbortSignal, chatFn?: Function }} [deps]
 */
export async function generateQuestions(rawParams, deps = {}) {
  return generateQuestionsAdvanced(rawParams, deps);
}
