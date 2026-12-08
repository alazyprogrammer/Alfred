import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workdayIllegal, workdaySafe } from '../../extension/shared/workday-text.js';

test('characters Workday rejects are replaced', () => {
  const cases = [
    ['Cut p95 latency to <200ms', 'Cut p95 latency to less than 200ms'],
    ['Handled >3,000 TPS', 'Handled more than 3,000 TPS'],
    ['Built a "unified" dashboard', "Built a 'unified' dashboard"],
    ['Stack [Java, Go] {beta}', 'Stack (Java, Go) (beta)'],
    ['Kafka -> Snowflake => Grafana', 'Kafka → Snowflake → Grafana'],
    ['p99 <= 50ms, uptime >= 99.9%', 'p99 ≤ 50ms, uptime ≥ 99.9%'],
    ['C:\\logs\\app', 'C:/logs/app'],
  ];
  for (const [text, safe] of cases) {
    assert.equal(workdaySafe(text), safe);
    assert.ok(!workdayIllegal.test(workdaySafe(text)));
  }
});

test('ordinary text and line breaks are unchanged', () => {
  const text = 'Seller Inventory APIs – Marketplace\n• Took over ownership (8 APIs), 700–800 TPS.';
  assert.equal(workdaySafe(text), text);
});
