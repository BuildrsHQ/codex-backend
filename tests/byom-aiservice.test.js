/**
 * Wiring test: aiService.chat uses the BYOM runtime when the caller opts in,
 * and passes the user id through. The runtime itself is covered separately.
 */

process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || 'test-openrouter-key';

const tryChat = jest.fn();
jest.doMock('../utils/byomRuntime', () => ({ tryChat }));

const aiService = require('../utils/aiService');

beforeEach(() => {
    tryChat.mockReset();
});

describe('aiService BYOM wiring', () => {
    test('routes to the user model when useByom + userId are set', async () => {
        tryChat.mockResolvedValue({ success: true, content: 'from user model', byom: true, provider: 'ollama' });

        const result = await aiService.chat(
            [{ role: 'user', content: 'hello' }],
            { useByom: true, userId: '507f1f77bcf86cd799439011' }
        );

        expect(result).toMatchObject({ success: true, content: 'from user model', byom: true });
        expect(tryChat).toHaveBeenCalledTimes(1);
        expect(tryChat.mock.calls[0][0]).toBe('507f1f77bcf86cd799439011');
    });

    test('does not touch BYOM without useByom', async () => {
        // Force the managed path to fail fast without any network call.
        const originalCallProvider = aiService.callProvider;
        aiService.callProvider = jest.fn(async () => ({
            success: true,
            content: 'managed provider',
            provider: 'openrouter',
        }));
        try {
            const result = await aiService.chat(
                [{ role: 'user', content: 'hello' }],
                { userId: '507f1f77bcf86cd799439011' }
            );
            expect(tryChat).not.toHaveBeenCalled();
            expect(result.content).toBe('managed provider');
        } finally {
            aiService.callProvider = originalCallProvider;
        }
    });
});
