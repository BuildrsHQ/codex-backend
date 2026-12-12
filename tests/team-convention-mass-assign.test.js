/**
 * Security regression — team convention mass assignment.
 *
 * `updateTeamConvention` did `Object.assign(convention, req.body)`, so a
 * workspace member could overwrite identity/server-owned fields: move a
 * convention into a foreign company (`companyId`), rewrite `createdBy`, drop
 * unknown keys onto the document, etc. This pins a field allowlist.
 */

jest.mock('../models/TeamConvention', () => ({
    findOne: jest.fn(),
}));

const TeamConvention = require('../models/TeamConvention');
const { updateTeamConvention } = require('../utils/teamMemoryService');

const OWN = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const CREATOR = '507f1f77bcf86cd799439013';

function makeDoc() {
    return {
        _id: '507f1f77bcf86cd799439099',
        companyId: OWN,
        createdBy: CREATOR,
        category: 'architecture',
        rule: 'old rule',
        priority: 'required',
        examples: ['a'],
        isActive: true,
        save: jest.fn(async () => {}),
    };
}

describe('team convention update allowlist', () => {
    test('updates editable fields but keeps company/createdBy', async () => {
        const doc = makeDoc();
        TeamConvention.findOne.mockResolvedValue(doc);

        const out = await updateTeamConvention(doc._id, OWN, {
            rule: 'new rule',
            companyId: OTHER,
            createdBy: OTHER,
            priority: 'optional',
            isActive: false,
            _id: '507f1f77bcf86cd799430000',
            injected: 'nope',
        });

        expect(out.rule).toBe('new rule');
        expect(out.priority).toBe('optional');
        expect(out.isActive).toBe(false);
        expect(out.companyId).toBe(OWN);
        expect(out.createdBy).toBe(CREATOR);
        expect(out.injected).toBeUndefined();
        expect(doc.save).toHaveBeenCalled();
    });

    test('rejects a convention from another company', async () => {
        TeamConvention.findOne.mockResolvedValue(null);
        await expect(updateTeamConvention('507f1f77bcf86cd799439099', OWN, { rule: 'x' }))
            .rejects.toThrow(/not found/i);
    });
});
