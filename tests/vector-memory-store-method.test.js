'use strict';

/**
 * `initializeInMemory()` used to assign `this.store = []`, which shadowed the
 * prototype `store()` method on the singleton. Every caller (CodeFile
 * auto-index, agent orchestrator, conversation indexer) then failed with
 * "vectorMemory.store is not a function". The in-memory array is now
 * `this.memories`, leaving `store()` callable.
 */

const vectorMemory = require('../utils/vectorMemory');

describe('vectorMemory store API', () => {
  const savedKey = process.env.OPENAI_API_KEY;
  const savedBackend = process.env.VECTOR_BACKEND;

  beforeAll(() => {
    delete process.env.OPENAI_API_KEY;
    vectorMemory.backend = 'memory';
    vectorMemory.initializeInMemory();
  });

  afterAll(() => {
    if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey;
    if (savedBackend !== undefined) process.env.VECTOR_BACKEND = savedBackend;
  });

  beforeEach(() => {
    vectorMemory.memories = [];
  });

  test('store() is a callable method, not shadowed by the in-memory array', () => {
    expect(typeof vectorMemory.store).toBe('function');
    expect(Array.isArray(vectorMemory.memories)).toBe(true);
  });

  test('stores and retrieves through the public API', async () => {
    const stored = await vectorMemory.store(
      'function add(a, b) { return a + b; }',
      { type: 'codebase_file', fileName: 'math.js' },
      'user-1',
      'workspace-1'
    );
    expect(stored.success).toBe(true);
    expect(vectorMemory.memories).toHaveLength(1);

    const results = await vectorMemory.retrieve('function add a b', 5, 'user-1', 'workspace-1');
    expect(Array.isArray(results)).toBe(true);
    expect(results).toHaveLength(1);
  });
});
