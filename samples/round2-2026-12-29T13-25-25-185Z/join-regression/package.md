# Modifying the order summary SQL model from a LEFT JOIN to an INNER JOIN on the shipping table caused any orders lacking a corresponding shipping record to be filtered out of the output, directly decreasing total output volume and revenue.

Run: run-49b18aaa-50a5-4c11-989d-7b8621c7a926 · Package: 1 · Source: replay

## Detection

real_incident / sql_transformation / SEV2

A recent SQL transformation change modified the order summary model from a LEFT JOIN to an INNER JOIN on shipping, causing 4,091 orders missing shipping records to be excluded and resulting in dropped revenue totals.

## Diagnosis

Modifying the order summary SQL model from a LEFT JOIN to an INNER JOIN on the shipping table caused any orders lacking a corresponding shipping record to be filtered out of the output, directly decreasing total output volume and revenue.

Evidence: E4, E2

Confidence rubric: 75/100

### Causal chain

- The order summary SQL transformation was changed to use an INNER JOIN instead of a LEFT JOIN on the shipping table. [E4]
- During the subsequent execution, 4,091 orders were excluded from the output because their shipping records were missing. [E2]
- Total output orders dropped from 10,000 to 5,909, resulting in dropped revenue totals. [E3, E1]

### Missing evidence

- None recorded

## Recommendation

No remediation proposed.

## Retrieved evidence

- E1 · alert · message · Revenue totals dropped after a successful run
- E2 · sqljob.log · L1 · 2026-12-28T12:10:00Z order-summary completed; 4091 orders excluded because shipping record missing
- E3 · metrics.csv · L1 · 2026-12-28T12:14:00Z Completed input orders stable at 10000; output orders dropped to 5909
- E4 · changes.txt · L1 · 2026-12-28T12:03:00Z Order summary model changed LEFT JOIN shipping to INNER JOIN shipping

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

