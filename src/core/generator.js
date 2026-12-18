'use strict';
/** Password generation and strength estimation using Node's CSPRNG (crypto.randomInt). */
const C = require('./crypto');

const SETS = Object.freeze({
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?',
});

function generatePassword({ length = 20, upper = true, lower = true, digits = true, symbols = true } = {}) {
  if (!Number.isInteger(length) || length < 8 || length > 128) {
    throw new C.ValidationError('Length must be an integer between 8 and 128');
  }
  const chosen = Object.entries({ upper, lower, digits, symbols })
    .filter(([, on]) => on)
    .map(([name]) => SETS[name]);
  if (chosen.length === 0) throw new C.ValidationError('Select at least one character set');
  if (length < chosen.length) throw new C.ValidationError('Length is too short for the selected sets');

  const all = chosen.join('');
  const out = chosen.map((set) => set[C.randomInt(set.length)]); // guarantee one of each set
  while (out.length < length) out.push(all[C.randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { // Fisher-Yates shuffle
    const j = C.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join('');
}

function estimateStrength(password) {
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 32;
  const bits = pool && password.length ? password.length * Math.log2(pool) : 0;
  const labels = ['Very weak', 'Weak', 'Fair', 'Good', 'Strong'];
  const score = bits < 28 ? 0 : bits < 36 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score, label: labels[score], entropyBits: Math.round(bits) };
}

module.exports = { generatePassword, estimateStrength };
