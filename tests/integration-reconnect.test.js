'use strict';

/**
 * Rejected GitHub credentials are actionable, not internal errors: the handler
 * must mark the owner's integration, notify exactly that user, and return 409.
 */

const Integration = require('../models/Integration');
const notificationService = require('../utils/notificationService');
const Notification = require('../models/Notification');
const { sendInternalError } = require('../utils/httpErrors');

test('Integration exposes reconnect state', () => {
  expect(Integration.schema.path('needsReconnect')).toBeTruthy();
  expect(Integration.schema.path('lastError')).toBeTruthy();
});

test('Notification enum includes integration_reconnect', () => {
  expect(Notification.schema.path('type').enumValues).toContain('integration_reconnect');
});

test('GITHUB_RECONNECT_REQUIRED marks the integration, notifies the user, returns 409', () => {
  const updateSpy = jest.spyOn(Integration, 'updateOne').mockResolvedValue({ acknowledged: true });
  const notifySpy = jest.spyOn(notificationService, 'notify').mockResolvedValue({ created: 1, skipped: 0 });
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

  const req = { id: 'req-1', method: 'GET', originalUrl: '/api/github/repos', userId: 'user-1' };
  const res = { headersSent: false, status: jest.fn().mockReturnThis(), json: jest.fn() };

  const error = Object.assign(new Error('token rejected'), { code: 'GITHUB_RECONNECT_REQUIRED' });
  const returned = sendInternalError(req, res, error);

  expect(returned).toBeUndefined();
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'GITHUB_RECONNECT_REQUIRED',
    reconnectRequired: true,
    success: false,
  }));
  expect(updateSpy).toHaveBeenCalledWith(
    { userId: 'user-1', provider: 'github' },
    expect.objectContaining({ $set: expect.objectContaining({ needsReconnect: true, lastError: '401' }) })
  );
  expect(notifySpy).toHaveBeenCalledWith(expect.objectContaining({
    userIds: ['user-1'],
    type: 'integration_reconnect',
    link: '/integrations?reconnect=github',
  }));
  // Not logged or sent to Sentry as an internal error.
  expect(errorSpy).not.toHaveBeenCalled();

  updateSpy.mockRestore();
  notifySpy.mockRestore();
  errorSpy.mockRestore();
});
