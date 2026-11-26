jest.mock('dockerode', () => {
  const createContainer = jest.fn();
  const version = jest.fn().mockResolvedValue({ Version: '24.0.0' });
  const Docker = jest.fn(() => ({ createContainer, version }));
  Docker.__mock = { createContainer, version };
  return Docker;
});

const Docker = require('dockerode');
const containerWorker = require('../utils/containerWorker');

describe('containerWorker.provisionWorker identifiers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    containerWorker.dockerAvailable = true;
  });

  test.each([
    '../../etc',
    '/etc',
    'workspace/../../root',
    'a'.repeat(65),
    'ws id',
    '',
  ])('rejects workspaceId %p before creating a container', async (workspaceId) => {
    await expect(
      containerWorker.provisionWorker('task-1', 'user-1', workspaceId, {})
    ).rejects.toThrow('Invalid workspaceId');

    expect(Docker.__mock.createContainer).not.toHaveBeenCalled();
  });

  test('rejects a traversal attempt in taskId', async () => {
    await expect(
      containerWorker.provisionWorker('../task', 'user-1', 'workspace-1', {})
    ).rejects.toThrow('Invalid taskId');

    expect(Docker.__mock.createContainer).not.toHaveBeenCalled();
  });

  test('provisions a worker with valid identifiers', async () => {
    const container = { id: 'container-1', start: jest.fn().mockResolvedValue(undefined) };
    Docker.__mock.createContainer.mockResolvedValue(container);

    const result = await containerWorker.provisionWorker('task-1', 'user-1', 'workspace-1', {});

    expect(result.success).toBe(true);
    const config = Docker.__mock.createContainer.mock.calls[0][0];
    expect(config.HostConfig.Mounts[0].Source).toBe('/tmp/codex-workspaces/workspace-1');
  });
});
