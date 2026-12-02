'use strict';

/**
 * The HTTP gates return 404 when a flag is off. A socket namespace that exists
 * only for a gated feature must refuse the handshake the same way, or the socket
 * becomes a side door to a surface the operator disabled.
 */

const fs = require('fs');
const path = require('path');
const {
  socketNamespaceGate,
  sandboxPreviewRoomsAllowed,
  flagEnabled,
} = require('../middleware/featureGate');

function runGate(flagName) {
  const next = jest.fn();
  socketNamespaceGate(flagName)({}, next);
  return next;
}

describe('socketNamespaceGate', () => {
  const original = {
    FEATURE_SANDBOX_PREVIEWS: process.env.FEATURE_SANDBOX_PREVIEWS,
    FEATURE_DEPLOYMENTS: process.env.FEATURE_DEPLOYMENTS,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('refuses the handshake with a 404-shaped error when the flag is off', () => {
    delete process.env.FEATURE_SANDBOX_PREVIEWS;

    const next = runGate('FEATURE_SANDBOX_PREVIEWS');

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('Not found');
    expect(err.data).toEqual({ code: 'NOT_FOUND', status: 404 });
  });

  test('connects when the flag is on', () => {
    process.env.FEATURE_SANDBOX_PREVIEWS = 'true';

    const next = runGate('FEATURE_SANDBOX_PREVIEWS');

    expect(next).toHaveBeenCalledWith();
  });

  test('only the literal "true" enables the gate', () => {
    for (const value of ['1', 'yes', 'false', '', ' true-ish ']) {
      process.env.FEATURE_SANDBOX_PREVIEWS = value;
      expect(flagEnabled('FEATURE_SANDBOX_PREVIEWS')).toBe(false);
      expect(runGate('FEATURE_SANDBOX_PREVIEWS').mock.calls[0][0]).toBeInstanceOf(Error);
    }

    process.env.FEATURE_SANDBOX_PREVIEWS = ' TRUE ';
    expect(runGate('FEATURE_SANDBOX_PREVIEWS')).toHaveBeenCalledWith();
  });

  test('each flag is independent', () => {
    process.env.FEATURE_DEPLOYMENTS = 'true';
    delete process.env.FEATURE_SANDBOX_PREVIEWS;

    expect(runGate('FEATURE_DEPLOYMENTS')).toHaveBeenCalledWith();
    expect(runGate('FEATURE_SANDBOX_PREVIEWS').mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

describe('sandbox preview room subscriptions', () => {
  test('follow the preview flag', () => {
    delete process.env.FEATURE_SANDBOX_PREVIEWS;
    expect(sandboxPreviewRoomsAllowed()).toBe(false);

    process.env.FEATURE_SANDBOX_PREVIEWS = 'true';
    expect(sandboxPreviewRoomsAllowed()).toBe(true);

    delete process.env.FEATURE_SANDBOX_PREVIEWS;
  });
});

describe('the gates are wired into the gated surfaces', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  test('/rooms namespace refuses when previews are off', () => {
    // Debug rooms are the handoff/preview surface.
    const source = read('server/sockets/roomSocket.js');
    expect(source).toMatch(/socketNamespaceGate\('FEATURE_SANDBOX_PREVIEWS'\)/);
  });

  test('the /collab sandbox room subscription is gated too', () => {
    // /collab itself must stay open (presence, cursors, terminals), but joining
    // a sandbox preview room is the gated feature.
    const source = read('utils/collabRealtimeSocket.js');
    expect(source).toMatch(/sandboxPreviewRoomsAllowed\(\)/);
    expect(source).toMatch(/sandbox:/);
  });
});
