/**
 * Pull-back sync from a PTY workspace into the text-only CodeFile VFS must
 * skip binary files instead of storing mojibake from utf8 decoding.
 */
jest.mock('../models/CodeFile', () => ({
  updateOne: jest.fn().mockResolvedValue({}),
  pathKeyFor: jest.fn().mockReturnValue('path-key'),
}));
jest.mock('../models/TerminalLog', () => ({}));

const os = require('os');
const path = require('path');
const fsp = require('fs').promises;
const CodeFile = require('../models/CodeFile');
const terminalService = require('../utils/terminalService');

describe('syncPtyDirToVfs binary guard', () => {
  let tmp;
  const sessionId = 'sync-binary-test';

  beforeEach(async () => {
    CodeFile.updateOne.mockClear();
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'pty-sync-'));
    terminalService.terminals.set(sessionId, {
      workspacePath: tmp,
      workspaceId: '507f1f77bcf86cd799439011',
      userId: '507f1f77bcf86cd799439012',
    });
  });

  afterEach(async () => {
    terminalService.terminals.delete(sessionId);
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  test('syncs text files and skips NUL and invalid UTF-8 files', async () => {
    await fsp.writeFile(path.join(tmp, 'hello.js'), 'console.log("hi");\n');
    await fsp.writeFile(path.join(tmp, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    await fsp.writeFile(path.join(tmp, 'latin1.txt'), Buffer.from([0xc3, 0x28]));

    await terminalService.syncPtyDirToVfs(sessionId);

    expect(CodeFile.updateOne).toHaveBeenCalledTimes(1);
    const [filter, update] = CodeFile.updateOne.mock.calls[0];
    expect(filter.path).toBe('/hello.js');
    expect(update.$set.content).toBe('console.log("hi");\n');
  });
});
