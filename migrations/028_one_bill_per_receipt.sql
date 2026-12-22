-- One receipt, one supplier bill.
--
-- The chain was: order, receipt, bill. Nothing stopped two bills pointing at the same receipt, so
-- the same goods could be billed twice, paid twice and stocked twice - measured on 22 Dec: two
-- supplier bills of 1,000.00 each, both linked to receipt 1, both accepted, two rows in
-- supplier_bill_links for one receipt.
--
-- The link table's only unique key was (company_id, document_id), which stops one bill carrying two
-- links and says nothing about one receipt carrying two bills. This index says it. It is partial
-- because a bill may legitimately arrive before the goods: then receipt_id is NULL, the bill waits,
-- and any number of bills may wait.
CREATE UNIQUE INDEX IF NOT EXISTS ux_supplier_bill_links_receipt
  ON supplier_bill_links (company_id, receipt_id)
  WHERE receipt_id IS NOT NULL;
