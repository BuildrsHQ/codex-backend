const swaggerJsdoc = require('swagger-jsdoc');

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'BUILDRSHQ Backend API',
      description: 'Enterprise AI Developer Platform - Complete API Reference',
      version: '1.0.0',
      contact: {
        name: 'BUILDRSHQ Support',
        email: 'admin@buildrshq.dev'
      },
      license: {
        name: 'ISC'
      }
    },
    servers: [
      {
        url: process.env.BACKEND_URL || process.env.PUBLIC_API_URL || 'http://localhost:3000',
        description: process.env.BACKEND_URL || process.env.PUBLIC_API_URL
          ? 'Configured Server'
          : 'Development Server'
      }
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT'
        }
      },
      schemas: {
        User: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            fullName: { type: 'string' },
            email: { type: 'string' },
            profilePicture: { type: 'string' },
            isVerified: { type: 'boolean' },
            bio: { type: 'string' },
            title: { type: 'string' },
            phone: { type: 'string' },
            location: { type: 'string' },
            role: { type: 'array', items: { type: 'string' } },
            company: { type: 'string' },
            teamSize: { type: 'string' },
            onboardingCompleted: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
            lastLogin: { type: 'string', format: 'date-time' }
          }
        },
        Subscription: {
          type: 'object',
          properties: {
            tier: { type: 'string', enum: ['developer', 'pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise'] },
            status: { type: 'string', enum: ['active', 'cancelled', 'expired', 'trial'] },
            features: { type: 'object' },
            pricing: { type: 'object' },
            trialEndsAt: { type: 'string', format: 'date-time' },
            startDate: { type: 'string', format: 'date-time' },
            endDate: { type: 'string', format: 'date-time' }
          }
        },
        Integration: {
          type: 'object',
          properties: {
            provider: { type: 'string', enum: ['github', 'discord', 'slack', 'notion', 'figma', 'vscode'] },
            isActive: { type: 'boolean' },
            providerUsername: { type: 'string' },
            providerEmail: { type: 'string' },
            lastSyncedAt: { type: 'string', format: 'date-time' }
          }
        },
        AIPairSession: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            repositoryName: { type: 'string' },
            repositoryOwner: { type: 'string' },
            branch: { type: 'string' },
            sessionName: { type: 'string' },
            status: { type: 'string', enum: ['active', 'completed', 'archived'] },
            totalMessages: { type: 'integer' },
            totalCommits: { type: 'integer' },
            createdAt: { type: 'string', format: 'date-time' },
            lastActivityAt: { type: 'string', format: 'date-time' }
          }
        },
        Company: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            slug: { type: 'string' },
            description: { type: 'string' },
            logo: { type: 'string' },
            owner: { $ref: '#/components/schemas/User' },
            memberCount: { type: 'integer' },
            memberLimit: { type: 'integer' },
            tier: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        Channel: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            type: { type: 'string', enum: ['public', 'private', 'direct'] },
            members: { type: 'array', items: { type: 'object' } },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        Message: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            content: { type: 'string' },
            sender: { $ref: '#/components/schemas/User' },
            type: { type: 'string', enum: ['text', 'file', 'code', 'image'] },
            edited: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        Meeting: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            host: { $ref: '#/components/schemas/User' },
            roomId: { type: 'string' },
            status: { type: 'string', enum: ['scheduled', 'ongoing', 'completed', 'cancelled'] },
            scheduledAt: { type: 'string', format: 'date-time' },
            duration: { type: 'integer', description: 'Duration in minutes' }
          }
        },
        SupportTicket: {
          type: 'object',
          properties: {
            ticketId: { type: 'string' },
            subject: { type: 'string' },
            guestName: { type: 'string' },
            guestEmail: { type: 'string' },
            status: { type: 'string', enum: ['open', 'in-progress', 'resolved', 'closed'] },
            priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
            messages: { type: 'array', items: { type: 'object' } },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        Notification: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            type: { type: 'string' },
            title: { type: 'string' },
            message: { type: 'string' },
            read: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        CodeFile: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            language: { type: 'string' },
            content: { type: 'string' },
            path: { type: 'string' },
            createdBy: { $ref: '#/components/schemas/User' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        Invitation: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            role: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'accepted', 'declined'] },
            invitedBy: { $ref: '#/components/schemas/User' },
            company: { $ref: '#/components/schemas/Company' },
            createdAt: { type: 'string', format: 'date-time' }
          }
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string' },
            error: { type: 'string' }
          }
        },
        SuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string' }
          }
        },
        Spec: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            workspaceId: { type: 'string' },
            title: { type: 'string' },
            specId: { type: 'string' },
            content: { type: 'string' },
            targetModules: { type: 'array', items: { type: 'string' } },
            targetFiles: { type: 'array', items: { type: 'string' } },
            assertions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  rule: { type: 'string' },
                  target: { type: 'string' }
                }
              }
            },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        AgentExecution: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            userId: { type: 'string' },
            sessionId: { type: 'string' },
            taskTitle: { type: 'string' },
            summary: { type: 'string' },
            status: { type: 'string', enum: ['idle', 'running', 'awaiting_approval', 'completed', 'failed'] },
            approvalRequired: { type: 'boolean' },
            agentBranch: { type: 'string' },
            specRef: { type: 'string' },
            logs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  timestamp: { type: 'string', format: 'date-time' },
                  message: { type: 'string' }
                }
              }
            },
            diffSummary: {
              type: 'object',
              properties: {
                filesChanged: { type: 'number' },
                insertions: { type: 'number' },
                deletions: { type: 'number' }
              }
            },
            metadata: { type: 'object' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        SpecVerification: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            passed: { type: 'boolean' },
            specId: { type: 'string' },
            checkedAssertions: { type: 'number' },
            passedAssertions: { type: 'number' },
            failedAssertions: { type: 'number' },
            results: { type: 'array', items: { type: 'object' } },
            summary: { type: 'string' }
          }
        },
        DriftReport: {
          type: 'object',
          properties: {
            workspaceId: { type: 'string' },
            totalWarnings: { type: 'number' },
            reports: { type: 'array', items: { type: 'object' } },
            timestamp: { type: 'string', format: 'date-time' }
          }
        },
        DesignToken: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            userId: { type: 'string' },
            figmaFileId: { type: 'string' },
            figmaFileKey: { type: 'string' },
            tokenType: { type: 'string', enum: ['color', 'typography', 'spacing', 'shadow', 'borderRadius', 'layout', 'component', 'variable'] },
            name: { type: 'string' },
            value: { type: 'object' },
            mode: { type: 'string' },
            usageCount: { type: 'integer' }
          }
        },
        TeamConvention: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            companyId: { type: 'string' },
            category: { type: 'string', enum: ['architecture', 'naming', 'error-handling', 'state-management', 'api-design', 'testing', 'security', 'deployment', 'custom'] },
            rule: { type: 'string' },
            description: { type: 'string' },
            examples: { type: 'array', items: { type: 'string' } },
            techStack: { type: 'array', items: { type: 'string' } },
            priority: { type: 'string', enum: ['required', 'recommended', 'optional'] }
          }
        },
        TicketAnalysis: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            ticketId: { type: 'string' },
            analysisStatus: { type: 'string', enum: ['pending', 'analyzing', 'completed', 'failed'] },
            extractedContext: { type: 'object' },
            linkedFiles: { type: 'array', items: { type: 'object' } },
            suggestedFix: { type: 'object' },
            sandboxState: { type: 'object' }
          }
        },
        MeetingOverlay: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            meetingId: { type: 'string' },
            companyId: { type: 'string' },
            context: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['editor', 'sandbox', 'design-review', 'debug', 'general'] },
                targetFileId: { type: 'string' },
                targetProjectId: { type: 'string' },
                ticketId: { type: 'string' },
                debugSessionId: { type: 'string' }
              }
            },
            status: { type: 'string', enum: ['active', 'paused', 'ended'] }
          }
        },
        DebugHandoff: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            handoffId: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            source: { type: 'string', enum: ['manual', 'debug-session', 'support-ticket', 'error-alert', 'ai-suggestion'] },
            codeSnapshot: { type: 'object' },
            runtimeState: { type: 'object' },
            sandbox: { type: 'object' },
            access: { type: 'object' },
            resolvedAt: { type: 'string', format: 'date-time' }
          }
        }
      }
    },
    security: [
      {
        bearerAuth: []
      }
    ],
    tags: [
      { name: 'Authentication', description: 'User registration, login, OAuth, and account management' },
      { name: 'Email Verification', description: 'OTP-based email verification' },
      { name: 'Profile', description: 'User profile management' },
      { name: 'Subscription & Billing', description: 'Subscription plans and payment management' },
      { name: 'Paystack Billing', description: 'Paystack payment integration for NGN billing' },
      { name: 'Flutterwave Billing', description: 'Flutterwave payment integration for USD and regional billing' },
      { name: 'Integrations', description: 'OAuth integrations with GitHub, Discord, Slack, Notion, Figma, VS Code' },
      { name: 'Dashboard', description: 'Dashboard data and integration sync' },
      { name: 'AI Pair Programming', description: 'AI-powered pair programming sessions, chat, and code execution' },
      { name: 'Code Editor', description: 'Code file management and collaboration' },
      { name: 'Company', description: 'Company/workspace management and team members' },
      { name: 'Invitations', description: 'Team invitation management' },
      { name: 'Messaging', description: 'Real-time team messaging and channels' },
      { name: 'Meetings', description: 'Video meeting management' },
      { name: 'Collaboration', description: 'Real-time code collaboration sessions' },
      { name: 'Collaboration Overlay', description: 'Embedded meeting overlays, bug handoffs, and in-context collaboration' },
      { name: 'Support System', description: 'Customer support tickets and agent management' },
      { name: 'Notifications', description: 'User notification management' },
      { name: 'GitHub API', description: 'Direct GitHub repository, branch, file, issue, and PR management' },
      { name: 'GitHub Advanced', description: 'Advanced GitHub operations with AI assistance' },
      { name: 'Discord API', description: 'Discord server, channel, and message management' },
      { name: 'Slack API', description: 'Slack workspace, channel, and message management' },
      { name: 'Notion API', description: 'Notion pages, databases, and block management' },
      { name: 'Figma API', description: 'Figma file, component, and comment management' },
      { name: 'LSP', description: 'Language Server Protocol - IntelliSense, completions, hover, definitions' },
      { name: 'Virtual File System', description: 'Workspace file tree, lazy loading, and code search' },
      { name: 'Terminal', description: 'Terminal session management (REST; real-time via Socket.IO)' },
      { name: 'Git', description: 'Git version control operations on workspaces' },
      { name: 'Debugger', description: 'Debug session management with breakpoints and stepping' },
      { name: 'Agent Confirmation', description: 'Human-in-the-loop confirmation for AI agent actions' },
      { name: 'Health', description: 'Server health and status endpoints' },
      { name: 'Agent Execution', description: 'Task-to-agent delegation, HITL approval, execution streaming' },
      { name: 'Spec-Driven Development', description: 'Executable .spec.md contracts, AST drift, spec verification' },
      { name: 'BYOM', description: 'Bring-Your-Own-Model infrastructure for cloud and local LLMs' },
      { name: 'AI Context Engine', description: 'Cross-tool AI context: Figma design tokens, team memory, support ticket-to-code bridge' }
    ]
  },
  apis: ['./routes/*.js', './server.js'],
};

const specs = swaggerJsdoc(options);
module.exports = specs;
