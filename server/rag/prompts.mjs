const QUESTION_TYPE_GUIDES = {
  mcq: 'Single-correct Multiple Choice Question (4 distinct options; correctAnswer MUST be an array with 1 exact option string).',
  ar: 'Assertion-Reason Question with Assertion (A) and Reason (R), and 4 standard options: ["Both A and R are true, and R is the correct explanation of A", "Both A and R are true, but R is not the correct explanation of A", "A is true, but R is false", "A is false, but R is true"].',
  match: 'Match the Following (Matrix) Question presenting List I (1-4) and List II (a-d), optional "matrix": {"listA": [...], "listB": [...]}, and 4 matching code options.',
  fill: 'Fill in the Blank Question containing "_____" in the question text; omit options and provide exact expected answer in correctAnswer.',
  short: 'Short Answer Question requiring a concise 2-4 sentence conceptual answer in correctAnswer.',
  long: 'Long Answer / Analytical Question requiring a structured multi-point answer in correctAnswer.',
  case_study: 'Scenario-based Case Study Question with a grounded scenario in "question" and 2-3 "subQuestions" (each having id, question, options?, correctAnswer, explanation).',
  diagram: 'Diagram-Based Question referencing a conceptual diagram/schematic described in "diagramRef": {"placeholder": true, "description": "...", "caption": "..."}.',
  numerical: 'Numerical / Calculation Question requiring formula application, step-by-step "steps": string[], and exact numeric + unit "correctAnswer".',
};

const BLOOM_GUIDES = {
  remember: 'Recall facts, definitions, formulas, dates, or terminology directly from context.',
  understand: 'Explain concepts, summarize relationships, or classify principles from context.',
  apply: 'Apply rules, laws, or formulas from context to solve a concrete problem or scenario.',
  analyze: 'Compare, contrast, break down causes/effects, or identify underlying assumptions.',
  evaluate: 'Critique, justify, or judge validity of statements based on evidence in context.',
  create: 'Synthesize concepts from context into a new formulation, design, or hypothesis.',
};

const FEW_SHOT_EXAMPLES = {
  mcq: {
    id: 'ex_mcq',
    type: 'mcq',
    question: 'Which constitutional article guarantees protection of life and personal liberty?',
    options: ['Article 14', 'Article 19', 'Article 21', 'Article 32'],
    correctAnswer: ['Article 21'],
    explanation: 'Article 21 explicitly protects life and personal liberty except according to procedure established by law.',
    difficulty: 'easy',
    bloomLevel: 'remember',
    sourceChunks: ['chunk_id_here'],
  },
  ar: {
    id: 'ex_ar',
    type: 'ar',
    question: 'Assertion (A): In Maneka Gandhi vs Union of India (1978), the Supreme Court expanded Article 21. Reason (R): Procedure established by law must be fair, just, and reasonable.',
    options: [
      'Both A and R are true, and R is the correct explanation of A',
      'Both A and R are true, but R is not the correct explanation of A',
      'A is true, but R is false',
      'A is false, but R is true',
    ],
    correctAnswer: ['Both A and R are true, and R is the correct explanation of A'],
    explanation: 'The 1978 ruling held that procedure under Article 21 cannot be arbitrary and must be fair, just, and reasonable.',
    reasoning: 'Verify truth of A -> verify truth of R -> verify causal link.',
    difficulty: 'medium',
    bloomLevel: 'analyze',
    sourceChunks: ['chunk_id_here'],
  },
  match: {
    id: 'ex_match',
    type: 'match',
    question: 'Match List I (Organelle) with List II (Function):\n1. Mitochondria  2. Chloroplast  3. Ribosome  4. Lysosome\na. Protein synthesis  b. ATP generation  c. Photosynthesis  d. Intracellular digestion',
    matrix: {
      listA: ['1. Mitochondria', '2. Chloroplast', '3. Ribosome', '4. Lysosome'],
      listB: ['a. Protein synthesis', 'b. ATP generation', 'c. Photosynthesis', 'd. Intracellular digestion'],
    },
    options: ['1-b, 2-c, 3-a, 4-d', '1-a, 2-b, 3-c, 4-d', '1-b, 2-a, 3-d, 4-c', '1-c, 2-b, 3-a, 4-d'],
    correctAnswer: ['1-b, 2-c, 3-a, 4-d'],
    explanation: 'Mitochondria generate ATP, chloroplasts carry out photosynthesis, ribosomes synthesize proteins, and lysosomes digest macromolecules.',
    difficulty: 'medium',
    bloomLevel: 'understand',
    sourceChunks: ['chunk_id_here'],
  },
  fill: {
    id: 'ex_fill',
    type: 'fill',
    question: 'In photosynthesis, the Calvin cycle takes place in the _____ of the chloroplast.',
    correctAnswer: 'stroma',
    explanation: 'Light-independent Calvin cycle reactions occur in the chloroplast stroma.',
    difficulty: 'easy',
    bloomLevel: 'remember',
    sourceChunks: ['chunk_id_here'],
  },
  short: {
    id: 'ex_short',
    type: 'short',
    question: 'Explain why Shortest Remaining Time First (SRTF) scheduling minimizes average waiting time.',
    correctAnswer: 'SRTF always preempts the running process if a newly arrived process has a shorter remaining burst time, ensuring shorter jobs complete earliest and minimizing cumulative waiting time.',
    explanation: 'Grounded in CPU scheduling optimality proof from context.',
    difficulty: 'medium',
    bloomLevel: 'understand',
    sourceChunks: ['chunk_id_here'],
  },
  long: {
    id: 'ex_long',
    type: 'long',
    question: 'Compare light-dependent reactions and the Calvin cycle in photosynthesis with respect to location, inputs, and outputs.',
    correctAnswer: '1. Location: Thylakoid membranes vs stroma. 2. Inputs: Water, light, NADP+, ADP vs CO2, ATP, NADPH. 3. Outputs: O2, ATP, NADPH vs G3P/glucose.',
    explanation: 'Synthesizes both stages of photosynthesis from context.',
    reasoning: 'Identify comparison dimensions -> extract facts for stage 1 -> extract facts for stage 2.',
    difficulty: 'hard',
    bloomLevel: 'analyze',
    sourceChunks: ['chunk_id_here'],
  },
  case_study: {
    id: 'ex_case',
    type: 'case_study',
    question: 'Case Study: A municipal authority detains a citizen indefinitely without disclosing grounds or providing a fair hearing, citing an outdated administrative rule.',
    subQuestions: [
      {
        id: 'ex_case_1',
        question: 'Which constitutional principle from Maneka Gandhi (1978) is violated?',
        options: ['Fair, just, and reasonable procedure', 'Right to property', 'Double jeopardy', 'Ex-post facto law'],
        correctAnswer: ['Fair, just, and reasonable procedure'],
        explanation: 'Article 21 requires procedure established by law to be fair, just, and reasonable.',
      },
      {
        id: 'ex_case_2',
        question: 'Can the citizen seek relief under Article 21?',
        correctAnswer: 'Yes, arbitrary detention violates Article 21 protection of personal liberty.',
        explanation: 'Arbitrary or oppressive procedures fail Article 21 scrutiny.',
      },
    ],
    correctAnswer: ['Fair, just, and reasonable procedure', 'Yes, arbitrary detention violates Article 21 protection of personal liberty.'],
    explanation: 'Applies Article 21 jurisprudence to a concrete administrative detention scenario.',
    reasoning: 'Identify constitutional violation -> map to Maneka Gandhi doctrine -> formulate multi-part questions.',
    difficulty: 'hard',
    bloomLevel: 'apply',
    sourceChunks: ['chunk_id_here'],
  },
  diagram: {
    id: 'ex_diagram',
    type: 'diagram',
    question: 'Refer to the schematic diagram of chloroplast internal membranes. Which labeled region hosts ATP synthase during photophosphorylation?',
    diagramRef: {
      placeholder: true,
      description: 'Cross-section schematic of a chloroplast showing outer membrane, inner membrane, stroma, thylakoid lumen, and thylakoid membrane with ATP synthase.',
      caption: 'Figure: Chloroplast Structure (Diagram Placeholder)',
    },
    options: ['Thylakoid membrane', 'Outer membrane', 'Nuclear envelope', 'Mitochondrial matrix'],
    correctAnswer: ['Thylakoid membrane'],
    explanation: 'ATP synthase spans the thylakoid membrane to synthesize ATP using the proton gradient.',
    difficulty: 'medium',
    bloomLevel: 'understand',
    sourceChunks: ['chunk_id_here'],
  },
  numerical: {
    id: 'ex_num',
    type: 'numerical',
    question: 'A coil has self-inductance L = 2 H. If the current changes uniformly from 0 A to 5 A in 0.1 s, calculate the magnitude of average induced EMF.',
    steps: [
      'Given L = 2 H, dI = 5 A - 0 A = 5 A, dt = 0.1 s.',
      'Apply Faraday-Lenz formula: |e| = L * (dI / dt).',
      'Compute: |e| = 2 * (5 / 0.1) = 2 * 50 = 100 V.',
    ],
    correctAnswer: '100 V',
    explanation: 'Using |e| = L * (dI / dt) = 2 * (5 / 0.1) = 100 V.',
    reasoning: 'Extract given variables -> select inductance formula -> compute step-by-step.',
    difficulty: 'medium',
    bloomLevel: 'apply',
    sourceChunks: ['chunk_id_here'],
  },
};

const COMPLEX_BLOOM_LEVELS = new Set(['apply', 'analyze', 'evaluate', 'create']);
const COMPLEX_TYPES = new Set(['ar', 'match', 'long', 'case_study', 'numerical']);

/**
 * Builds system and user prompts for grounded mock question generation
 * with few-shot examples, chain-of-thought reasoning, and strict JSON schema guidance.
 */
export function buildQuestionGenerationPrompt({
  courseName,
  subjectName,
  topicName,
  context,
  questionTypes,
  count,
  difficulty,
  bloomLevel = 'understand',
  previousQuestions = [],
}) {
  const typeDescriptions = questionTypes
    .map((t) => `- ${t}: ${QUESTION_TYPE_GUIDES[t] || t}`)
    .join('\n');

  const fewShots = questionTypes
    .map((t) => FEW_SHOT_EXAMPLES[t])
    .filter(Boolean)
    .slice(0, 2);

  const scopeLabel = [courseName, subjectName, topicName].filter(Boolean).join(' > ');
  const bloomDesc = BLOOM_GUIDES[bloomLevel] || BLOOM_GUIDES.understand;
  const needsCot =
    COMPLEX_BLOOM_LEVELS.has(bloomLevel) ||
    questionTypes.some((t) => COMPLEX_TYPES.has(t));

  const system = [
    `You are an expert exam question setter for ${scopeLabel || 'competitive exams'}.`,
    'You MUST ground every question, option, answer, step, and explanation strictly in the provided context chunks.',
    'Do NOT invent facts outside the provided context. Cite exact chunk IDs in sourceChunks.',
    needsCot
      ? 'Use explicit chain-of-thought reasoning in the "reasoning" field before finalizing correctAnswer.'
      : '',
    'Always respond with valid JSON matching the exact schema requested.',
  ]
    .filter(Boolean)
    .join(' ');

  const avoidNote =
    previousQuestions.length > 0
      ? `\nAvoid duplicating these previously generated questions:\n${previousQuestions
          .slice(0, 10)
          .map((q) => `- ${q}`)
          .join('\n')}\n`
      : '';

  const fewShotBlock =
    fewShots.length > 0
      ? `\nFew-shot format:\n${JSON.stringify({ questions: fewShots })}\n`
      : '';

  const user = `Context from verified study materials:
${context}

Task:
Generate ${count} ${difficulty} difficulty question(s) for ${scopeLabel || courseName}.
Allowed question types:
${typeDescriptions}

Bloom's Taxonomy target level: ${bloomLevel} (${bloomDesc})
${avoidNote}${fewShotBlock}
Strict Requirements:
1. Every question MUST be answerable ONLY from the provided context chunks above.
2. Include a clear explanation citing the exact chunk ID(s).
3. Distribute across the requested questionTypes (${questionTypes.join(', ')}).
4. Ensure topic diversity across different concepts in the context.
5. For "case_study" include "subQuestions"; for "numerical" include "steps"; for "diagram" include "diagramRef"; for "match" include "matrix" and matching "options".
6. Output ONLY a JSON object with a single key "questions" containing an array of ${count} objects, each with:
   - "id": string (e.g. "q1", "q2")
   - "type": one of ${JSON.stringify(questionTypes)}
   - "question": string
   - "options": string[] (required for mcq, ar, match, diagram; omit for fill, short, long)
   - "correctAnswer": string or string[]
   - "explanation": string
   - "reasoning": string (brief step-by-step verification against context)
   - "difficulty": "${difficulty === 'mixed' ? 'easy | medium | hard' : difficulty}"
   - "bloomLevel": "${bloomLevel}"
   - "sourceChunks": string[] (exact Chunk IDs from the context headers above)`;

  return { system, user };
}

/**
 * Builds a prompt for refining a single question based on user feedback.
 */
export function buildRefineQuestionPrompt({ question, feedback, context, courseName }) {
  const system = [
    `You are an expert exam editor for ${courseName || 'competitive exams'}.`,
    'Revise the provided question strictly according to the user feedback while remaining 100% grounded in the context.',
    'Return ONLY a JSON object with a single key "question" containing the revised question object.',
  ].join(' ');

  const user = `Context:
${context}

Original Question JSON:
${JSON.stringify(question, null, 2)}

User Feedback / Revision Instructions:
${feedback}

Return ONLY JSON: {"question": { ...same schema fields... }}`;

  return { system, user };
}

/**
 * Builds a prompt for generating alternative variations of a question.
 */
export function buildVariationsPrompt({ question, count, context, courseName }) {
  const system = [
    `You are an expert exam question writer for ${courseName || 'competitive exams'}.`,
    'Generate distinct alternative variations testing the same underlying concept from the context (varied phrasing, framing, or distractors) without contradicting the context.',
    'Return ONLY a JSON object: {"questions": [...]}.',
  ].join(' ');

  const user = `Context:
${context}

Seed Question:
${JSON.stringify(question, null, 2)}

Generate ${count} distinct variation(s) grounded in the context. Return ONLY JSON: {"questions": [...]}`;

  return { system, user };
}

/**
 * Builds an LLM verification prompt for hallucination & grounding checks.
 */
export function buildValidationPrompt({ question, context }) {
  const system =
    'You are a strict fact-checking auditor. Verify whether the question, correctAnswer, and explanation are fully supported by the context without hallucinated facts, and assess difficulty calibration. Return ONLY JSON: {"grounded": boolean, "unsupportedClaims": string[], "estimatedDifficulty": "easy"|"medium"|"hard", "estimatedBloomLevel": string, "notes": string}.';

  const user = `Context:\n${context}\n\nQuestion to audit:\n${JSON.stringify(question, null, 2)}`;
  return { system, user };
}
