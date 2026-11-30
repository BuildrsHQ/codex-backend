/**
 * Release operations on a stored deployment: rollback, promotion, custom
 * domains and scaling. Covers the guard rails (409/400) and that each
 * operation dispatches the right release to the deploy service.
 */
const express = require('express');
const request = require('supertest');

jest.mock('../middleware/auth', () => ({
    authenticateToken: (req, _res, next) => {
        req.userId = '507f1f77bcf86cd799439011';
        next();
    },
}));
jest.mock('../middleware/tierEnforcement', () => ({
    enforceDeploymentLimit: () => (_req, _res, next) => next(),
}));
jest.mock('../models/Deployment');
jest.mock('../models/LocalProject');
jest.mock('../models/TeamProject');
jest.mock('../models/CodeFile');
jest.mock('../models/Company');
jest.mock('../utils/personalWorkspace', () => ({
    findPersonalWorkspace: jest.fn(),
    ensurePersonalWorkspace: jest.fn(),
}));
jest.mock('../utils/deploymentService', () => ({
    buildFileRelPath: (file) => file.name,
    assertSafeRelPath: () => {},
    deployProject: jest.fn(),
    deployExistingImage: jest.fn(),
    promoteImage: jest.fn(),
    scaleRelease: jest.fn(),
    verifyCustomDomains: jest.fn(),
    cleanupOldImages: jest.fn(),
    detectRuntime: jest.fn(),
    capLogTail: jest.fn((value) => value),
    stopDeployment: jest.fn(),
}));
jest.mock('../utils/deployContent', () => ({
    ...jest.requireActual('../utils/deployContent'),
    backfillFileContent: jest.fn(),
}));
jest.mock('../utils/agentAutoDeploy', () => ({
    redeployDeployment: jest.fn(),
    resetSelfHealState: jest.fn(),
}));
jest.mock('../utils/auditLogService', () => ({ addAuditLog: jest.fn() }));
jest.mock('../utils/notificationTriggers', () => ({ notifyDeploymentEvent: jest.fn() }));

const Deployment = require('../models/Deployment');
const depService = require('../utils/deploymentService');
const deploymentsRouter = require('../routes/deployments');

const USER_ID = '507f1f77bcf86cd799439011';
const LIVE_ID = '507f1f77bcf86cd799439021';
const OTHER_ID = '507f1f77bcf86cd799439022';

function docFrom(payload) {
    const doc = {
        _id: LIVE_ID,
        userId: USER_ID,
        subdomain: 'shop',
        status: 'success',
        currentImage: 'deploy-shop:200',
        exposePort: 80,
        env: [],
        releases: [
            { imageTag: 'deploy-shop:100', source: 'build' },
            { imageTag: 'deploy-shop:200', source: 'build' },
        ],
        customDomains: [],
        scaling: { min: 1, max: 2, desired: 1, current: 1 },
        resources: { memoryMb: 512, cpus: 1, pidsLimit: 100 },
        hooks: {},
        strategy: 'bluegreen',
        ...payload,
    };
    doc.toObject = () => ({ ...doc, toObject: undefined, save: undefined });
    doc.save = jest.fn(async () => doc);
    return doc;
}

// Mongoose queries are chainable (.select().lean()) and awaitable.
const queryOf = (result) => ({
    select: () => ({ lean: async () => result }),
});

// The operation routes run their work in setImmediate; let it settle.
const flush = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));

describe('deployment release operations', () => {
    const app = express();
    app.use(express.json());
    app.use('/api/deployments', deploymentsRouter);

    let live;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.DEPLOY_SSH_HOST = 'deploy.example.com';
        process.env.DEPLOY_SSH_KEY = 'key';
        live = docFrom({});
        Deployment.findOne.mockImplementation((filter) => {
            if (filter && filter.customDomains) return queryOf(null);
            return Promise.resolve(filter && filter._id === LIVE_ID ? live : null);
        });
        Deployment.findOneAndUpdate.mockImplementation(async (_filter, update) => docFrom({ ...(update.$set || {}), _id: LIVE_ID }));
        Deployment.updateOne.mockResolvedValue({});
        depService.deployExistingImage.mockResolvedValue({
            containerId: 'c-new',
            url: 'https://shop.buildrshq.dev',
            runtimeLogs: '',
            imageTag: 'deploy-shop:100',
            replicas: 1,
        });
        depService.promoteImage.mockResolvedValue('deploy-prod:300');
        depService.scaleRelease.mockResolvedValue({ replicas: 2, error: null });
        depService.verifyCustomDomains.mockResolvedValue();
        depService.cleanupOldImages.mockResolvedValue();
    });

    describe('POST /:id/rollback', () => {
        test('rejects when there is no earlier release', async () => {
            live.releases = [{ imageTag: 'deploy-shop:200', source: 'build' }];
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/rollback`).send({});
            expect(response.status).toBe(409);
            expect(response.body.error).toMatch(/no earlier release/i);
            expect(depService.deployExistingImage).not.toHaveBeenCalled();
        });

        test('rejects a release that is not in the deployment history', async () => {
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/rollback`).send({ imageTag: 'deploy-other:1' });
            expect(response.status).toBe(409);
            expect(response.body.error).toMatch(/not in this deployment/);
        });

        test('rolls back to the previous release without rebuilding', async () => {
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/rollback`).send({});
            expect(response.status).toBe(202);
            await flush();
            expect(depService.deployExistingImage).toHaveBeenCalledTimes(1);
            const [spec] = depService.deployExistingImage.mock.calls[0];
            expect(spec.imageTag).toBe('deploy-shop:100');
            expect(spec.sanitized).toBe('shop');
        });
    });

    describe('POST /:id/promote', () => {
        test('cannot promote a deployment into itself', async () => {
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/promote`).send({ targetId: LIVE_ID });
            expect(response.status).toBe(400);
            expect(depService.promoteImage).not.toHaveBeenCalled();
        });

        test('promotes the live image into the target and runs it there', async () => {
            const target = docFrom({ _id: OTHER_ID, subdomain: 'prod' });
            Deployment.findOne.mockImplementation((filter) => {
                if (filter && filter.customDomains) return queryOf(null);
                if (filter && filter._id === LIVE_ID) return Promise.resolve(live);
                if (filter && filter._id === OTHER_ID) return Promise.resolve(target);
                return Promise.resolve(null);
            });
            depService.deployExistingImage.mockResolvedValueOnce({
                containerId: 'c-prod',
                url: 'https://prod.buildrshq.dev',
                runtimeLogs: '',
                imageTag: 'deploy-prod:300',
                replicas: 1,
            });
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/promote`).send({ targetId: OTHER_ID });
            expect(response.status).toBe(202);
            await flush();
            expect(depService.promoteImage).toHaveBeenCalledWith('deploy-shop:200', 'prod', expect.any(Function));
            const [spec] = depService.deployExistingImage.mock.calls[0];
            expect(spec.imageTag).toBe('deploy-prod:300');
            expect(spec.sanitized).toBe('prod');
        });
    });

    describe('PATCH /:id/domains', () => {
        test('rejects a domain on the BuildrsHQ zone', async () => {
            const response = await request(app)
                .patch(`/api/deployments/${LIVE_ID}/domains`)
                .send({ customDomains: ['shop.buildrshq.dev'] });
            expect(response.status).toBe(400);
            expect(response.body.error).toMatch(/BuildrsHQ domain/);
        });

        test('rejects a domain already bound to another deployment', async () => {
            Deployment.findOne.mockImplementation((filter) => {
                if (filter && filter.customDomains) return queryOf({ customDomains: ['shop.example.com'] });
                return Promise.resolve(live);
            });
            const response = await request(app)
                .patch(`/api/deployments/${LIVE_ID}/domains`)
                .send({ customDomains: ['shop.example.com'] });
            expect(response.status).toBe(409);
            expect(response.body.error).toMatch(/already connected/);
        });

        test('applies a new domain as a release of the current image', async () => {
            depService.deployExistingImage.mockImplementationOnce(async () => ({
                containerId: 'c2',
                url: 'https://shop.buildrshq.dev',
                runtimeLogs: '',
                imageTag: 'deploy-shop:200',
                replicas: 1,
            }));
            const response = await request(app)
                .patch(`/api/deployments/${LIVE_ID}/domains`)
                .send({ customDomains: ['Shop.Example.com'] });
            expect(response.status).toBe(202);
            await flush();
            expect(depService.verifyCustomDomains).toHaveBeenCalledWith(['shop.example.com']);
            const [spec] = depService.deployExistingImage.mock.calls[0];
            expect(spec.customDomains).toEqual(['shop.example.com']);
            expect(spec.imageTag).toBe('deploy-shop:200');
        });
    });

    describe('PATCH /:id/scaling', () => {
        test('rejects replica bounds above the server cap', async () => {
            const previous = process.env.DEPLOY_MAX_REPLICAS;
            process.env.DEPLOY_MAX_REPLICAS = '3';
            try {
                const response = await request(app)
                    .patch(`/api/deployments/${LIVE_ID}/scaling`)
                    .send({ min: 1, max: 9 });
                expect(response.status).toBe(400);
                expect(response.body.error).toMatch(/cannot exceed 3/);
            } finally {
                if (previous === undefined) delete process.env.DEPLOY_MAX_REPLICAS;
                else process.env.DEPLOY_MAX_REPLICAS = previous;
            }
        });

        test('saves the bounds and moves the running replica count', async () => {
            const response = await request(app)
                .patch(`/api/deployments/${LIVE_ID}/scaling`)
                .send({ min: 1, max: 2, desired: 2 });
            expect(response.status).toBe(200);
            expect(response.body.scaling).toEqual({ min: 1, max: 2, desired: 2 });
            await flush();
            expect(depService.scaleRelease).toHaveBeenCalledWith(expect.objectContaining({ sanitized: 'shop' }), 2);
        });
    });

    describe('POST /:id/heal', () => {
        test('rejects auto-heal when deployment has not failed', async () => {
            const response = await request(app).post(`/api/deployments/${LIVE_ID}/heal`);
            expect(response.status).toBe(409);
            expect(response.body.error).toMatch(/Only failed deployments/);
        });

        test('resets self-heal budget and schedules AI repair for a failed deployment', async () => {
            const selfHeal = require('../utils/deploymentSelfHeal');
            const scheduleSpy = jest.spyOn(selfHeal, 'schedule').mockResolvedValue({ scheduled: true });
            const failed = docFrom({
                status: 'failed',
                failureStage: 'build',
                buildLogs: 'Error: Cannot find module "dotenv"',
                selfHeal: { status: 'gave_up', attempts: 3 },
            });
            Deployment.findOne.mockResolvedValueOnce(failed);
            Deployment.findById = jest.fn(() => ({
                populate: () => ({
                    lean: async () => ({
                        _id: LIVE_ID,
                        userId: USER_ID,
                        status: 'failed',
                        failureStage: 'build',
                        buildLogs: 'Error: Cannot find module "dotenv"',
                        env: [],
                        selfHeal: { status: 'pending', attempts: 0 },
                    }),
                }),
            }));

            const response = await request(app).post(`/api/deployments/${LIVE_ID}/heal`);
            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(failed.save).toHaveBeenCalled();
            expect(scheduleSpy).toHaveBeenCalledWith(LIVE_ID);
            expect(response.body.deployment.failureDigest).toContain('Cannot find module "dotenv"');
            scheduleSpy.mockRestore();
        });
    });
});
