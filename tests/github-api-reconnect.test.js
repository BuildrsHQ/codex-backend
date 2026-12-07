'use strict';

jest.mock('axios');

const axios = require('axios');
const client = require('../utils/githubApiClient');
const { _reset: resetThrottle } = require('../utils/logThrottle');

beforeEach(() => {
  axios.mockReset();
  client._resetCooldownForTests();
  resetThrottle();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const rejection = (status, data = {}, headers = {}) =>
  Promise.reject(Object.assign(new Error(`status ${status}`), { response: { status, data, headers } }));

test('401 marks reconnect and does not call GitHub again during cooldown', async () => {
  axios.mockImplementationOnce(() => rejection(401));
  await expect(client.githubAPI('tok', '/user/repos')).rejects.toMatchObject({ code: 'GITHUB_RECONNECT_REQUIRED' });
  expect(axios).toHaveBeenCalledTimes(1);

  // Within cooldown: short-circuits without another GitHub call or log.
  await expect(client.githubAPI('tok', '/user/repos')).rejects.toMatchObject({ code: 'GITHUB_RECONNECT_REQUIRED' });
  expect(axios).toHaveBeenCalledTimes(1);
});

test('403 bad credentials is treated as reconnect', async () => {
  axios.mockImplementationOnce(() => rejection(403, { message: 'Bad credentials' }));
  await expect(client.githubAPI('tok2', '/x')).rejects.toMatchObject({ code: 'GITHUB_RECONNECT_REQUIRED' });
});

test('repeated non-auth errors are throttled to one log line', async () => {
  axios.mockImplementation(() => rejection(500));
  for (let i = 0; i < 5; i += 1) {
    await expect(client.githubAPI('tok3', '/x')).rejects.toBeTruthy();
  }
  expect(console.error).toHaveBeenCalledTimes(1);
});
