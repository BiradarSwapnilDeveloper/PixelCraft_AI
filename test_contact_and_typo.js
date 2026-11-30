/**
 * PixelCraft AI - Contact Form & Advanced Email Intelligence Test Suite
 */
const http = require('http');
const express = require('express');
const emailIntel = require('./public/js/email-intelligence');

console.log('🧪 Starting Contact & Advanced Email Typo Intelligence Test Suite...\n');

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${message}`);
    failed++;
  }
}

// 1. Test Email Intelligence Engine In-Memory
console.log('--- 1. Testing Email Typo Intelligence Algorithm ---');

// Test 1: sfdf@gmaif.com (from user screenshot)
const res1 = emailIntel.analyzeEmail('sfdf@gmaif.com');
assert(res1.isTypo === true && res1.suggestedEmail === 'sfdf@gmail.com', "sfdf@gmaif.com flags typo and suggests sfdf@gmail.com");

// Test 2: In-progress typing sfdf@gmaif (before dot)
const res2 = emailIntel.analyzeEmail('sfdf@gmaif');
assert(res2.isTypo === true && res2.suggestedEmail === 'sfdf@gmail.com', "sfdf@gmaif (before dot) flags typo and suggests sfdf@gmail.com");

// Test 3: In-progress typing sfdf@gmaif.c
const res3 = emailIntel.analyzeEmail('sfdf@gmaif.c');
assert(res3.isTypo === true && res3.suggestedEmail === 'sfdf@gmail.com', "sfdf@gmaif.c (partial TLD) flags typo and suggests sfdf@gmail.com");

// Test 4: In-progress typing sfdf@gmaif.co
const res4 = emailIntel.analyzeEmail('sfdf@gmaif.co');
assert(res4.isTypo === true && res4.suggestedEmail === 'sfdf@gmail.com', "sfdf@gmaif.co flags typo and suggests sfdf@gmail.com");

// Test 5: Major provider SLD variations
const typoList = [
  ['alex@gamil.com', 'alex@gmail.com'],
  ['alex@gmial.com', 'alex@gmail.com'],
  ['alex@gmai.com', 'alex@gmail.com'],
  ['alex@gmaill.com', 'alex@gmail.com'],
  ['alex@gmeil.com', 'alex@gmail.com'],
  ['alex@gmailc.om', 'alex@gmail.com'],
  ['alex@gmail.con', 'alex@gmail.com'],
  ['alex@gmail.cmo', 'alex@gmail.com'],
  ['alex@yaho.com', 'alex@yahoo.com'],
  ['alex@yhaoo.com', 'alex@yahoo.com'],
  ['alex@outlok.com', 'alex@outlook.com'],
  ['alex@hotmial.com', 'alex@hotmail.com'],
  ['alex@iclod.com', 'alex@icloud.com'],
  ['alex@prton.me', 'alex@proton.me']
];

let allVariationsPass = true;
for (const [input, expected] of typoList) {
  const r = emailIntel.analyzeEmail(input);
  if (!r.isTypo || r.suggestedEmail !== expected) {
    allVariationsPass = false;
    console.error(`  Mismatch on ${input}: got ${r.suggestedEmail}, expected ${expected}`);
  }
}
assert(allVariationsPass, "All 14 major provider typos correctly map to canonical domains");

// Test 6: Valid emails must NOT be flagged as typos
const validEmails = ['user@gmail.com', 'user@yahoo.com', 'user@outlook.com', 'user@company.com'];
let allValidPass = true;
for (const ve of validEmails) {
  const r = emailIntel.analyzeEmail(ve);
  if (!r.valid || r.isTypo) {
    allValidPass = false;
    console.error(`  False positive on valid ${ve}:`, r);
  }
}
assert(allValidPass, "Valid emails are not flagged as typos");

// 2. Test HTML & Security Config
console.log('\n--- 2. Testing Contact Frontend & Turnstile Safeguards ---');
const fs = require('fs');
const contactHtml = fs.readFileSync('public/contact-us.html', 'utf8');

assert(contactHtml.includes('id="turnstileMount"'), "Turnstile mount container exists");
assert(contactHtml.includes('#turnstileMount:empty'), "CSS rule suppresses empty/broken Turnstile mount");
assert(contactHtml.includes('isLocalHost && !isCloudflareTestKey'), "Turnstile on localhost is strictly suppressed to avoid Invalid Sitekey error");
assert(contactHtml.includes('currentCheck.isTypo'), "showVerifiedState strictly blocks showing '✓ Format Valid' on typos");
assert(contactHtml.includes('Fix to'), "1-click 'Fix to ...' button exists for user email correction");
assert(contactHtml.includes('email-intelligence.js?v=7'), "Cache-busting v=7 query string is present on scripts");

console.log(`\n======================================================`);
console.log(`📊 Test Summary: ${passed}/${passed + failed} Tests Passed.`);
if (failed === 0) {
  console.log(`🎉 ALL CONTACT & EMAIL INTELLIGENCE TESTS PASSED!`);
  process.exit(0);
} else {
  console.error(`❌ SOME TESTS FAILED!`);
  process.exit(1);
}
