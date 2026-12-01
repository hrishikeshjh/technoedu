import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { initDatabase } from '../../server/db.mjs';
import { handleRagRoutes, VectorStore, normalizeVector } from '../../server/rag/index.mjs';

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    write(chunk) {
      this.body += String(chunk);
      return true;
    },
    end(chunk) {
      if (chunk) this.body += String(chunk);
      this.writableEnded = true;
    },
  };
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

test('Phase 4 backend routes: facets search, chunks lookup, mock test lifecycle (create, list, get, submit, results, delete)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'technoedu-rag-p4-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const vectorPath = path.join(tmpDir, 'vectorstore');
  const db = new DatabaseSync(dbPath);
  initDatabase(db);

  // Create test user
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, full_name, email, password_hash, salt, role, is_verified, created_at, updated_at)
     VALUES ('user-p4', 'Test Student', 'p4@example.com', 'hash', 'salt', 'student', 1, ?, ?)`
  ).run(now, now);

  const mockUser = {
    id: 'user-p4',
    role: 'student',
    learningProfile: { active_course_id: 'ugc-net', primary_course_id: 'ugc-net' },
    enrollments: [{ course_id: 'ugc-net' }],
  };

  const store = new VectorStore({ db, vectorStorePath: vectorPath });
  await store.init();
  await store.addVectors([
    {
      chunk: {
        id: 'chunk-p4-1',
        content: 'Reflective teaching promotes critical inquiry and hypothesis testing.',
        source: 'study_material',
        courseId: 'ugc-net',
        subjectId: 'ugc-p1',
        topicId: 'top-ugc-ta',
        chapter: 'Teaching Aptitude',
        difficulty: 'medium',
        tags: ['teaching'],
        url: null,
      },
      embedding: normalizeVector([1, 0, 0, 0]),
    },
  ]);

  const callRoute = async ({ method, url, body = null }) => {
    const req = { method, url, headers: {} };
    const res = createMockRes();
    const urlObj = new URL(url, 'http://localhost:3000');
    await handleRagRoutes({
      req,
      res,
      pathname: urlObj.pathname,
      urlObj,
      db,
      sendJson,
      parseJsonBody: async () => body || {},
      requireAuth: () => mockUser,
      vectorStore: store,
    });
    return { status: res.statusCode, json: JSON.parse(res.body || '{}') };
  };

  try {
    // 1. Facets query
    const facetsRes = await callRoute({
      method: 'GET',
      url: '/api/rag/search?courseId=ugc-net&facets=true',
    });
    assert.equal(facetsRes.status, 200);
    assert.equal(facetsRes.json.facets.totalDocuments, 1);
    const p1 = facetsRes.json.facets.subjects.find((s) => s.id === 'ugc-p1');
    assert.ok(p1);
    assert.equal(p1.documentCount, 1);

    // 2. Chunk details lookup
    const chunksRes = await callRoute({
      method: 'GET',
      url: '/api/rag/chunks?ids=chunk-p4-1',
    });
    assert.equal(chunksRes.status, 200);
    assert.equal(chunksRes.json.chunks.length, 1);
    assert.match(chunksRes.json.chunks[0].content, /Reflective teaching/);

    // 3. Create mock test
    const createRes = await callRoute({
      method: 'POST',
      url: '/api/rag/tests',
      body: {
        courseId: 'ugc-net',
        title: 'Phase 4 Integration Test',
        durationMinutes: 25,
        questions: [
          {
            id: 'q1',
            type: 'mcq',
            question: 'Which level promotes critical inquiry?',
            options: ['Memory', 'Understanding', 'Reflective', 'None'],
            correctAnswer: 'Reflective',
            explanation: 'Reflective level focuses on inquiry.',
            difficulty: 'medium',
            bloomLevel: 'analyze',
            sourceChunks: ['chunk-p4-1'],
            metadata: { courseId: 'ugc-net', subjectId: 'ugc-p1', topicId: 'top-ugc-ta' },
          },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    const testId = createRes.json.test.id;
    assert.ok(testId);

    // 4. List history
    const listRes = await callRoute({ method: 'GET', url: '/api/rag/tests' });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.tests.length, 1);
    assert.equal(listRes.json.tests[0].status, 'not_started');

    // 5. Get test
    const getRes = await callRoute({ method: 'GET', url: `/api/rag/tests/${testId}` });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.test.questions.length, 1);

    // 6. Submit test
    const submitRes = await callRoute({
      method: 'POST',
      url: `/api/rag/tests/${testId}/submit`,
      body: {
        answers: { q1: 'Reflective' },
        timeSpent: 42,
        perQuestionTime: { q1: 42 },
      },
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.results.score, 1);
    assert.equal(submitRes.json.results.accuracyPercent, 100);

    // 7. Get saved results
    const resultsRes = await callRoute({
      method: 'GET',
      url: `/api/rag/tests/${testId}/results`,
    });
    assert.equal(resultsRes.status, 200);
    assert.equal(resultsRes.json.results.correctCount, 1);

    // 8. Delete test
    const deleteRes = await callRoute({ method: 'DELETE', url: `/api/rag/tests/${testId}` });
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.json.deletedId, testId);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
