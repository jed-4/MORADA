/**
 * A client can't approve a variation whose total or days changed after it was
 * sent to them. Run with:
 *   npx tsx server/__tests__/variation-send-drift.test.ts
 */
import assert from "node:assert/strict";
import { sentVersionDiffers } from "../services/variationSendDrift";

// Unchanged since sent.
assert.equal(sentVersionDiffers({ totalAmount: 110000, daysChanged: 2 }, { totalAmount: 110000, daysChanged: 2 }), false);

// Total edited after sending.
assert.equal(sentVersionDiffers({ totalAmount: 110000, daysChanged: 2 }, { totalAmount: 121000, daysChanged: 2 }), true);

// Days edited after sending (approval moves the end date by these).
assert.equal(sentVersionDiffers({ totalAmount: 110000, daysChanged: 2 }, { totalAmount: 110000, daysChanged: 5 }), true);

// null days and 0 days are the same thing.
assert.equal(sentVersionDiffers({ totalAmount: 5000, daysChanged: null }, { totalAmount: 5000, daysChanged: 0 }), false);

// The snapshot is JSON; a stringified number still matches.
assert.equal(sentVersionDiffers({ totalAmount: "5000" }, { totalAmount: 5000 }), false);

// Sent before snapshots existed: nothing to compare, so never block.
assert.equal(sentVersionDiffers(undefined, { totalAmount: 5000 }), false);
assert.equal(sentVersionDiffers(null, { totalAmount: 5000 }), false);

console.log("variation-send-drift: all passed");
