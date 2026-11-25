const mongoose = require('mongoose');
const { encryptSecret, decryptSecret } = require('../utils/secretCrypto');

// Bring-Your-Own-Model configuration.
//
// One row per user. The API key is the only secret: it must be replayable to the
// provider, so it is ENCRYPTED at rest (AES-256-GCM, utils/secretCrypto) rather
// than hashed — a hash could never be sent to OpenAI/Anthropic/OpenRouter.
// `select: false` keeps it out of ordinary queries and toJSON never serialises
// it, so a route cannot leak it by accident.
const API_KEY_PROVIDERS = ['openai', 'anthropic', 'openrouter'];

const byomConfigSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            unique: true,
            index: true,
        },
        mode: {
            type: String,
            enum: ['api_key', 'ollama'],
            required: true,
        },
        provider: {
            type: String,
            default: null,
        },
        apiKey: {
            type: String,
            set: encryptSecret,
            get: decryptSecret,
            select: false,
        },
        // Ollama base URL. Not a secret — stored as-is (normalised origin).
        baseUrl: {
            type: String,
            default: null,
        },
        model: {
            type: String,
            default: null,
        },
        lastValidatedAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

// Defence in depth: even if a caller forgets to project the field out, the key
// never reaches JSON.
byomConfigSchema.set('toJSON', {
    getters: false,
    transform: (_doc, ret) => {
        delete ret.apiKey;
        return ret;
    },
});

// findOneAndUpdate / updateOne bypass document setters, so encrypt any apiKey
// that arrives through an update as well (same pattern as Integration tokens).
function encryptKeyInUpdate() {
    const update = this.getUpdate();
    if (!update) return;
    for (const section of [update, update.$set, update.$setOnInsert]) {
        if (section && typeof section.apiKey === 'string') {
            section.apiKey = encryptSecret(section.apiKey);
        }
    }
}

byomConfigSchema.pre('findOneAndUpdate', function (next) {
    encryptKeyInUpdate.call(this);
    next();
});
byomConfigSchema.pre('updateOne', function (next) {
    encryptKeyInUpdate.call(this);
    next();
});

const ByomConfig = mongoose.model('ByomConfig', byomConfigSchema);

module.exports = ByomConfig;
module.exports.API_KEY_PROVIDERS = API_KEY_PROVIDERS;
