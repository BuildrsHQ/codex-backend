const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const realtimeBus = require('../utils/realtimeBus');
const {
    saveProfilePicture,
    deleteProfilePicture,
} = require('../utils/profilePictureStorage');

// Keep the upload in memory so storage can be either Cloudflare R2 (when
// configured) or the local uploads directory for tests/development.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024 // 5MB limit
    },
    fileFilter: (req, file, cb) => {
        const allowedExts = ['.jpeg', '.jpg', '.png', '.gif', '.webp'];
        const ext = path.extname(file.originalname).toLowerCase();
        const isExtAllowed = allowedExts.includes(ext);
        const isMimeAllowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.mimetype);
        
        // Require BOTH extension AND mime to pass — prevents .exe with image/png MIME.
        if (isExtAllowed && isMimeAllowed) {
            return cb(null, true);
        }
        cb(new Error('Only image files are allowed (jpg, png, gif, webp)'));
    }
});

/**
 * @swagger
 * /api/profile/picture:
 *   post:
 *     summary: Upload user profile picture
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               profilePicture:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Profile picture uploaded successfully
 */
// Upload profile picture
router.post('/picture', authenticateToken, upload.single('profilePicture'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }
        
        const user = await User.findById(req.userId);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        
        const previousPicture = user.profilePicture;
        const stored = await saveProfilePicture(req.file, req.userId);
        user.profilePicture = stored.url;
        await user.save();
        if (previousPicture) {
            try {
                await deleteProfilePicture(previousPicture);
            } catch (cleanupError) {
                console.error('Profile picture cleanup failed:', cleanupError.message);
            }
        }
        
        realtimeBus.emitProfileUpdate(user._id.toString(), {
            profilePicture: user.profilePicture
        });
        
        res.json({
            success: true,
            profilePicture: user.profilePicture,
            message: 'Profile picture updated successfully'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/profile:
 *   put:
 *     summary: Update user profile
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fullName:
 *                 type: string
 *               bio:
 *                 type: string
 *               title:
 *                 type: string
 *               phone:
 *                 type: string
 *               location:
 *                 type: string
 *               website:
 *                 type: string
 *               socialLinks:
 *                 type: object
 *               skills:
 *                 type: array
 *                 items:
 *                   type: string
 *               timezone:
 *                 type: string
 *               language:
 *                 type: string
 *               status:
 *                 type: string
 *     responses:
 *       200:
 *         description: Profile updated successfully
 *       401:
 *         description: Unauthorized
 */
// Update profile
router.put('/', authenticateToken, async (req, res) => {
    try {
        const { fullName, bio, title, phone, location, website, socialLinks, skills, timezone, language, status } = req.body;
        
        const user = await User.findById(req.userId);
        
        if (fullName) user.fullName = fullName;
        if (bio !== undefined) user.bio = bio;
        if (title !== undefined) user.title = title;
        if (phone !== undefined) user.phone = phone;
        if (location !== undefined) user.location = location;
        if (website !== undefined) user.website = website;
        if (socialLinks) user.socialLinks = socialLinks;
        if (skills) user.skills = skills;
        if (timezone) user.timezone = timezone;
        if (language) user.language = language;
        if (status) user.status = status;
        
        await user.save();
        
        const profileData = {
            fullName: user.fullName,
            profilePicture: user.profilePicture,
            email: user.email,
            bio: user.bio,
            title: user.title,
            phone: user.phone,
            location: user.location,
            website: user.website,
            socialLinks: user.socialLinks,
            skills: user.skills,
            timezone: user.timezone,
            language: user.language,
            status: user.status,
            onboardingCompleted: user.onboardingCompleted
        };
        
        realtimeBus.emitProfileUpdate(user._id.toString(), profileData);
        
        res.json({
            success: true,
            user: {
                id: user._id,
                fullName: user.fullName,
                email: user.email,
                profilePicture: user.profilePicture,
                bio: user.bio,
                title: user.title,
                phone: user.phone,
                location: user.location,
                website: user.website,
                socialLinks: user.socialLinks,
                skills: user.skills,
                timezone: user.timezone,
                language: user.language,
                status: user.status,
                onboardingCompleted: user.onboardingCompleted
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/profile/{userId}:
 *   get:
 *     summary: Get user profile information
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: userId
 *         in: path
 *         schema:
 *           type: string
 *         description: User ID (optional, defaults to current user)
 *     responses:
 *       200:
 *         description: User profile data
 *       404:
 *         description: User not found
 */
/**
 * @swagger
 * /api/profile/export:
 *   get:
 *     summary: Export the caller's own data (portability, decision 3.10)
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Per-user JSON dump (secrets and other users' PII excluded)
 */
router.get('/export', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId;
        const Subscription = require('../models/Subscription');
        const Company = require('../models/Company');
        const LocalProject = require('../models/LocalProject');
        const TeamProject = require('../models/TeamProject');
        const LocalTask = require('../models/LocalTask');
        const CodeFile = require('../models/CodeFile');
        const Message = require('../models/Message');
        const SupportTicket = require('../models/SupportTicket');

        const [user, subscription, companies, localProjects, teamProjects, tasks, files, messages, tickets] =
            await Promise.all([
                User.findById(userId).select('-password -__v').lean(),
                Subscription.findOne({ userId }).select('-paymentId -__v').lean(),
                Company.find({ $or: [{ owner: userId }, { 'members.user': userId }] })
                    .select('_id name owner members.user members.role')
                    .lean(),
                LocalProject.find({ userId }).lean(),
                TeamProject.find({ owner: userId }).lean(),
                LocalTask.find({ userId }).lean(),
                CodeFile.find({ createdBy: userId }).select('-versions -__v').lean(),
                Message.find({ sender: userId }).lean(),
                SupportTicket.find({ userId }).lean(),
            ]);

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        // Other members' identities stay out of the dump: only id/name + the
        // caller's own role per company.
        const safeCompanies = (companies || []).map((c) => ({
            _id: c._id,
            name: c.name,
            owner: c.owner,
            myRole: (c.members || []).find(
                (m) => String(m.user?._id || m.user) === String(userId)
            )?.role || null,
        }));

        res.json({
            success: true,
            exportedAt: new Date().toISOString(),
            user,
            subscription,
            companies: safeCompanies,
            projects: { local: localProjects || [], team: teamProjects || [] },
            tasks: tasks || [],
            files: files || [],
            messages: messages || [],
            supportTickets: tickets || [],
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// Get profile
router.get('/:userId?', authenticateToken, async (req, res) => {
    try {
        const userId = req.params.userId || req.userId;
        const isSelf = String(userId) === String(req.userId);
        
        const user = await User.findById(userId)
            .select('-password -otp -otpExpires')
            .populate('subscription');
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const raw = typeof user.toObject === 'function' ? user.toObject() : { ...user };

        // Other users see a public profile only. The raw doc (and the fully
        // populated subscription) carries payment customer ids, the encrypted
        // card authorization token, subscription metadata, provider customer
        // ids, onboarding invite emails and phone — none of which a peer
        // profile endpoint should disclose. Even self never receives its own
        // reusable payment token back over this endpoint.
        if (!isSelf) {
            return res.json({
                success: true,
                user: {
                    _id: raw._id,
                    fullName: raw.fullName,
                    profilePicture: raw.profilePicture,
                    bio: raw.bio,
                    title: raw.title,
                    location: raw.location,
                    website: raw.website,
                    socialLinks: raw.socialLinks,
                    skills: raw.skills,
                    status: raw.status,
                    customStatus: raw.customStatus,
                    createdAt: raw.createdAt,
                },
            });
        }

        if (raw.subscription && typeof raw.subscription === 'object') {
            delete raw.subscription.paymentId;
            delete raw.subscription.customerId;
            delete raw.subscription.metadata;
        }
        delete raw.password;
        delete raw.otp;
        delete raw.otpExpires;
        delete raw.paystackCustomerId;
        delete raw.flutterwaveCustomerId;
        
        res.json({
            success: true,
            user: raw
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/profile/status:
 *   put:
 *     summary: Update user status
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *               customStatus:
 *                 type: string
 *     responses:
 *       200:
 *         description: Status updated successfully
 *       401:
 *         description: Unauthorized
 */
// Update status
router.put('/status', authenticateToken, async (req, res) => {
    try {
        const { status, customStatus } = req.body;
        
        const user = await User.findById(req.userId);
        
        if (status) user.status = status;
        if (customStatus !== undefined) user.customStatus = customStatus;
        
        await user.save();
        
        res.json({
            success: true,
            status: user.status,
            customStatus: user.customStatus
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/profile/picture:
 *   delete:
 *     summary: Delete profile picture
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile picture deleted
 *       401:
 *         description: Unauthorized
 */
// Delete profile picture
router.delete('/picture', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        
        if (user.profilePicture) {
            try {
                await deleteProfilePicture(user.profilePicture);
            } catch (cleanupError) {
                console.error('Profile picture cleanup failed:', cleanupError.message);
            }
        }
        
        user.profilePicture = null;
        await user.save();
        
        res.json({
            success: true,
            message: 'Profile picture deleted'
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

module.exports = router;
