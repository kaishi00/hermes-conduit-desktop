import { describe, expect, it } from 'vitest'
import { observedTokens, tokenTarget } from '../src/renderer/src/state/usageTarget'
describe('advisory usage target', () => {
  it('compares only exact period input/output counts; excludes cache and avoids double counting reasoning', () => {
    const raw={period_days:30,totals:{total_input:120,total_output:30,total_reasoning:20,total_cache_read:500, total_actual_cost:0, total_estimated_cost:4}}
    expect(observedTokens(raw,30)).toBe(150)
    expect(observedTokens(raw,7)).toBeNull()
    expect(observedTokens({period_days:30,totals:{total_input:0,total_output:0}},30)).toBe(0)
  })
  for (const value of [undefined, null, '100', NaN, Infinity, -1, 1.2, Number.MAX_SAFE_INTEGER+1]) it('rejects incomplete or invalid count '+ String(value), () => {
    expect(observedTokens({period_days:30,totals:{total_input:value,total_output:10}},30)).toBeNull()
  })
  it('rejects overflow, absent period and malformed targets', () => {
    expect(observedTokens({period_days:30,totals:{total_input:Number.MAX_SAFE_INTEGER,total_output:1}},30)).toBeNull()
    expect(observedTokens({totals:{total_input:100,total_output:0}},30)).toBeNull()
    for (const value of ['', '0', '-1', '1e3', '1.2', 'Infinity', '1000000000000000']) expect(tokenTarget(value)).toBeNull()
    expect(tokenTarget('100000')).toBe(100000)
  })
})
