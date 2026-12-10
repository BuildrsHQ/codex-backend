'use strict';

/**
 * Yjs returns the encoded update as a Uint8Array, which Mongoose does not
 * always cast to the CodeFile.ydocState Buffer field. Persisting it directly
 * threw "Cast to Buffer failed for value Uint8Array(...)", so collaboration
 * edits (including image-sized payloads) silently failed to save.
 */

const fs = require('fs');
const path = require('path');

test('collaboration persistence stores ydoc state as a Buffer', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../utils/collaborationService.js'), 'utf8');
  expect(src).toContain('ydocState: Buffer.from(Y.encodeStateAsUpdate(ydoc))');
});
