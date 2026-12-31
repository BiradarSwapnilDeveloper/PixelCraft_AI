const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { sendTelegramRuleAlert } = require('./telegramAlert');

async function runDailyBackup() {
  try {
    if (mongoose.connection.readyState !== 1) {
      console.warn('⚠️ MongoDB not connected, skipping backup.');
      return;
    }

    const backupDir = path.join(__dirname, '..', 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().split('T')[0];
    const backupFile = path.join(backupDir, `backup-${timestamp}.json`);

    const db = mongoose.connection.db;
    const collectionsToBackup = ['users', 'visitors', 'contactmessages', 'traplogs', 'forensiclogs', 'toolsuggestions', 'tooltelemetryevents', 'controlroomconfigs', 'adminauditlogs', 'honeytokens', 'adminpasskeys'];
    const backupData = {
      createdAt: new Date().toISOString(),
      collections: {}
    };

    for (const colName of collectionsToBackup) {
      try {
        const docs = await db.collection(colName).find({}).limit(1000).toArray();
        backupData.collections[colName] = colName === 'controlroomconfigs'
          ? docs.map(d => {
              if (d && d.adminSecurity && d.adminSecurity.telegramBotToken) {
                return Object.assign({}, d, {
                  adminSecurity: Object.assign({}, d.adminSecurity, { telegramBotToken: '[REDACTED]' })
                });
              }
              return d;
            })
          : docs;
      } catch (colErr) {
        backupData.collections[colName] = [];
      }
    }

    const jsonString = JSON.stringify(backupData, null, 2);
    fs.writeFileSync(backupFile, jsonString, 'utf8');
    const sizeKb = Math.round(jsonString.length / 1024);

    console.log(`💾 Daily MongoDB backup created successfully: ${backupFile} (${sizeKb} KB)`);

    // Retain last 30 daily backups (30-day retention window)
    const files = fs.readdirSync(backupDir)
      .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
      .sort();
    if (files.length > 30) {
      const toDelete = files.slice(0, files.length - 30);
      for (const oldFile of toDelete) {
        fs.unlinkSync(path.join(backupDir, oldFile));
      }
    }

    const snapshotSummary = collectionsToBackup
      .map(col => `${col} (${(backupData.collections[col] || []).length})`)
      .join(', ');
    sendTelegramRuleAlert('dailyBackup', `💾 <b>Daily Database Backup Completed!</b>\n\n📅 <b>Date:</b> ${timestamp}\n📦 <b>Size:</b> ${sizeKb} KB\n📂 <b>Snapshot:</b> ${snapshotSummary}\n🛡️ <b>Retention:</b> 30 Days Rolling Window`);
  } catch (err) {
    console.error('❌ Daily database backup error:', err.message);
  }
}

module.exports = { runDailyBackup };
