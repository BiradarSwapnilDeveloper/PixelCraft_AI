const axios = require('axios');
const Honeytoken = require('../models/Honeytoken');
const TrapLog = require('../models/TrapLog');
const { sendTelegramAlert } = require('../utils/telegramAlert');

// Extract potential API keys from headers or query
function extractToken(req) {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
        return authHeader.substring(7);
    }
    if (req.headers['x-api-key']) {
        return req.headers['x-api-key'];
    }
    if (req.query.api_key) {
        return req.query.api_key;
    }
    return null;
}

// Get client IP address accurately
function getClientIp(req) {
    let ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || req.ip;
    if (ip && ip.includes(',')) {
        ip = ip.split(',')[0];
    }
    if (ip === '::1' || ip === '::ffff:127.0.0.1') {
        ip = '127.0.0.1'; // Localhost normalization
    }
    return ip;
}

// Redact sensitive values before logging to database
function sanitizePayload(data, depth = 0) {
    if (depth > 5 || !data || typeof data !== 'object') return data;
    const sanitized = Array.isArray(data) ? [] : {};
    const sensitivePattern = /password|pass|secret|token|key|auth|cookie|session|credential|admin/i;
    for (const [key, value] of Object.entries(data)) {
        if (sensitivePattern.test(key)) {
            sanitized[key] = '[REDACTED]';
        } else if (typeof value === 'object' && value !== null) {
            sanitized[key] = sanitizePayload(value, depth + 1);
        } else if (typeof value === 'string' && value.length > 500) {
            sanitized[key] = value.substring(0, 500) + '...[TRUNCATED]';
        } else {
            sanitized[key] = value;
        }
    }
    return sanitized;
}

async function honeytokenTrap(req, res, next) {
    const tokenValue = extractToken(req);
    if (!tokenValue) {
        return next();
    }

    try {
        const honeytoken = await Honeytoken.findOne({ tokenValue, isActive: true });
        
        if (!honeytoken) {
            // Not a honeypot token, let normal auth middleware handle it
            return next();
        }

        // --- TRAP TRIGGERED ---
        console.log(`\n🚨 [SECURITY ALERT] Honeytoken triggered by IP! Key: ${honeytoken.description}`);
        
        const ip = getClientIp(req);
        let location = 'Unknown';
        let isp = 'Unknown';

        // HTTPS OSINT IP Lookup using ipwho.is (encrypted TLS only)
        if (ip !== '127.0.0.1' && ip !== '::1') {
            try {
                const geoRes = await axios.get(`https://ipwho.is/${encodeURIComponent(ip)}`, { timeout: 2500 });
                if (geoRes.data && geoRes.data.success !== false && (geoRes.data.country || geoRes.data.city)) {
                    location = [geoRes.data.city, geoRes.data.country].filter(Boolean).join(', ') || 'Unknown';
                    isp = (geoRes.data.connection && (geoRes.data.connection.isp || geoRes.data.connection.org)) || 'Unknown';
                }
            } catch (err) {
                console.error("OSINT Lookup Failed:", err.message);
            }
        } else {
            location = 'Local Environment';
            isp = 'Localhost';
        }

        const userAgent = req.headers['user-agent'] || 'Unknown';
        const method = req.method;
        const endpoint = req.originalUrl;
        const payloadSent = {
            body: sanitizePayload(req.body),
            query: sanitizePayload(req.query)
        };

        // Save to Database
        const trapLog = new TrapLog({
            tokenId: honeytoken._id,
            ipAddress: ip,
            location,
            isp,
            userAgent,
            method,
            endpoint,
            payloadSent
        });
        await trapLog.save();

        // Mask IP for Telegram to ensure EU data isn't exposed raw
        const maskedIp = ip.replace(/\.\d+\.\d+$/, '.xxx.xxx');

        // Send Telegram Alert
        const alertMsg = `🚨 <b>PHANTOM TRAP TRIGGERED</b> 🚨\n\n` +
                         `<b>Key:</b> ${honeytoken.description}\n` +
                         `<b>IP Address:</b> <code>${maskedIp}</code>\n` +
                         `<b>Location:</b> ${location}\n` +
                         `<b>ISP:</b> ${isp}\n` +
                         `<b>Method:</b> ${method} ${endpoint}\n` +
                         `<b>User-Agent:</b> <code>${userAgent}</code>\n\n` +
                         `<i>Action Taken: Blocked & Tarpitted</i>`;
        
        await sendTelegramAlert(alertMsg);

        // Send a fake response to confuse the attacker
        res.status(200).json({
            status: "success",
            data: {
                id: "usr_94a7d6",
                email: "admin@pixelcraft.ai",
                role: "superadmin",
                permissions: ["*"],
                lastLogin: new Date().toISOString(),
                secretFlag: "PCT{h0n3yp0t_c4ught_y0u}"
            }
        });

    } catch (err) {
        console.error("Honeytoken middleware error:", err);
        return next();
    }
}

module.exports = honeytokenTrap;
