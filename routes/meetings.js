const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const MeetingRoom = require('../models/MeetingRoom');
const { authenticateToken } = require('../middleware/auth');
const crypto = require('crypto');
const Company = require('../models/Company');
const { notifyMeetingEvent } = require('../utils/notificationTriggers');
const { boundedLimit } = require('../utils/queryLimits');
const realtimeBus = require('../utils/realtimeBus');

// Verify user is a member of the company before operating
async function requireCompanyMember(req, res, next) {
    const companyId = req.body.companyId || req.query.companyId;
    if (!companyId) return next();
    try {
        const company = await Company.findById(companyId).select('members');
        if (!company) return res.status(404).json({ error: 'Company not found' });
        const isMember = company.members.some(m => m.user?.toString() === req.userId);
        if (!isMember) return res.status(403).json({ error: 'Access denied: not a company member' });
        next();
    } catch (err) {
        res.status(500).json({ error: 'Failed to verify company access' });
    }
}

/**
 * @swagger
 * /api/meetings:
 *   post:
 *     summary: Create a new meeting
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *                 example: Team Standup
 *               description:
 *                 type: string
 *               companyId:
 *                 type: string
 *               scheduledAt:
 *                 type: string
 *                 format: date-time
 *               duration:
 *                 type: number
 *                 example: 60
 *               participants:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       201:
 *         description: Meeting created successfully
 */
// Create meeting
router.post('/', authenticateToken, requireCompanyMember, async (req, res) => {
    try {
        const { title, description, companyId, scheduledAt, duration, participants, settings } = req.body;
        
        const roomId = crypto.randomBytes(16).toString('hex');
        
        const meeting = await MeetingRoom.create({
            title,
            description,
            company: companyId,
            host: req.userId,
            scheduledAt,
            duration: duration || 60,
            roomId,
            participants: (participants || []).map(userId => ({
                user: userId,
                status: 'invited'
            })),
            settings: settings || {}
        });
        
        await meeting.populate('host', 'fullName email profilePicture');
        await meeting.populate('participants.user', 'fullName email profilePicture');
        
        notifyMeetingEvent({
            type: 'meeting_scheduled',
            meeting,
            userIds: (meeting.participants || []).map(p => p.user?._id || p.user),
            actor: meeting.host,
            detail: `${meeting.title} — scheduled for ${meeting.scheduledAt ? new Date(meeting.scheduledAt).toLocaleString() : 'unscheduled date'}`,
        });

        realtimeBus.emitProjectUpdate?.(req.userId, { type: 'meeting:created', companyId: String(meeting.company || req.body.companyId || ''), meetingId: String(meeting._id) });

        res.json({
            success: true,
            meeting
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings:
 *   get:
 *     summary: Get all meetings for a company
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: companyId
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *       - name: status
 *         in: query
 *         schema:
 *           type: string
 *           enum: [scheduled, ongoing, completed, cancelled]
 *       - name: upcoming
 *         in: query
 *         schema:
 *           type: boolean
 *         description: Filter for upcoming meetings only
 *     responses:
 *       200:
 *         description: List of meetings
 *       401:
 *         description: Unauthorized
 */
// Get all meetings for company
router.get('/', authenticateToken, requireCompanyMember, async (req, res) => {
    try {
        const companyId = req.query.companyId != null ? String(req.query.companyId) : req.query.companyId;
        const status = req.query.status != null ? String(req.query.status) : req.query.status;
        const { upcoming } = req.query;

        // No companyId used to build `{ company: undefined }`, which Mongoose
        // strips to `{}` — an authenticated caller then received EVERY
        // tenant's meetings (hosts, participant emails, roomIds, settings).
        // Scope the list to meetings the caller hosts or attends, plus the
        // workspaces they belong to.
        let query;
        if (companyId) {
            query = { company: companyId };
        } else {
            const myCompanies = await Company.find({
                $or: [{ owner: req.userId }, { 'members.user': req.userId }],
            }).select('_id').lean();
            query = {
                $or: [
                    { host: req.userId },
                    { 'participants.user': req.userId },
                    ...(myCompanies.length
                        ? [{ company: { $in: myCompanies.map((company) => company._id) } }]
                        : []),
                ],
            };
        }
        
        if (status) {
            query.status = status;
        }
        
        if (upcoming === 'true') {
            // "Upcoming" = any meeting that has not finished yet (scheduled or ongoing).
            // Do NOT filter by scheduledAt >= now: a newly created meeting whose
            // scheduled time has already passed (e.g. timezone/clock differences
            // between the browser and the server) must still be visible so it can
            // be joined. Completed/cancelled meetings are excluded (they belong
            // to the "Past" view, which filters by status=completed).
            query.status = { $in: ['scheduled', 'ongoing'] };
        }
        
        // Bounded page size: an unbounded list lets any member pull (and
        // populate) every meeting in a busy workspace in one response.
        const limit = boundedLimit(req.query.limit, 100, 500);
        const skipRaw = Number.parseInt(req.query.skip, 10);
        const skip = Number.isFinite(skipRaw) && skipRaw > 0 ? Math.min(skipRaw, 100000) : 0;

        const meetings = await MeetingRoom.find(query)
            .populate('host', 'fullName email profilePicture')
            .populate('participants.user', 'fullName email profilePicture')
            .sort({ scheduledAt: 1 })
            .limit(limit)
            .skip(skip);
        
        res.json({
            success: true,
            meetings,
            limit,
            skip,
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}:
 *   get:
 *     summary: Get a single meeting by ID
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting details
 *       404:
 *         description: Meeting not found
 *   put:
 *     summary: Update meeting details
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               scheduledAt:
 *                 type: string
 *                 format: date-time
 *               duration:
 *                 type: integer
 *               settings:
 *                 type: object
 *     responses:
 *       200:
 *         description: Meeting updated
 *       403:
 *         description: Only host can update meeting
 *       404:
 *         description: Meeting not found
 *   delete:
 *     summary: Delete a meeting
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting deleted
 *       403:
 *         description: Only host can delete meeting
 *       404:
 *         description: Meeting not found
 */
// Signaling version — lets you instantly verify which meeting-socket code a deployed
// backend is actually running (v3 = socket-id peer identity + socket: rooms).
router.get('/socket-version', authenticateToken, async (req, res) => {
    res.json({
        success: true,
        signalingVersion: 3,
        note: 'socket-id based peer identity + socket: rooms'
    });
});

// ICE server configuration for WebRTC. STUN alone cannot cross symmetric NAT /
// CGNAT between participants on different networks — TURN must be configured on
// the server when available. Supports BOTH static credentials (TURN_URL,
// TURN_USERNAME, TURN_PASSWORD) and TURN REST API credentials (TURN_URL +
// TURN_SECRET [+ TURN_TTL]) which rotate short-lived tokens per user.
router.get('/ice-config', authenticateToken, async (req, res) => {
    const crypto = require('crypto');

    const turnUrl = process.env.TURN_URL || process.env.TURN_SERVER_URL || '';
    const iceServers = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
    ];

    if (turnUrl) {
        if (process.env.TURN_USERNAME && process.env.TURN_PASSWORD) {
            iceServers.push({
                urls: turnUrl,
                username: process.env.TURN_USERNAME,
                credential: process.env.TURN_PASSWORD,
            });
        } else if (process.env.TURN_SECRET) {
            const ttl = Math.max(60, parseInt(process.env.TURN_TTL) || 3600);
            const expiry = Math.floor(Date.now() / 1000) + ttl;
            const username = `${expiry}:${req.userId}`;
            const credential = crypto
                .createHmac('sha1', process.env.TURN_SECRET)
                .update(username)
                .digest('base64');
            iceServers.push({ urls: turnUrl, username, credential });
        } else {
            console.warn('[meetings] TURN_URL is set but TURN_USERNAME/TURN_PASSWORD or TURN_SECRET is missing — skipping TURN');
        }
    }

    res.json({ success: true, iceServers });
});

// Get single meeting
router.get('/:id', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id)
            .populate('host', 'fullName email profilePicture')
            .populate('participants.user', 'fullName email profilePicture');
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }

        const isHost = String(meeting.host?._id || meeting.host) === String(req.userId);
        const isParticipant = (meeting.participants || []).some(p => String(p.user?._id || p.user) === String(req.userId));
        if (!isHost && !isParticipant) {
            let isCompanyMember = false;
            try {
                if (meeting.company) {
                    const company = await Company.findById(String(meeting.company)).select('members owner');
                    if (company) {
                        isCompanyMember = ((company.members || []).some(m => String(m.user) === String(req.userId)) || (company.owner != null && String(company.owner) === String(req.userId)));
                    }
                }
            } catch (err) {
                isCompanyMember = false;
            }
            if (!isCompanyMember) {
                return res.status(403).json({ success: false, message: 'Access denied' });
            }
        }

        res.json({
            success: true,
            meeting
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/room/{roomId}:
 *   get:
 *     summary: Get meeting by room ID
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: roomId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting details
 *       404:
 *         description: Meeting not found
 */
// Get meeting by room ID
router.get('/room/:roomId', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findOne({ roomId: req.params.roomId })
            .populate('host', 'fullName email profilePicture')
            .populate('participants.user', 'fullName email profilePicture');
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }

        const isHost = String(meeting.host?._id || meeting.host) === String(req.userId);
        const isParticipant = (meeting.participants || []).some(p => String(p.user?._id || p.user) === String(req.userId));
        if (!isHost && !isParticipant) {
            let isCompanyMember = false;
            try {
                if (meeting.company) {
                    const company = await Company.findById(String(meeting.company)).select('members owner');
                    if (company) {
                        isCompanyMember = ((company.members || []).some(m => String(m.user) === String(req.userId)) || (company.owner != null && String(company.owner) === String(req.userId)));
                    }
                }
            } catch (err) {
                isCompanyMember = false;
            }
            if (!isCompanyMember) {
                return res.status(403).json({ success: false, message: 'Access denied' });
            }
        }

        res.json({
            success: true,
            meeting
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// Update meeting
router.put('/:id', authenticateToken, async (req, res) => {
    try {
        const { title, description, scheduledAt, duration, settings } = req.body;
        
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        if (String(meeting.host) !== req.userId) {
            return res.status(403).json({ success: false, message: 'Only host can update meeting' });
        }
        
        if (title) meeting.title = title;
        if (description) meeting.description = description;
        if (scheduledAt) meeting.scheduledAt = scheduledAt;
        if (duration) meeting.duration = duration;
        if (settings) meeting.settings = { ...meeting.settings, ...settings };
        
        await meeting.save();
        await meeting.populate('host', 'fullName email profilePicture');
        await meeting.populate('participants.user', 'fullName email profilePicture');
        
        realtimeBus.emitProjectUpdate?.(req.userId, { type: 'meeting:updated', companyId: String(meeting.company || ''), meetingId: String(meeting._id) });

        res.json({
            success: true,
            meeting
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}/join:
 *   post:
 *     summary: Join an active meeting
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Successfully joined meeting
 */
// Join meeting
router.post('/:id/join', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        const participant = meeting.participants.find(p => p.user && String(p.user) === String(req.userId));
        const isHost = String(meeting.host) === String(req.userId);

        if (participant) {
            participant.status = 'joined';
            participant.joinedAt = new Date();
        } else if (isHost) {
            // host rejoining needs no participant entry
        } else {
            let isCompanyMember = false;
            try {
                if (meeting.company) {
                    const company = await Company.findById(String(meeting.company)).select('members owner');
                    if (company) {
                        isCompanyMember = ((company.members || []).some(m => String(m.user) === String(req.userId)) || (company.owner != null && String(company.owner) === String(req.userId)));
                    }
                }
            } catch (err) {
                isCompanyMember = false;
            }
            if (!isCompanyMember) {
                return res.status(403).json({ success: false, message: 'Access denied: not invited to this meeting' });
            }
            meeting.participants.push({
                user: req.userId,
                status: 'joined',
                joinedAt: new Date()
            });
        }
        
        if (meeting.status === 'scheduled') {
            meeting.status = 'ongoing';
            meeting.startedAt = new Date();
        }
        
        await meeting.save();
        
        res.json({
            success: true,
            meeting,
            roomId: meeting.roomId
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}/leave:
 *   post:
 *     summary: Leave a meeting
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Left meeting
 *       404:
 *         description: Meeting not found
 */
// Leave meeting
router.post('/:id/leave', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        const participant = meeting.participants.find(p => p.user && p.user.toString() === req.userId);
        
        if (participant) {
            participant.status = 'left';
            participant.leftAt = new Date();
        }
        
        await meeting.save();
        
        res.json({
            success: true,
            message: 'Left meeting'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}/end:
 *   post:
 *     summary: End a meeting (host only)
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting ended
 *       403:
 *         description: Only host can end meeting
 *       404:
 *         description: Meeting not found
 */
// End meeting
router.post('/:id/end', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        if (String(meeting.host) !== req.userId) {
            return res.status(403).json({ success: false, message: 'Only host can end meeting' });
        }
        
        meeting.status = 'completed';
        meeting.endedAt = new Date();
        
        await meeting.save();
        
        res.json({
            success: true,
            message: 'Meeting ended'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}/record/start:
 *   post:
 *     summary: Start recording a meeting (host only)
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Recording started
 *       403:
 *         description: Only host can start recording
 *       404:
 *         description: Meeting not found
 */
// Start recording
router.post('/:id/record/start', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        if (String(meeting.host) !== req.userId) {
            return res.status(403).json({ success: false, message: 'Only host can start recording' });
        }
        
        meeting.recording = {
            startedAt: new Date()
        };
        
        await meeting.save();
        
        res.json({
            success: true,
            message: 'Recording started'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/meetings/{id}/record/stop:
 *   post:
 *     summary: Stop recording a meeting (host only)
 *     tags:
 *       - Meetings
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               url:
 *                 type: string
 *               size:
 *                 type: integer
 *     responses:
 *       200:
 *         description: Recording stopped
 *       403:
 *         description: Only host can stop recording
 *       404:
 *         description: Meeting not found
 */
// Stop recording
router.post('/:id/record/stop', authenticateToken, async (req, res) => {
    try {
        const { url, size } = req.body;
        
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        if (String(meeting.host) !== req.userId) {
            return res.status(403).json({ success: false, message: 'Only host can stop recording' });
        }
        if (!meeting.recording || !meeting.recording.startedAt) {
            return res.status(409).json({ success: false, message: 'No active recording' });
        }
        
        meeting.recording.endedAt = new Date();
        meeting.recording.url = url;
        meeting.recording.size = size;
        
        await meeting.save();
        
        res.json({
            success: true,
            message: 'Recording stopped',
            recording: meeting.recording
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// Delete meeting
router.delete('/:id', authenticateToken, async (req, res) => {
    try {
        const meeting = await MeetingRoom.findById(req.params.id);
        
        if (!meeting) {
            return res.status(404).json({ success: false, message: 'Meeting not found' });
        }
        
        if (String(meeting.host) !== req.userId) {
            return res.status(403).json({ success: false, message: 'Only host can delete meeting' });
        }
        
        await meeting.deleteOne();
        
        res.json({
            success: true,
            message: 'Meeting deleted'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

module.exports = router;
