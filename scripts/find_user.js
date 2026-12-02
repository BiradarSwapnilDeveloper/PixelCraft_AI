// Helper script to find user profile & related records from MongoDB Atlas (Table Format)
const dns = require('dns');
try {
  dns.setDefaultResultOrder('ipv4first');
  dns.setServers(['8.8.8.8', '8.8.4.4']); // Bypass ISP SRV DNS block
} catch (e) {}

require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const ContactMessage = require('../models/ContactMessage');
const ToolTelemetryEvent = require('../models/ToolTelemetryEvent');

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

  if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI is missing in .env');
    process.exit(1);
  }

  try {
    process.stdout.write('Connecting to MongoDB Atlas...\r');
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
    const dbName = mongoose.connection.db.databaseName;
    console.log(`Connected to Database: ${dbName} (MongoDB Atlas)\n`);

    if (!queryArg) {
      const total = await User.countDocuments();
      const latest = await User.find({}, {
        name: 1,
        email: 1,
        lastLogin: 1,
        loginCount: 1,
        toolsUsedCount: 1,
        isBanned: 1
      }).sort({ lastLogin: -1 }).limit(15).lean();

      console.log(`👥 === LATEST USERS (${latest.length} of ${total}) ===`);
      if (jsonMode) {
        console.log(JSON.stringify(latest, null, 2));
      } else {
        console.table(latest.map(u => ({
          Email: u.email || '(no email)',
          Name: u.name || 'Unknown',
          Logins: u.loginCount || 0,
          ToolsUsed: u.toolsUsedCount || 0,
          Banned: Boolean(u.isBanned),
          LastLogin: fmtDate(u.lastLogin)
        })));
      }
      console.log('💡 Usage: node scripts/find_user.js <email_or_name_or_id> [--json]');
      console.log('   Example: node scripts/find_user.js forbusinessuse205@gmail.com\n');
    } else {
      const re = new RegExp(escapeRegex(queryArg), 'i');
      const orConds = [{ email: re }, { name: re }, { googleId: queryArg }];
      if (mongoose.Types.ObjectId.isValid(queryArg)) {
        orConds.push({ _id: queryArg });
      }

      const users = await User.find({ $or: orConds }).lean();
      if (!users.length) {
        console.log(`❌ No user found matching "${queryArg}".`);
      } else {
        for (const u of users) {
          const emailRe = u.email ? new RegExp('^' + escapeRegex(u.email) + '$', 'i') : null;
          const contactMsgs = emailRe
            ? await ContactMessage.find({ email: emailRe }).sort({ createdAt: -1 }).limit(5).lean()
            : [];
          const telemetryCount = await ToolTelemetryEvent.countDocuments({ userId: u._id });

          if (jsonMode) {
            console.log(JSON.stringify({
              ...u,
              telemetryEventsCount: telemetryCount,
              contactMessagesCount: contactMsgs.length,
              recentContactMessages: contactMsgs
            }, null, 2));
            continue;
          }

          const dev = u.lastDeviceSummary || {};
          console.log(`👤 === USER PROFILE: ${u.email} ===`);
          console.table([
            { Field: '_id', Value: String(u._id) },
            { Field: 'googleId', Value: u.googleId || '-' },
            { Field: 'Name', Value: u.name || '-' },
            { Field: 'Email', Value: u.email || '-' },
            { Field: 'Created At', Value: fmtDate(u.createdAt) },
            { Field: 'Last Login', Value: fmtDate(u.lastLogin) },
            { Field: 'Last Logout', Value: fmtDate(u.lastLogout) },
            { Field: 'Last Active', Value: fmtDate(u.lastActiveAt) },
            { Field: 'Logins / Logouts', Value: `${u.loginCount || 0} / ${u.logoutCount || 0}` },
            { Field: 'Tools Used / History', Value: `${u.toolsUsedCount || 0} / ${(u.toolUsageHistory || []).length}` },
            { Field: 'Total Time Spent', Value: `${u.totalTimeSpentSeconds || 0}s (active: ${u.activeTimeSpentSeconds || 0}s)` },
            { Field: 'Last Tool Used', Value: u.lastToolUsed || '-' },
            { Field: 'Last IP / Login IP', Value: `${u.lastIp || '-'} / ${u.lastLoginIp || '-'}` },
            { Field: 'Location / ISP', Value: `${u.city || '-'}, ${u.country || '-'} (${u.isp || '-'})` },
            { Field: 'Last Device', Value: `${dev.deviceType || '-'} | ${dev.browser || '-'} | ${dev.os || '-'} (${dev.viewport || '-'})` },
            { Field: 'Banned / Telemetry OptOut', Value: `${Boolean(u.isBanned)} / ${Boolean(u.telemetryOptOut)}` },
            { Field: 'Telemetry Events / Contact Msgs', Value: `${telemetryCount} / ${contactMsgs.length}` }
          ]);

          const recentLogins = (u.loginHistory || []).slice(-5).reverse();
          if (recentLogins.length) {
            console.log('🔐 Recent Logins (Latest 5):');
            console.table(recentLogins.map(l => ({
              LoginAt: fmtDate(l.loginAt),
              IP: l.ip || '-',
              Device: l.deviceType || '-',
              Browser: l.browser || '-',
              OS: l.os || '-',
              City: l.city || '-',
              ISP: l.isp || '-'
            })));
          }

          if (contactMsgs.length) {
            console.log('✉️ Recent Contact Messages:');
            console.table(contactMsgs.map(m => ({
              CreatedAt: fmtDate(m.createdAt),
              Message: String(m.message || '').replace(/\s+/g, ' ').slice(0, 70)
            })));
          }
        }
      }
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('\n❌ MongoDB Error:', err.message);
    process.exit(1);
  }
}

main();
