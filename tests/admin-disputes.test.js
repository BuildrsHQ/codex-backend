const mongoose = require('mongoose');

jest.mock('../models/SupportTicket', () => ({
  aggregate: jest.fn(),
  countDocuments: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findById: jest.fn(),
  find: jest.fn(),
}));

jest.mock('../models/User', () => ({
  find: jest.fn(),
  findById: jest.fn(),
}));

jest.mock('../models/Company', () => ({
  find: jest.fn(),
}));

jest.mock('../models/Counter', () => ({
  nextReference: jest.fn(async () => 'DSP-0001'),
}));

jest.mock('../utils/admin/financeService', () => ({
  computeMrr: jest.fn(async () => ({ mrrMinor: 0 })),
  refundTransaction: jest.fn(),
}));

const SupportTicket = require('../models/SupportTicket');
const User = require('../models/User');
const Company = require('../models/Company');
const disputeService = require('../utils/admin/disputeService');

function leanChain(result) {
  return {
    select: () => ({ lean: async () => result }),
    lean: async () => result,
  };
}

describe('disputeService.listCases', () => {
  beforeEach(() => jest.clearAllMocks());

  test('uses valid non-mixed MongoDB $set and $project stages and returns Support Center tickets', async () => {
    const ticketId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();

    SupportTicket.aggregate
      .mockResolvedValueOnce([{ _id: 'open', count: 1 }])
      .mockResolvedValueOnce([
        {
          _id: ticketId,
          referenceNumber: 'BH-10428',
          subject: 'Billing & payments',
          category: 'billing',
          priority: 'medium',
          status: 'open',
          userId,
          guestName: 'Ada Lovelace',
          guestEmail: 'ada@example.com',
          disputeNumber: null,
          messages: [{ sender: 'user', message: 'Charged twice', timestamp: new Date() }],
          createdAt: new Date('2026-11-27T10:00:00Z'),
          updatedAt: new Date('2026-11-27T10:00:00Z'),
        },
      ]);
    SupportTicket.countDocuments.mockResolvedValueOnce(1);
    SupportTicket.findOneAndUpdate.mockReturnValueOnce(leanChain({ disputeNumber: 'DSP-0001' }));
    User.find.mockReturnValueOnce(leanChain([
      { _id: userId, fullName: 'Ada Lovelace', email: 'ada@example.com', company: 'Analytical Inc' },
    ]));
    Company.find.mockReturnValueOnce(leanChain([]));

    const result = await disputeService.listCases({ status: 'open', page: 1, limit: 5 });

    // Verify aggregation pipeline never mixes inclusion + exclusion in $project
    const listPipeline = SupportTicket.aggregate.mock.calls[1][0];
    const projectStage = listPipeline.find((stage) => stage.$project);
    expect(projectStage).toBeDefined();
    const projectionValues = Object.values(projectStage.$project);
    const hasExclusion = projectionValues.some((v) => v === 0);
    const hasInclusion = projectionValues.some((v) => v !== 0);
    expect(hasExclusion && hasInclusion).toBe(false);

    // Ensure $exists:false OR null/empty filter was used when backfilling disputeNumber
    expect(SupportTicket.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: ticketId,
        $or: expect.arrayContaining([
          { disputeNumber: { $exists: false } },
          { disputeNumber: null },
        ]),
      }),
      { $set: { disputeNumber: 'DSP-0001' } },
      { returnDocument: 'after' }
    );

    expect(result.cases).toHaveLength(1);
    expect(result.cases[0]).toMatchObject({
      id: String(ticketId),
      caseNumber: 'DSP-0001',
      referenceNumber: 'BH-10428',
      subject: 'Billing & payments',
      status: 'open',
      awaitingResponse: true,
      customer: expect.objectContaining({
        name: 'Ada Lovelace',
        email: 'ada@example.com',
      }),
    });
  });
});
