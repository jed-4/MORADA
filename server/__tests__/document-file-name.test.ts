import assert from "node:assert/strict";
import { documentFileName as f, projectShortName as p } from "../../shared/documentFileName";
import { rfqNumberText } from "../../shared/rfqSummary";

assert.equal(p("22 Boanyo"), "22-Boanyo");
assert.equal(p("22 Boanyo Ave, Kiama"), "22-Boanyo");
assert.equal(p("45 Pheasant Point Drive"), "45-Pheasant-Point");
assert.equal(p("12 The Avenue"), "12-The-Avenue");
assert.equal(p("Example Shed Reno"), "Example-Shed-Reno");
assert.equal(p(null), "");

assert.equal(f({ project: "22 Boanyo", number: "VAR-014", type: "VAR" }), "22-Boanyo-VAR-014.pdf");
assert.equal(f({ project: "22 Boanyo", number: "014", type: "VAR" }), "22-Boanyo-VAR-014.pdf");
assert.equal(f({ project: "30 Golfers", number: "30 G-RFQ-007", type: "RFQ" }), "30-Golfers-RFQ-007.pdf");
assert.equal(f({ project: "22 Boanyo", number: "PO-0042", type: "PO" }), "22-Boanyo-PO-0042.pdf");
assert.equal(f({ project: "22 Boanyo", number: "2204-CI-01", type: "INV" }), "22-Boanyo-2204-CI-01.pdf");
assert.equal(f({ project: null, number: "INV-9", type: "INV" }), "INV-9.pdf");
assert.equal(f({ project: "A/B: \"Shed's\"", number: null, type: "PO" }), "A-B-Sheds-PO.pdf");

assert.equal(rfqNumberText("30 G-RFQ-007"), "30G-RFQ-007");
console.log("document file names: ok");
