// Helper script to inspect a user's tool usage & telemetry history from MongoDB Atlas (Table Format + GeoIP)
const dns = require('dns');
try {
  dns.setDefaultResultOrder('ipv4first');
  dns.setServers(['8.8.8.8', '8.8.4.4']); // Bypass ISP SRV DNS block
} catch (e) {}

require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const ToolTelemetryEvent = require('../models/ToolTelemetryEvent');
const { resolveIpGeo } = require('../utils/telemetryStore');

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fmtDate(d) {
  return d ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '-';
}

async function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const queryArg = (args.find(a => a !== '--json') || '').trim();

  if (!queryArg) {
    console.log('Usage: node scripts/user_tools.js <email_or_name_or_id> [--json]');
    console.log('Example: node scripts/user_tools.js forbusinessuse205@gmail.com');
    process.exit(1);
  }

  if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI is missing in .env');
    process.exit(1);
  }

  try {
    process.stdout.write('Connecting to MongoDB Atlas...\r');
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
    const dbName = mongoose.connection.db.databaseName;
    console.log(`Connected to Database: ${dbName} (MongoDB Atlas)\n`);

    const re = new RegExp(escapeRegex(queryArg), 'i');
    const orConds = [{ email: re }, { name: re }, { googleId: queryArg }];
    if (mongoose.Types.ObjectId.isValid(queryArg)) {
      orConds.push({ _id: queryArg });
    }

    const user = await User.findOne({ $or: orConds }).lean();
    if (!user) {
      console.log(`❌ No user found matching "${queryArg}".`);
      await mongoose.disconnect();
      process.exit(0);
    }

    const history = Array.isArray(user.toolUsageHistory) ? user.toolUsageHistory : [];
    const byTool = {};
    for (const item of history) {
      const key = item.toolName || item.toolId || 'Unknown';
      if (!byTool[key]) byTool[key] = { count: 0, totalDurationSec: 0, lastUsedAt: null };
      byTool[key].count++;
      byTool[key].totalDurationSec += Number(item.durationSeconds || 0);
      if (!byTool[key].lastUsedAt || new Date(item.usedAt) > new Date(byTool[key].lastUsedAt)) {
        byTool[key].lastUsedAt = item.usedAt;
      }
    }

    const sortedSummary = Object.entries(byTool)
      .sort((a, b) => b[1].count - a[1].count)
      .map(([tool, stats]) => ({ tool, ...stats }));

    const telemetry = await ToolTelemetryEvent.find({ userId: user._id })
      .sort({ timestamp: -1 })
      .limit(15)
      .lean();

    const liveGeo = user.lastIp ? await resolveIpGeo(user.lastIp).catch(() => null) : null;
    const locLabel = liveGeo && liveGeo.label ? liveGeo.label : [user.city, user.region, user.country].filter(Boolean).join(', ');

    if (jsonMode) {
      console.log(JSON.stringify({
        email: user.email,
        name: user.name,
        location: locLabel,
        toolsUsedCount: user.toolsUsedCount || 0,
        historyEntries: history.length,
        totalTimeSpentSeconds: user.totalTimeSpentSeconds || 0,
        breakdown: sortedSummary,
        latestHistory: history.slice(-10).reverse(),
        telemetry
      }, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    }

    console.log(`🛠️ === TOOL USAGE SUMMARY: ${user.email} (${user.name}) ===`);
    console.table([{
      Email: user.email,
      Name: user.name,
      Location: locLabel || '-',
      ToolsUsedCount: user.toolsUsedCount || 0,
      HistoryEntries: history.length,
      TotalTimeSec: user.totalTimeSpentSeconds || 0,
      TelemetryEvents: telemetry.length
    }]);

    console.log('📊 Breakdown by Tool:');
    console.table(sortedSummary.map(s => ({
      Tool: s.tool,
      Uses: s.count,
      DurationSec: s.totalDurationSec,
      LastUsed: fmtDate(s.lastUsedAt)
    })));

    console.log('🕒 Latest 10 Tool History Entries:');
    const latestHistoryRows = await Promise.all(history.slice(-10).reverse().map(async h => {
      let loc = '-';
      if (h.ipAddress) {
        const g = await resolveIpGeo(h.ipAddress).catch(() => null);
        if (g && g.label) loc = g.label;
      }
      return {
        UsedAt: fmtDate(h.usedAt),
        Tool: h.toolName || h.toolId || '-',
        DurationSec: h.durationSeconds || 0,
        Device: `${h.deviceType || '-'} / ${h.browser || '-'} / ${h.os || '-'}`,
        IP: h.ipAddress || '-',
        Location: loc
      };
    }));
    console.table(latestHistoryRows);

    if (telemetry.length) {
      console.log(`📡 Latest ToolTelemetryEvents (${telemetry.length}):`);
      const telemetryRows = await Promise.all(telemetry.map(async t => {
        let g = t.geo || {};
        if (t.ipAddress && !t.ipMasked && (!g.city || !g.region)) {
          const resolved = await resolveIpGeo(t.ipAddress).catch(() => null);
          if (resolved) g = resolved;
        }
        return {
          Timestamp: fmtDate(t.timestamp),
          Tool: t.toolName || t.toolId,
          Event: t.eventType,
          ActiveSec: t.activeDeltaSeconds || 0,
          City: g.city || '-',
          State: g.region || '-',
          Country: g.country || '-',
          IP: t.ipAddress || '-'
        };
      }));
      console.table(telemetryRows);
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('\n❌ MongoDB Error:', err.message);
    process.exit(1);
  }
}

main();
