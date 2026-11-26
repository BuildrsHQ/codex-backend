const zlib = require('zlib');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const kiwi = require('kiwi-schema');
const express = require('express');
const request = require('supertest');

jest.mock('axios', () => {
  const mock = jest.fn();
  mock.post = jest.fn();
  mock.get = jest.fn();
  return mock;
});
jest.mock('../models/Integration');
jest.mock('../models/FigmaDesignSnapshot');
jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, _res, next) => {
    req.userId = '507f1f77bcf86cd799439011';
    next();
  },
}));

const { decodeSceneFrames, buildSceneFromNodeChanges } = require('../utils/figmaSceneDecoder');
const figmaRouter = require('../routes/figma-api');

const FIGMA_TEST_SCHEMA = `
  enum NodeType {
    DOCUMENT = 0;
    CANVAS = 1;
    FRAME = 2;
    TEXT = 3;
    SECTION = 4;
  }
  enum NodePhase {
    CREATED = 0;
    REMOVED = 1;
  }
  struct GUID {
    uint sessionID;
    uint localID;
  }
  struct ParentIndex {
    GUID guid;
    string position;
  }
  struct Vector {
    float x;
    float y;
  }
  struct Color {
    float r;
    float g;
    float b;
    float a;
  }
  message Paint {
    string type = 1;
    Color color = 2;
    bool visible = 3;
  }
  message TextData {
    string characters = 1;
  }
  message NodeChange {
    GUID guid = 1;
    ParentIndex parentIndex = 2;
    NodeType type = 3;
    string name = 4;
    Vector size = 5;
    NodePhase phase = 6;
    Paint[] fillPaints = 7;
    TextData textData = 8;
    float fontSize = 9;
    string stackMode = 10;
    float stackSpacing = 11;
  }
  message Message {
    NodeChange[] nodeChanges = 1;
  }
`;

function buildSyntheticContainer({ tag = 'fig-wire', compressSchema = true, prefixBytes = [] } = {}) {
  const schemaDef = kiwi.parseSchema(FIGMA_TEST_SCHEMA);
  const compiled = kiwi.compileSchema(schemaDef);
  const binarySchema = kiwi.encodeBinarySchema(schemaDef);

  const payloadBytes = compiled.encodeMessage({
    nodeChanges: [
      { guid: { sessionID: 0, localID: 0 }, type: 'DOCUMENT', name: 'Document' },
      { guid: { sessionID: 0, localID: 1 }, parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '!' }, type: 'CANVAS', name: 'Screens' },
      {
        guid: { sessionID: 1, localID: 2 },
        parentIndex: { guid: { sessionID: 0, localID: 1 }, position: 'a' },
        type: 'FRAME',
        name: 'Pricing',
        size: { x: 1440, y: 900 },
        stackMode: 'VERTICAL',
        stackSpacing: 24,
        fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }],
      },
      {
        guid: { sessionID: 1, localID: 3 },
        parentIndex: { guid: { sessionID: 1, localID: 2 }, position: 'a' },
        type: 'TEXT',
        name: 'Heading',
        size: { x: 400, y: 48 },
        textData: { characters: 'Simple Pricing' },
        fontSize: 32,
      },
    ],
  });

  const schemaChunk = compressSchema ? zlib.deflateRawSync(Buffer.from(binarySchema)) : Buffer.from(binarySchema);
  const dataChunk = zlib.deflateSync(Buffer.from(payloadBytes));

  const header = Buffer.alloc(12 + 4 + schemaChunk.length + 4 + dataChunk.length);
  header.write(tag, 0, 8, 'ascii');
  header.writeUInt32LE(20, 8);
  header.writeUInt32LE(schemaChunk.length, 12);
  schemaChunk.copy(header, 16);
  const nextOff = 16 + schemaChunk.length;
  header.writeUInt32LE(dataChunk.length, nextOff);
  dataChunk.copy(header, nextOff + 4);

  const full = prefixBytes.length ? Buffer.concat([Buffer.from(prefixBytes), header]) : header;
  return {
    binarySchema,
    payloadBytes,
    containerBase64: full.toString('base64'),
  };
}

describe('figmaSceneDecoder', () => {
  test('decodes fig-wire container with deflate-raw schema and zlib payload', () => {
    const { containerBase64 } = buildSyntheticContainer({ tag: 'fig-wire', prefixBytes: [0x01, 0x00] });
    const decoded = decodeSceneFrames([containerBase64], {
      fileKey: 'tnCiDorshTlhYYrFkhNpI1',
      fileName: 'Marketing Site',
      nodeId: '1:2',
    });

    expect(decoded.file).toEqual(expect.objectContaining({
      key: 'tnCiDorshTlhYYrFkhNpI1',
      name: 'Marketing Site',
    }));
    expect(decoded.pages).toEqual([
      {
        id: '0:1',
        name: 'Screens',
        frames: [
          { id: '1:2', name: 'Pricing', type: 'FRAME', width: 1440, height: 900, thumbnailUrl: null },
        ],
      },
    ]);
    expect(decoded.node).toEqual(expect.objectContaining({
      id: '1:2',
      type: 'FRAME',
      name: 'Pricing',
      layoutMode: 'VERTICAL',
      itemSpacing: 24,
      children: [
        expect.objectContaining({
          id: '1:3',
          type: 'TEXT',
          characters: 'Simple Pricing',
        }),
      ],
    }));
  });

  test('decodes Zstd-compressed (28 B5 2F FD) WebSocket payload via fzstd', () => {
    const schemaDef = kiwi.parseSchema(`
      struct GUID { uint sessionID; uint localID; }
      struct ParentIndex { GUID guid; string position; }
      enum NodeType { DOCUMENT = 0; CANVAS = 1; FRAME = 2; }
      struct Vector { float x; float y; }
      message NodeChange {
        GUID guid = 1;
        ParentIndex parentIndex = 2;
        NodeType type = 3;
        string name = 4;
        Vector size = 5;
      }
      message Message { NodeChange[] nodeChanges = 1; }
    `);
    const schemaFrame = zlib.deflateSync(Buffer.from(kiwi.encodeBinarySchema(schemaDef))).toString('base64');
    const zstdFrame = 'KLUv/SBEIQIAAQMBAAADAAREb2MAAAEAAQIAACEAAwEEWnN0ZCBQYWdlAAABAgUCAAFhAAMCBFpzdGQgRnJhbWUABYgAAJCIAAAsAAA=';

    const decoded = decodeSceneFrames([schemaFrame, zstdFrame], { fileKey: 'tnCiDorshTlhYYrFkhNpI1' });
    expect(decoded.pages).toEqual([
      {
        id: '0:1',
        name: 'Zstd Page',
        frames: [{ id: '2:5', name: 'Zstd Frame', type: 'FRAME', width: 800, height: 600, thumbnailUrl: null }],
      },
    ]);
  });

  test('decodes separate WebSocket frames (schema packet + gzipped message packet) and skips removed nodes', () => {
    const { binarySchema, payloadBytes } = buildSyntheticContainer();
    const schemaFrame = zlib.deflateSync(Buffer.from(binarySchema)).toString('base64');
    const dataFrame = Buffer.concat([Buffer.from([0x04]), zlib.gzipSync(Buffer.from(payloadBytes))]).toString('base64');

    const schemaDef = kiwi.parseSchema(FIGMA_TEST_SCHEMA);
    const compiled = kiwi.compileSchema(schemaDef);
    const removalFrame = zlib.deflateSync(Buffer.from(compiled.encodeMessage({
      nodeChanges: [
        { guid: { sessionID: 1, localID: 2 }, phase: 'REMOVED' },
      ],
    }))).toString('base64');

    const decoded = decodeSceneFrames([schemaFrame, dataFrame, removalFrame], { fileKey: 'abc123456789012345' });
    expect(decoded.pages[0].frames).toEqual([]);
  });

  test('sorts frames using parentIndex.position and maps sections cleanly', () => {
    const scene = buildSceneFromNodeChanges([
      { guid: { sessionID: 0, localID: 0 }, type: 'DOCUMENT', name: 'Doc' },
      { guid: { sessionID: 0, localID: 1 }, parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '!' }, type: 'CANVAS', name: 'Main' },
      { guid: { sessionID: 1, localID: 10 }, parentIndex: { guid: { sessionID: 0, localID: 1 }, position: 'b' }, type: 'FRAME', name: 'Second', size: { x: 375, y: 812 } },
      { guid: { sessionID: 1, localID: 11 }, parentIndex: { guid: { sessionID: 0, localID: 1 }, position: 'a' }, type: 'SECTION', name: 'Auth' },
      { guid: { sessionID: 1, localID: 12 }, parentIndex: { guid: { sessionID: 1, localID: 11 }, position: '!' }, type: 'FRAME', name: 'Login', size: { x: 390, y: 844 } },
    ], { fileKey: 'testfile1234567890' });

    expect(scene.pages[0].frames.map((f) => f.name)).toEqual([
      'Auth',
      'Auth / Login',
      'Second',
    ]);
  });

  test('browser zero-eval compileSchemaNoEval matches kiwi-schema compileSchema identically', () => {
    const kiwiBinaryUrl = pathToFileURL(
      path.join(__dirname, '..', 'figma-helper', 'vendor', 'kiwi-binary.mjs')
    ).href;
    const { binarySchema, payloadBytes } = buildSyntheticContainer();
    const expected = kiwi.compileSchema(kiwi.decodeBinarySchema(binarySchema)).decodeMessage(payloadBytes);

    const script = `
      import { decodeBinarySchema, compileSchemaNoEval } from ${JSON.stringify(kiwiBinaryUrl)};
      const binarySchema = Uint8Array.from(Buffer.from(${JSON.stringify(Buffer.from(binarySchema).toString('base64'))}, 'base64'));
      const payloadBytes = Uint8Array.from(Buffer.from(${JSON.stringify(Buffer.from(payloadBytes).toString('base64'))}, 'base64'));
      const actual = compileSchemaNoEval(decodeBinarySchema(binarySchema)).decodeMessage(payloadBytes);
      process.stdout.write(JSON.stringify(actual));
    `;
    const actual = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
    expect(actual).toEqual(expected);
  });

  test('browser scene-decoder decodes Zstd + fig-wire frames locally with DecompressionStream', () => {
    const decoderUrl = pathToFileURL(
      path.join(__dirname, '..', 'figma-helper', 'scene-decoder.js')
    ).href;
    const { containerBase64 } = buildSyntheticContainer({ tag: 'fig-wire', prefixBytes: [0x01, 0x00] });

    const script = `
      import { decodeSceneFrames } from ${JSON.stringify(decoderUrl)};
      const decoded = await decodeSceneFrames([${JSON.stringify(containerBase64)}], {
        fileKey: 'tnCiDorshTlhYYrFkhNpI1',
        fileName: 'Browser Local UI',
      });
      const withNode = await decodeSceneFrames([${JSON.stringify(containerBase64)}], {
        fileKey: 'tnCiDorshTlhYYrFkhNpI1',
        fileName: 'Browser Local UI',
        nodeId: '1:2',
      });
      process.stdout.write(JSON.stringify({ decoded, withNode }));
    `;
    const { decoded, withNode } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
    expect(decoded.file.name).toBe('Browser Local UI');
    expect(decoded.pages[0].frames[0]).toMatchObject({ id: '1:2', name: 'Pricing', width: 1440, height: 900 });
    expect(decoded.pages[0].frames[0].thumbnailUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(decodeURIComponent(decoded.pages[0].frames[0].thumbnailUrl)).toContain('Simple Pricing');
    expect(withNode.node).toMatchObject({ id: '1:2', name: 'Pricing', layoutMode: 'VERTICAL' });
  });
});

describe('POST /api/figma/helper/decode-scene', () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/figma', figmaRouter);

  test('returns decoded pages and requested node subtree without calling Figma REST API', async () => {
    const { containerBase64 } = buildSyntheticContainer({ tag: 'fig-kiwi' });
    const response = await request(app)
      .post('/api/figma/helper/decode-scene')
      .send({ fileKey: 'tnCiDorshTlhYYrFkhNpI1', fileName: 'App UI', nodeId: '1-2', frames: [containerBase64] });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.source).toBe('helper');
    expect(response.body.pages[0].frames[0]).toMatchObject({ id: '1:2', name: 'Pricing', width: 1440, height: 900 });
    expect(response.body.node).toMatchObject({ id: '1:2', name: 'Pricing' });
  });

  test('rejects invalid file key cleanly', async () => {
    const response = await request(app)
      .post('/api/figma/helper/decode-scene')
      .send({ fileKey: 'bad key!', frames: ['AAAA'] });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });
});
