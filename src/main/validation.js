'use strict';
/** Strict payload validators. Every IPC payload passes through these before reaching the core. */
const C = require('../core/crypto');

const ID_RE = /^[a-f0-9]{24}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function text(value, label, { min = 1, max = 255, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return '';
    throw new C.ValidationError(`${label} is required`);
  }
  if (typeof value !== 'string') throw new C.ValidationError(`${label} must be text`);
  if (value.length < min) throw new C.ValidationError(`${label} must be at least ${min} characters`);
  if (value.length > max) throw new C.ValidationError(`${label} must be at most ${max} characters`);
  return value;
}

function pattern(value, label, re, message) {
  const v = text(value, label, { max: 200 });
  if (!re.test(v)) throw new C.ValidationError(message);
  return v;
}

function same(a, b, message) {
  if (a !== b) throw new C.ValidationError(message);
}

function int(value, label, min, max) {
  if (!Number.isInteger(value)) throw new C.ValidationError(`${label} must be a whole number`);
  if (value < min || value > max) throw new C.ValidationError(`${label} must be between ${min} and ${max}`);
  return value;
}

function oneOf(value, label, allowed, { optional = false } = {}) {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (!allowed.includes(value)) throw new C.ValidationError(`${label} is not a valid choice`);
  return value;
}

function base64(value, label, maxChars) {
  const v = text(value, label, { max: maxChars });
  if (!BASE64_RE.test(v)) throw new C.ValidationError(`${label} is not valid data`);
  return v;
}

module.exports = { ID_RE, DATE_RE, text, pattern, same, int, oneOf, base64 };
