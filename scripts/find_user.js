// Helper script to find user profile & related records from MongoDB Atlas (Table Format + Live GeoIP)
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
        isBanned: 1,
        lastIp: 1,
        city: 1,
        region: 1,
        country: 1
      }).sort({ lastLogin: -1 }).limit(15).lean();

      const rows = await Promise.all(latest.map(async u => {
        let city = u.city || '';
        let region = u.region || '';
        let country = u.country || '';
        if (u.lastIp && (!city || !region)) {
          try {
            const g = await resolveIpGeo(u.lastIp);
            if (g) {
              if (g.city) city = g.city;
              if (g.region) region = g.region;
              if (g.country) country = g.country;
            }
          } catch (e) {}
        }
        return {
          Email: u.email || '(no email)',
          Name: u.name || 'Unknown',
          Location: [city, region, country].filter(Boolean).join(', ') || '-',
          Logins: u.loginCount || 0,
          ToolsUsed: u.toolsUsedCount || 0,
          LastLogin: fmtDate(u.lastLogin)
        };
      }));

      console.log(`👥 === LATEST USERS (${latest.length} of ${total}) ===`);
      if (jsonMode) {
        console.log(JSON.stringify(rows, null, 2));
      } else {
        console.table(rows);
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

          const liveGeo = u.lastIp ? await resolveIpGeo(u.lastIp).catch(() => null) : null;
          const effCity = (liveGeo && liveGeo.city) || u.city || '-';
          const effState = (liveGeo && liveGeo.region) || u.region || '-';
          const effCountry = (liveGeo && liveGeo.country) || u.country || '-';
          const effIsp = (liveGeo && liveGeo.isp) || u.isp || '-';

          if (jsonMode) {
            console.log(JSON.stringify({
              ...u,
              resolvedGeo: liveGeo,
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
            { Field: 'City / State / Country', Value: `${effCity}, ${effState}, ${effCountry}` },
            { Field: 'ISP', Value: effIsp },
            { Field: 'Last IP / Login IP', Value: `${u.lastIp || '-'} / ${u.lastLoginIp || '-'}` },
            { Field: 'Last Device', Value: `${dev.deviceType || '-'} | ${dev.browser || '-'} | ${dev.os || '-'} (${dev.viewport || '-'})` },
            { Field: 'Created At', Value: fmtDate(u.createdAt) },
            { Field: 'Last Login', Value: fmtDate(u.lastLogin) },
            { Field: 'Last Logout', Value: fmtDate(u.lastLogout) },
            { Field: 'Last Active', Value: fmtDate(u.lastActiveAt) },
            { Field: 'Logins / Logouts', Value: `${u.loginCount || 0} / ${u.logoutCount || 0}` },
            { Field: 'Tools Used / History', Value: `${u.toolsUsedCount || 0} / ${(u.toolUsageHistory || []).length}` },
            { Field: 'Total Time Spent', Value: `${u.totalTimeSpentSeconds || 0}s (active: ${u.activeTimeSpentSeconds || 0}s)` },
            { Field: 'Last Tool Used', Value: u.lastToolUsed || '-' },
            { Field: 'Banned / Telemetry OptOut', Value: `${Boolean(u.isBanned)} / ${Boolean(u.telemetryOptOut)}` },
            { Field: 'Telemetry Events / Contact Msgs', Value: `${telemetryCount} / ${contactMsgs.length}` }
          ]);

          const recentLogins = (u.loginHistory || []).slice(-5).reverse();
          if (recentLogins.length) {
            const loginRows = await Promise.all(recentLogins.map(async l => {
              let city = l.city || '';
              let region = l.region || '';
              let country = l.country || '';
              if (l.ip && (!city || !region)) {
                const g = await resolveIpGeo(l.ip).catch(() => null);
                if (g) {
                  if (g.city) city = g.city;
                  if (g.region) region = g.region;
                  if (g.country) country = g.country;
                }
              }
              return {
                LoginAt: fmtDate(l.loginAt),
                IP: l.ip || '-',
                City: city || '-',
                State: region || '-',
                Country: country || '-',
                Device: `${l.deviceType || '-'} / ${l.browser || '-'} / ${l.os || '-'}`,
                ISP: l.isp || '-'
              };
            }));
            console.log('🔐 Recent Logins (Latest 5):');
            console.table(loginRows);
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
