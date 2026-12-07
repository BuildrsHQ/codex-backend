'use strict';

const { redeployLockName } = require('../utils/agentAutoDeploy');

test('self-heal redeploy shares the manual deploy slot name', () => {
  expect(redeployLockName('Yoo')).toBe('lock:yoo');
  expect(redeployLockName('my_app!')).toBe('lock:my-app-');
});
