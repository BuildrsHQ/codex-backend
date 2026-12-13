'use strict';

jest.mock('../utils/deploymentService', () => ({
  stopDeployment: jest.fn().mockResolvedValue(true),
  deployExistingImage: jest.fn().mockResolvedValue({ replicas: 1 }),
}));
jest.mock('../utils/realtimeBus', () => ({
  emitDeploymentUpdate: jest.fn(),
}));
jest.mock('../utils/notificationService', () => ({
  notifyUser: jest.fn().mockResolvedValue({ created: 1 }),
}));

const depService = require('../utils/deploymentService');
const NotificationService = require('../utils/notificationService');
const { reconcileUserDeployments } = require('../utils/tierDowngradeReaper');

function makeDeployment(overrides = {}) {
  return {
    _id: 'd1',
    subdomain: 'app-one',
    status: 'success',
    currentImage: 'buildrs/app-one:v1',
    resources: { memoryMb: 2048, cpus: 2, pidsLimit: 100 },
    scaling: { min: 1, max: 3, desired: 3, current: 3 },
    customDomains: ['app.example.com'],
    updatedAt: new Date('2026-12-10T10:00:00Z'),
    save: jest.fn().mockResolvedValue(true),
    toObject() {
      return { ...this };
    },
    ...overrides,
  };
}

describe('tierDowngradeReaper (1-day grace + immediate downscale)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('warns once and does not stop or downscale during the 24h grace period', async () => {
    const sub = {
      userId: 'u1',
      tier: 'developer',
      demotedAt: new Date('2026-12-13T12:00:00Z'),
      downgradeGraceNotifiedAt: null,
      save: jest.fn().mockResolvedValue(true),
    };
    const deps = [makeDeployment({ _id: 'd1', subdomain: 'app-1' }), makeDeployment({ _id: 'd2', subdomain: 'app-2' })];

    const res = await reconcileUserDeployments(sub, deps, new Date('2026-12-13T18:00:00Z'));

    expect(res).toEqual({ stopped: 0, downscaled: 0, warned: 1 });
    expect(NotificationService.notifyUser).toHaveBeenCalledTimes(1);
    expect(depService.stopDeployment).not.toHaveBeenCalled();
    expect(depService.deployExistingImage).not.toHaveBeenCalled();
  });

  test('immediately stops excess deployments and downscales remaining deployment after 24h grace', async () => {
    const sub = {
      userId: 'u1',
      tier: 'developer',
      demotedAt: new Date('2026-12-12T10:00:00Z'),
      downgradeGraceNotifiedAt: new Date('2026-12-12T11:00:00Z'),
      save: jest.fn().mockResolvedValue(true),
    };
    const newer = makeDeployment({
      _id: 'd-new',
      subdomain: 'app-new',
      updatedAt: new Date('2026-12-12T09:00:00Z'),
    });
    const older = makeDeployment({
      _id: 'd-old',
      subdomain: 'app-old',
      updatedAt: new Date('2026-12-11T09:00:00Z'),
    });

    const res = await reconcileUserDeployments(sub, [older, newer], new Date('2026-12-13T11:00:00Z'));

    expect(res).toEqual({ stopped: 1, downscaled: 1, warned: 0 });
    expect(depService.stopDeployment).toHaveBeenCalledWith('app-old');
    expect(older.status).toBe('stopped');
    expect(older.save).toHaveBeenCalled();

    expect(newer.resources.memoryMb).toBe(512);
    expect(newer.resources.cpus).toBe(0.5);
    expect(newer.scaling).toEqual({ min: 1, max: 1, desired: 1, current: 1 });
    expect(newer.customDomains).toEqual([]);
    expect(newer.save).toHaveBeenCalled();
    expect(depService.deployExistingImage).toHaveBeenCalledTimes(1);
  });
});
