MASTER PROMPT: PHASE 4 - FRONTEND INTEGRATION
Build the complete frontend UI for RAG-powered mock test generation in TechnoEdu.

## SCOPE
Create all React components, pages, and integration points for students to generate, take, and review AI-generated mock tests based on their enrolled courses.

## IMPLEMENTATION REQUIREMENTS

### 1. COMPONENT ARCHITECTURE

```
src/components/rag/
├── MockTestGenerator.tsx        # Main generator form (course/subject/topic selection, question types, count, difficulty, bloom level)
├── TopicSelector.tsx            # Hierarchical course → subject → topic picker with search
├── QuestionPreview.tsx          # Preview generated questions with edit/regenerate
├── QuestionEditor.tsx           # Edit individual question, regenerate single
├── MockTestRunner.tsx           # Take test (timer, navigation, auto-save)
├── MockTestResults.tsx          # Review with explanations, citations, score
├── CitationViewer.tsx           # Expandable source context viewer
├── GenerationProgress.tsx       # SSE streaming progress (questions as they arrive)
├── QualityBadges.tsx            # Difficulty, bloom level, hallucination risk indicators
└── MockTestHistory.tsx          # List previous generated tests
```

### 2. PAGES (Protected Routes)

```
src/pages/
├── MockTestGeneratorPage.tsx    # /mock-test-generator - Main generation interface
├── MockTestPage.tsx             # /mock-test/:testId - Take test
├── MockTestResultsPage.tsx      # /mock-test/results/:testId - Review
└── MockTestHistoryPage.tsx      # /mock-test-history - History
```

### 3. STATE MANAGEMENT

Create `src/store/ragStore.ts` (Zustand):
```typescript
interface RagState {
  // Generation
  isGenerating: boolean;
  generationProgress: number;  // 0-100
  generatedQuestions: GeneratedQuestion[];
  currentTestId: string | null;
  
  // Taking test
  currentQuestionIndex: number;
  userAnswers: Record<string, string | string[]>;
  timeRemaining: number;
  
  // History
  testHistory: MockTestSummary[];
  
  // Actions
  startGeneration: (params) => Promise<void>;
  setGenerationProgress: (progress) => void;
  addGeneratedQuestion: (q) => void;
  updateQuestion: (id, updates) => void;
  deleteQuestion: (id) => void;
  startTest: (testId) => void;
  answerQuestion: (questionId, answer) => void;
  nextQuestion: () => void;
  prevQuestion: () => void;
  submitTest: () => Promise<TestResults>;
  loadHistory: () => Promise<void>;
}
```

### 4. API INTEGRATION (`src/lib/ragApi.ts`)

```typescript
// Generate with SSE streaming
export async function* generateQuestionsStream(params: GenerateParams): AsyncGenerator<ProgressEvent>

// Batch generation
export async function generateQuestionsBatch(params: BatchGenerateParams): Promise<BatchResult>

// Refine single question
export async function refineQuestion(questionId: string, feedback: string): Promise<GeneratedQuestion>

// Variations
export async function getVariations(questionId: string, count: number): Promise<GeneratedQuestion[]>

// Validate
export async function validateQuestion(question: GeneratedQuestion): Promise<ValidationResult>

// Search
export async function searchStudyMaterials(params: SearchParams): Promise<SearchResult>

// Metrics
export async function getMetrics(): Promise<RagMetrics>

// Feedback
export async function submitFeedback(questionId: string, rating: 'up' | 'down', comment?: string): Promise<void>

// History
export async function getHistory(): Promise<MockTestSummary[]>
export async function getTest(testId: string): Promise<MockTest>
export async function getResults(testId: string): Promise<TestResults>
```

### 4. KEY UI FEATURES

#### A. MockTestGeneratorPage (`/mock-test-generator`)
- **Course Selector**: Dropdown of user's enrolled courses (from auth context)
- **Subject/Topic Tree**: Checkbox tree with search (from `/api/rag/search` facets)
- **Question Types**: Multi-select chips (MCQ, AR, Match, Fill, Short, Long, Case Study, Numerical)
- **Count Slider**: 5-50 questions
- **Difficulty**: Radio (Easy/Medium/Hard/Mixed)
- **Bloom Level**: Select (Remember/Understand/Apply/Analyze/Evaluate/Create)
- **Generate Button**: Shows `GenerationProgress` with SSE streaming
- **Preview Panel**: Real-time question cards as they stream in
- **Actions**: Edit/Regenerate/Delete per question, "Create Test" button

#### B. TopicSelector Component
- Hierarchical: Course → Subject → Topic
- Search/filter at each level
- Multi-select with chips
- Shows document count per topic (from search API)
- Keyboard accessible

#### C. GenerationProgress Component
- SSE connection to `/api/rag/generate-questions`
- Progress bar (questions generated / total)
- Live question cards appearing as they arrive
- Cancel button (abort controller)
- Error handling with retry

#### D. QuestionPreview/Editor
- Card layout with question type badge
- Edit mode: inline editing of question, options, answer, explanation
- Regenerate button (calls `/refine-question` or `/variations`)
- Citation viewer (expandable, shows source chunks)
- Quality badges: Difficulty, Bloom level, Hallucination risk

#### D. MockTestRunner (`/mock-test/:testId`)
- Timer (configurable, default 90 min)
- Question navigation (prev/next, question grid)
- Auto-save answers to localStorage + periodic API sync
- Flag for review
- Submit confirmation

#### E. MockTestResults (`/mock-test/results/:testId`)
- Score breakdown (overall, by subject, by type, by difficulty)
- Per-question review: user answer vs correct, explanation, citation
- Time spent per question
- Export PDF option
- "Retry Wrong Questions" button

#### F. MockTestHistory (`/mock-test-history`)
- List view with filters (course, date, score range)
- Quick stats: total tests, avg score, improvement trend
- Actions: Review, Retry, Delete

### 5. INTEGRATION POINTS

#### A. Dashboard Integration
- Add "Generate Mock Test" card to Dashboard
- Quick stats: tests taken, avg score, weak areas

#### B. Course Hub Integration
- "Practice with AI" button on Course Hub (`/courses/:slug`)
- Pre-fills course/subject context

#### C. Study Material Pages
- "Generate Questions from This Topic" button
- Pre-fills topic context

#### D. Navbar
- Add "Mock Tests" dropdown for authenticated users

### 6. STYLING & UX

- **Design System**: Use existing Tailwind config, brand colors
- **Animations**: Framer Motion for transitions (respect `prefers-reduced-motion`)
- **Responsive**: Mobile-first, works at 320px+
- **Accessibility**: ARIA labels, keyboard navigation, focus management
- **Loading States**: Skeletons for all async operations
- **Error States**: User-friendly error messages with retry

### 7. TYPES (`src/types/rag.ts`)

```typescript
interface GeneratedQuestion {
  id: string;
  type: 'mcq' | 'ar' | 'match' | 'fill' | 'short' | 'long' | 'case' | 'numerical';
  question: string;
  options?: string[];
  correctAnswer: string | string[];
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
  bloomLevel: 'remember' | 'understand' | 'apply' | 'analyze' | 'evaluate' | 'create';
  sourceChunks: string[];
  metadata: { courseId: string; subjectId: string; topicId: string };
  hallucinationRisk?: 'low' | 'medium' | 'high';
  difficultyMatch?: boolean;
}

interface MockTest {
  id: string;
  courseId: string;
  questions: GeneratedQuestion[];
  createdAt: string;
  metadata: { totalQuestions: number; difficulty: string; bloomLevels: string[] };
}

interface TestResults {
  testId: string;
  score: number;
  totalQuestions: number;
  correctCount: number;
  timeSpent: number;
  bySubject: Record<string, { correct: number; total: number }>;
  byType: Record<string, { correct: number; total: number }>;
  byDifficulty: Record<string, { correct: number; total: number }>;
  questionResults: QuestionResult[];
}

interface ProgressEvent {
  type: 'progress' | 'question' | 'complete' | 'error';
  progress?: number;
  question?: GeneratedQuestion;
  error?: string;
}
```

## DELIVERABLES

1. **Components** in `src/components/rag/`
2. **Pages** in `src/pages/`
3. **Store** in `src/store/ragStore.ts`
4. **API Client** in `src/lib/ragApi.ts`
4. **Types** in `src/types/rag.ts`
5. **Routes** added to `src/App.tsx`
6. **Integration** in Dashboard, CourseHub, Navbar
6. **Tests** in `tests/rag/frontend.test.tsx`

## VERIFICATION

1. `npm run build` passes
2. `npm run test` passes (unit + integration)
3. Manual testing:
   - Generate test for UGC-NET → questions appear streaming
   - Take test → timer works, auto-save works
   - Review results → explanations, citations shown
   - History → shows previous tests
   - Mobile responsive at 320px

## TIMELINE
- Days 1-3: Components, Store, API Client
- Days 4-5: Pages, Routing, Integration
- Days 6-7: Polish, Tests, Accessibility

---

**EXECUTE PHASE 4 NOW**: Build complete frontend for RAG mock test generation.
EOF
cat /home/rishi/Desktop/TechnoEdu/technoedu/RAG_PHASE4_PROMPT.md