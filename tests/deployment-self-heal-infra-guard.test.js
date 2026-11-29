/**
 * Self-heal infrastructure-file guard (M-3): fail closed.
 *
 * A valid project with an infra file must require approval; an invalid
 * project id or a lookup error must ALSO require approval (we cannot prove the
 * repair was safe).
 */

const mongoose = require('mongoose');
const { detectSensitiveInfraFiles } = require('../utils/deploymentSelfHeal');

const VALID_PROJECT = new mongoose.Types.ObjectId().toString();

function modelReturning(docs) {
    return {
        find: jest.fn(() => ({
            select: () => ({ lean: async () => docs }),
        })),
    };
}

test('a valid project with an infrastructure file requires approval', async () => {
    const model = modelReturning([
        { name: 'Dockerfile' },
        { path: 'src/app.js', name: 'app.js' },
    ]);

    const result = await detectSensitiveInfraFiles({
        projectId: VALID_PROJECT,
        workspaceId: 'workspace-1',
        CodeFileModel: model,
    });

    expect(result.lookupFailed).toBe(false);
    expect(result.files).toEqual(['Dockerfile']);
});

test('non-infrastructure files only need no approval', async () => {
    const model = modelReturning([{ path: 'src/app.js', name: 'app.js' }]);

    const result = await detectSensitiveInfraFiles({
        projectId: VALID_PROJECT,
        workspaceId: 'workspace-1',
        CodeFileModel: model,
    });

    expect(result).toEqual({ lookupFailed: false, files: [] });
});

test('an invalid project id fails closed', async () => {
    const result = await detectSensitiveInfraFiles({
        projectId: 'not-an-object-id',
        workspaceId: 'workspace-1',
    });

    expect(result).toEqual({ lookupFailed: true, files: [] });
});

test('a lookup error fails closed', async () => {
    const model = {
        find: jest.fn(() => ({
            select: () => ({
                lean: async () => { throw new Error('database unavailable'); },
            }),
        })),
    };

    const result = await detectSensitiveInfraFiles({
        projectId: VALID_PROJECT,
        workspaceId: 'workspace-1',
        CodeFileModel: model,
    });

    expect(result).toEqual({ lookupFailed: true, files: [] });
});
