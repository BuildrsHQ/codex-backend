'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

function nextChargeAt(interval, from = new Date()) {
  const days = String(interval).toLowerCase() === 'yearly' ? 365 : 30;
  return new Date(new Date(from).getTime() + days * DAY_MS);
}

function recurringIdempotencyKey({ userId, plan, interval, next }) {
  return `recurring:${userId}:${plan}:${interval}:${new Date(next).toISOString()}`;
}

module.exports = { nextChargeAt, recurringIdempotencyKey };
